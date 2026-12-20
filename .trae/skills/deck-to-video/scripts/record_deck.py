# -*- coding: utf-8 -*-
"""步骤2/5：混合捕获录制 deck（匹配浏览器缩放观感）

用法:
  python record_deck.py --deck public/xxx/xxx.html --work WORK_DIR \
      [--durations WORK/tts/durations.json | --pages 20 --dwell 20] \
      [--vw 1536] [--vh 960] [--dsf 1.25] [--transition 1.6] [--port 8891]

要点（勿改动顺序，均为实测教训）:
  - CSS 视口 + DSF 组合 = 目标观感等效（如 1536x960@1.25 ≈ 浏览器 1920x1200@125%缩放）
  - 运动帧: CDP Screencast PNG（CSS像素，时序平滑）
  - 稳定帧: 每页 dwell+2.5s 的 page.screenshot（设备像素原生锐利）
  - 封面动画重播必须在 screencast 启动【之前】，否则片首闪现
  - 翻页过渡注入 1.2s（deck 自带 0.5s 过短）
依赖: pip install playwright（含 chromium）
输出: WORK/frames/*.png + manifest.json
"""
import argparse
import asyncio
import base64
import http.server
import json
import os
import socketserver
import threading
import time

INJECT_CSS = """
(() => {
  const st = document.createElement('style');
  st.textContent = '.slide{transition-duration:1.2s !important}';
  document.head.appendChild(st);
})()
"""
REPLAY_ANIMS = """
(() => {
  document.querySelectorAll('.slide.active [data-anim]').forEach(el => {
    const a = el.getAttribute('data-anim');
    el.classList.remove('anim-' + a);
    void el.offsetWidth;
    el.classList.add('anim-' + a);
  });
})()
"""

def load_durations(args):
    if args.durations_file and os.path.exists(args.durations_file):
        d = json.load(open(args.durations_file, encoding='utf-8'))
        return [round(p['dwell']) for p in d['pages']]
    return [args.dwell] * args.pages

def serve_root(deck_path, port):
    """静态服务 deck 所在目录（保证 _shared 等相对资源可达）。
    注意：内部会 os.chdir，调用方必须先用绝对路径建好目录。"""
    root = os.path.dirname(os.path.abspath(deck_path))
    os.chdir(root)
    handler = http.server.SimpleHTTPRequestHandler
    handler.log_message = lambda *a, **k: None
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(('127.0.0.1', port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

class FrameSink:
    def __init__(self):
        self.frames = []
        self.count = 0
        self.t0 = None
        self.last_rel = 0.0

    def rel(self):
        t = time.monotonic()
        if self.t0 is None:
            self.t0 = t
        return t - self.t0

    async def on_frame(self, cdp, params, frame_dir):
        try:
            data = base64.b64decode(params['data'])
            rel = self.rel()
            if rel <= self.last_rel:
                rel = self.last_rel + 0.001
            self.last_rel = rel
            self.count += 1
            fname = f'f{self.count:05d}.png'
            with open(os.path.join(frame_dir, fname), 'wb') as f:
                f.write(data)
            self.frames.append([round(rel, 3), fname])
            await cdp.send('Page.screencastFrameAck',
                           {'sessionId': params['sessionId']})
        except Exception as e:
            print('frame error:', e)

async def run(args):
    durations = load_durations(args)
    print(f'页数 {len(durations)}，停留合计 {sum(durations)}s')

    # 全部用绝对路径：serve_root 会 os.chdir 改变进程工作目录
    frame_dir = os.path.abspath(os.path.join(args.work, 'frames'))
    os.makedirs(frame_dir, exist_ok=True)
    for f in os.listdir(frame_dir):
        os.remove(os.path.join(frame_dir, f))
    manifest_path = os.path.abspath(os.path.join(frame_dir, 'manifest.json'))

    deck_abs = os.path.abspath(args.deck)
    srv = serve_root(deck_abs, args.port)
    url = f'http://127.0.0.1:{args.port}/{os.path.basename(deck_abs)}'
    await asyncio.sleep(0.8)

    from playwright.async_api import async_playwright
    sink = FrameSink()
    hi_events, dwell_starts, keypresses = [], [], []

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        ctx = await browser.new_context(viewport={'width': args.vw, 'height': args.vh},
                                        device_scale_factor=args.dsf)
        page = await ctx.new_page()
        await page.emulate_media(color_scheme='dark')
        await page.goto(url, wait_until='networkidle', timeout=60000)
        print('deck loaded:', await page.title(), flush=True)
        await asyncio.sleep(2.5)

        cdp = await ctx.new_cdp_session(page)
        cdp.on('Page.screencastFrame',
               lambda params: asyncio.ensure_future(
                   sink.on_frame(cdp, params, frame_dir)))

        # 先重播封面动画再开screencast（防片首闪现）
        await page.evaluate(INJECT_CSS)
        await page.evaluate(REPLAY_ANIMS)
        await cdp.send('Page.startScreencast',
                       {'format': 'png', 'maxWidth': args.vw, 'maxHeight': args.vh,
                        'everyNthFrame': 1})

        for i, dur in enumerate(durations, 1):
            if i > 1:
                keypresses.append(round(sink.rel(), 3))
                await page.keyboard.press('ArrowRight')
                await asyncio.sleep(args.transition)
            dwell_starts.append(round(sink.rel(), 3))
            await asyncio.sleep(args.anim_settle)
            fname = f'h{i:02d}.png'
            await page.screenshot(path=os.path.join(frame_dir, fname))
            hi_events.append([round(sink.rel(), 3), fname, i])
            print(f'slide {i}/{len(durations)}: dwell {dur}s, hi-shot, frames {sink.count}',
                  flush=True)
            await asyncio.sleep(max(0, dur - args.anim_settle))

        await asyncio.sleep(1.5)
        await cdp.send('Page.stopScreencast')
        await asyncio.sleep(0.5)
        await ctx.close()
        await browser.close()
    srv.shutdown()

    manifest = {'t0': sink.t0, 'cap_w': args.vw, 'cap_h': args.vh, 'dsf': args.dsf,
                'frames': sink.frames, 'hi': hi_events,
                'dwell_starts': dwell_starts, 'keypresses': keypresses,
                'durations': durations}
    with open(manifest_path, 'w') as f:
        json.dump(manifest, f)
    span = sink.frames[-1][0] - sink.frames[0][0] if sink.frames else 0
    print(f'motion frames: {sink.count}, span {span:.1f}s, hi-shots: {len(hi_events)}')

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--deck', required=True, help='deck HTML 路径（相对项目根）')
    ap.add_argument('--work', required=True, help='工作目录')
    ap.add_argument('--durations', dest='durations_file', default=None,
                    help='durations.json（TTS实测）路径；缺省时用 --pages × --dwell')
    ap.add_argument('--pages', type=int, default=20, help='无配音时的总页数')
    ap.add_argument('--dwell', type=float, default=20, help='无配音时每页停留秒数')
    ap.add_argument('--vw', type=int, default=1536, help='CSS视口宽')
    ap.add_argument('--vh', type=int, default=960, help='CSS视口高')
    ap.add_argument('--dsf', type=float, default=1.25, help='设备缩放（1.25=浏览器125%）')
    ap.add_argument('--transition', type=float, default=1.6)
    ap.add_argument('--anim-settle', dest='anim_settle', type=float, default=2.5)
    ap.add_argument('--port', type=int, default=8891)
    args = ap.parse_args()
    asyncio.run(run(args))

if __name__ == '__main__':
    main()
