# -*- coding: utf-8 -*-
"""混合录制 2026 赛季总结 deck（匹配浏览器125%缩放观感）

- CSS 视口 1536×960 + DSF 1.25 = 用户浏览器(1920×1200@125%缩放)的精确等效
- 运动帧: CDP Screencast PNG @1536×960（时序平滑）
- 每页稳定帧: page.screenshot @1920×1200（设备像素原生锐利）
- manifest.json 记录时间轴，由 postprocess_frames.py 合成 1920×1200 帧序列
"""
import asyncio
import http.server
import json
import os
import socketserver
import threading
import time

ROOT = r'd:\Workspace\shanghaiport-fc-app'
PUBLIC = os.path.join(ROOT, 'public')
PORT = int(os.environ.get('CAP_PORT', '8801'))
DECK_URL = f'http://127.0.0.1:{PORT}/port-2026-review/port-2026-review.html'
FRAME_DIR = os.path.join(ROOT, 'temp', 'deck_frames')

# 解说词分页时长（秒）：优先读取 TTS 实测时长（temp/tts/durations.json）
DURATIONS_FILE = os.path.join(ROOT, 'temp', 'tts', 'durations.json')
if os.path.exists(DURATIONS_FILE):
    import json as _json
    _d = _json.load(open(DURATIONS_FILE, encoding='utf-8'))
    DURATIONS = [round(p['dwell']) for p in _d['pages']]
else:
    DURATIONS = [33, 35, 34, 36, 25, 38, 32, 24, 23, 19,
                 19, 35, 20, 27, 28, 26, 18, 27, 24, 22]
TRANSITION = 1.6      # 翻页过渡(1.2s) + 余量
ANIM_SETTLE = 2.5     # 每页入场动画结束后的截图时点（进入dwell后N秒）

# 捕获参数（环境变量可覆盖）
CAP_W = int(os.environ.get('CAP_W', '1536'))
CAP_H = int(os.environ.get('CAP_H', '960'))
CAP_DSF = float(os.environ.get('CAP_DSF', '1.25'))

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

def serve():
    os.chdir(PUBLIC)
    handler = http.server.SimpleHTTPRequestHandler
    handler.log_message = lambda *a, **k: None
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(('127.0.0.1', PORT), handler) as httpd:
        httpd.serve_forever()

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

    async def on_frame(self, cdp, params):
        try:
            import base64
            data = base64.b64decode(params['data'])
            rel = self.rel()
            if rel <= self.last_rel:
                rel = self.last_rel + 0.001
            self.last_rel = rel
            self.count += 1
            fname = f'f{self.count:05d}.png'
            with open(os.path.join(FRAME_DIR, fname), 'wb') as f:
                f.write(data)
            self.frames.append([round(rel, 3), fname])
            await cdp.send('Page.screencastFrameAck',
                           {'sessionId': params['sessionId']})
        except Exception as e:
            print('frame error:', e)

async def run(durations):
    os.makedirs(FRAME_DIR, exist_ok=True)
    for f in os.listdir(FRAME_DIR):
        os.remove(os.path.join(FRAME_DIR, f))

    threading.Thread(target=serve, daemon=True).start()
    await asyncio.sleep(1)

    from playwright.async_api import async_playwright
    sink = FrameSink()
    hi_events = []      # [[rel_ts, fname, slide], ...]
    dwell_starts = []   # 每页dwell起始
    keypresses = []     # 每次翻页按键时刻（slide2起）

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        ctx = await browser.new_context(
            viewport={'width': CAP_W, 'height': CAP_H},
            device_scale_factor=CAP_DSF)
        page = await ctx.new_page()
        await page.emulate_media(color_scheme='dark')
        await page.goto(DECK_URL, wait_until='networkidle', timeout=60000)
        print('deck loaded:', await page.title(), flush=True)
        await asyncio.sleep(2.5)

        cdp = await ctx.new_cdp_session(page)
        cdp.on('Page.screencastFrame',
               lambda params: asyncio.ensure_future(sink.on_frame(cdp, params)))

        # 先注入CSS并重播封面动画，再开启screencast
        # （若先开screencast会捕获到重播前的已定格画面，造成片首标题闪现）
        await page.evaluate(INJECT_CSS)
        await page.evaluate(REPLAY_ANIMS)
        await cdp.send('Page.startScreencast',
                       {'format': 'png',
                        'maxWidth': CAP_W, 'maxHeight': CAP_H,
                        'everyNthFrame': 1})

        for i, dur in enumerate(durations, 1):
            if i > 1:
                keypresses.append(round(sink.rel(), 3))
                await page.keyboard.press('ArrowRight')
                await asyncio.sleep(TRANSITION)
            dwell_starts.append(round(sink.rel(), 3))
            # 稳定帧截图（入场动画结束后）
            await asyncio.sleep(ANIM_SETTLE)
            fname = f'h{i:02d}.png'
            await page.screenshot(path=os.path.join(FRAME_DIR, fname))
            hi_events.append([round(sink.rel(), 3), fname, i])
            print(f'slide {i}/{len(durations)}: dwell {dur}s, hi-shot done, '
                  f'frames {sink.count}', flush=True)
            await asyncio.sleep(max(0, dur - ANIM_SETTLE))

        await asyncio.sleep(1.5)
        await cdp.send('Page.stopScreencast')
        await asyncio.sleep(0.5)
        await ctx.close()
        await browser.close()

    manifest = {
        't0': sink.t0,
        'cap_w': CAP_W, 'cap_h': CAP_H, 'dsf': CAP_DSF,
        'frames': sink.frames,
        'hi': hi_events,
        'dwell_starts': dwell_starts,
        'keypresses': keypresses,
        'durations': durations,
    }
    with open(os.path.join(FRAME_DIR, 'manifest.json'), 'w') as f:
        json.dump(manifest, f)
    span = sink.frames[-1][0] - sink.frames[0][0] if sink.frames else 0
    print(f'motion frames: {sink.count}, span {span:.1f}s, hi-shots: {len(hi_events)}')
    print('manifest:', os.path.join(FRAME_DIR, 'manifest.json'))

def main():
    asyncio.run(run(DURATIONS))

if __name__ == '__main__':
    main()
