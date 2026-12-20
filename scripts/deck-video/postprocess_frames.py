# -*- coding: utf-8 -*-
"""合成最终帧序列：运动帧(1536x960上采样) + 每页稳定帧(1920x1200原生)

规则：
- hi 稳定帧时刻之后的 screencast 帧（同一页dwell内的零星帧）被替换删除
- 运动帧 PIL LANCZOS 上采样到 1920×1200
- 输出 out/ 目录 + 最终 ffconcat（时间轴保持原时序）
"""
import json
import os

from PIL import Image

ROOT = r'd:\Workspace\shanghaiport-fc-app'
FRAME_DIR = os.path.join(ROOT, 'temp', 'deck_frames')
OUT_DIR = os.path.join(ROOT, 'temp', 'deck_frames_out')
CONCAT = os.path.join(OUT_DIR, 'frames.ffconcat')
OUT_W, OUT_H = 1920, 1200

def main():
    manifest = json.load(open(os.path.join(FRAME_DIR, 'manifest.json')))
    frames = manifest['frames']            # [[ts, fname]]
    hi = manifest['hi']                    # [[ts, fname, slide]]
    keypresses = manifest['keypresses']    # 翻页按键时刻（slide2起）

    # 每页hi帧之后、下一页按键翻页之前的screencast帧 → 删除（被hi帧取代）
    # 注意区间必须止于下一次按键，避免误删翻页过渡的运动帧
    drop_ranges = []
    for k, (ts_h, _, slide) in enumerate(hi):
        next_kp = keypresses[k] if k < len(keypresses) else float('inf')
        drop_ranges.append((ts_h - 0.2, next_kp))
    kept = []
    for ts, fname in frames:
        drop = any(a <= ts < b for a, b in drop_ranges)
        if not drop:
            kept.append((ts, fname))

    os.makedirs(OUT_DIR, exist_ok=True)
    events = []
    # 运动帧：上采样
    for ts, fname in kept:
        path = os.path.join(FRAME_DIR, fname)
        img = Image.open(path)
        if img.size != (OUT_W, OUT_H):
            img = img.resize((OUT_W, OUT_H), Image.LANCZOS)
        out_path = os.path.join(OUT_DIR, fname)
        img.save(out_path, optimize=False)
        events.append((ts, fname))
        print(f'motion {fname} -> {OUT_W}x{OUT_H}', flush=True)
    # hi帧：原生分辨率，直接拷贝
    import shutil
    for ts, fname, slide in hi:
        shutil.copy(os.path.join(FRAME_DIR, fname),
                    os.path.join(OUT_DIR, fname))
        events.append((ts, fname))
    events.sort(key=lambda e: e[0])

    # 目标总时长：优先用音轨时间轴（配音必须完整播放），否则用帧跨度
    total_target = None
    tl_path = os.path.join(ROOT, 'temp', 'tts', 'timeline.json')
    if os.path.exists(tl_path):
        total_target = json.load(open(tl_path)).get('total')

    lines = ['ffconcat version 1.0']
    n = len(events)
    for i, (ts, fname) in enumerate(events):
        lines.append(f"file '{fname}'")
        if i + 1 < n:
            dur = events[i + 1][0] - ts
            lines.append(f'duration {dur:.3f}')
    # 末帧补足到目标总时长（最后一条 duration 需再跟一个 file 才生效）
    last_dur = 2.0
    if total_target:
        last_dur = max(2.0, total_target - events[-1][0])
    lines.append(f"duration {last_dur:.3f}")
    lines.append(f"file '{events[-1][1]}'")
    with open(CONCAT, 'w') as f:
        f.write('\n'.join(lines) + '\n')

    span = events[-1][0] - events[0][0]
    print(f'事件帧 {n} 个（运动{len(kept)} + 稳定{len(hi)}），'
          f'时间跨度 {span:.1f}s' +
          (f'，末帧补足至 {total_target:.1f}s' if total_target else ''))
    print('concat:', CONCAT)

if __name__ == '__main__':
    main()
