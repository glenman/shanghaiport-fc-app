# -*- coding: utf-8 -*-
"""步骤3/5：帧序列合成（运动帧上采样 + 稳定帧合并 + 时间轴拼接）

用法:
  python postprocess_frames.py --work WORK_DIR [--out-w 1920] [--out-h 1200]

规则（勿改动，均为实测教训）:
  - 稳定帧之后的同页零星 screencast 帧 → 删除；丢弃区间必须止于下一次按键
    （用 keypresses 而非 dwell_starts，否则误删翻页过渡帧）
  - 末帧 duration 之后再跟一条 file 才生效（concat 语法）
  - 若存在 tts/timeline.json，末帧补足到音轨总长（防末页解说被截断）

输出: WORK/frames_out/*.png + frames.ffconcat
"""
import argparse
import json
import os
import shutil

from PIL import Image

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', required=True)
    ap.add_argument('--out-w', type=int, default=1920)
    ap.add_argument('--out-h', type=int, default=1200)
    args = ap.parse_args()

    frame_dir = os.path.join(args.work, 'frames')
    out_dir = os.path.join(args.work, 'frames_out')
    concat = os.path.join(out_dir, 'frames.ffconcat')

    manifest = json.load(open(os.path.join(frame_dir, 'manifest.json')))
    frames = manifest['frames']
    hi = manifest['hi']
    keypresses = manifest.get('keypresses', [])
    dwell_starts = manifest['dwell_starts']

    # 稳定帧之后的同页帧丢弃（区间止于下一次按键）
    drop_ranges = []
    for k, (ts_h, _, _) in enumerate(hi):
        next_kp = keypresses[k] if k < len(keypresses) else float('inf')
        drop_ranges.append((ts_h - 0.2, next_kp))
    kept = [(ts, f) for ts, f in frames
            if not any(a <= ts < b for a, b in drop_ranges)]

    os.makedirs(out_dir, exist_ok=True)
    events = []
    for ts, fname in kept:
        img = Image.open(os.path.join(frame_dir, fname))
        if img.size != (args.out_w, args.out_h):
            img = img.resize((args.out_w, args.out_h), Image.LANCZOS)
        img.save(os.path.join(out_dir, fname), optimize=False)
        events.append((ts, fname))
        print(f'motion {fname}', flush=True)
    for ts, fname, slide in hi:
        shutil.copy(os.path.join(frame_dir, fname), os.path.join(out_dir, fname))
        events.append((ts, fname))
    events.sort(key=lambda e: e[0])

    total_target = None
    tl_path = os.path.join(args.work, 'tts', 'timeline.json')
    if os.path.exists(tl_path):
        total_target = json.load(open(tl_path)).get('total')

    lines = ['ffconcat version 1.0']
    n = len(events)
    for i, (ts, fname) in enumerate(events):
        lines.append(f"file '{fname}'")
        if i + 1 < n:
            lines.append(f'duration {events[i + 1][0] - ts:.3f}')
    last_dur = max(2.0, total_target - events[-1][0]) if total_target else 2.0
    lines.append(f'duration {last_dur:.3f}')
    lines.append(f"file '{events[-1][1]}'")
    with open(concat, 'w') as f:
        f.write('\n'.join(lines) + '\n')

    span = events[-1][0] - events[0][0]
    print(f'事件帧 {n} 个（运动{len(kept)} + 稳定{len(hi)}），跨度 {span:.1f}s'
          + (f'，末帧补足至 {total_target:.1f}s' if total_target else ''))
    print('concat:', concat)

if __name__ == '__main__':
    main()
