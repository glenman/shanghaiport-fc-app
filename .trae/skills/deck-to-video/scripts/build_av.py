# -*- coding: utf-8 -*-
"""步骤4/5：合成配音音轨 + SRT 字幕（须在 postprocess 之前或之后均可，时间轴独立）

用法:
  python build_av.py --narration narration.json --work WORK_DIR --srt OUT.srt

字幕规则（勿改动）:
  - 按标点切句合并 <=18 字/行；超长子句切块保证尾块>=5字（防孤字行）
  - 短尾行(<5字)并入前行；行尾标点全部去除
  - 页内 cue 时间按字符占比分配

输出: WORK/tts/full_audio.wav + OUT.srt + WORK/tts/timeline.json
"""
import argparse
import json
import os
import re
import wave

SR = 48000

def wav_dur(path):
    with wave.open(path, 'rb') as w:
        return w.getnframes() / w.getframerate()

def fmt_srt(t):
    h = int(t // 3600); m = int(t % 3600 // 60)
    s = t % 60
    return f"{h:02d}:{m:02d}:{int(s):02d},{int(round((s - int(s)) * 1000)):03d}"

def split_lines(text, max_len=18):
    clauses = [c for c in re.split(r'(?<=[，。：；？！、])', text) if c.strip()]
    parts = []
    for c in clauses:
        while len(c) > max_len + 4:
            parts.append(c[:max_len])
            c = c[max_len:]
        parts.append(c)
    lines, buf = [], ''
    for p in parts:
        if buf and len(buf) + len(p) > max_len:
            lines.append(buf)
            buf = p
        else:
            buf += p
    if buf:
        lines.append(buf)
    if len(lines) > 1 and len(lines[-1]) < 5:
        lines[-2] += lines[-1]
        lines.pop()
    lines = [l.rstrip('。，、：；？！—') for l in lines]
    return [l for l in lines if l]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--narration', required=True)
    ap.add_argument('--work', required=True)
    ap.add_argument('--srt', required=True, help='输出 SRT 路径')
    args = ap.parse_args()

    pages = json.load(open(args.narration, encoding='utf-8'))
    pages.sort(key=lambda p: p['page'])
    durations = json.load(open(os.path.join(args.work, 'tts', 'durations.json'),
                               encoding='utf-8'))
    lead = durations['lead']
    manifest = json.load(open(os.path.join(args.work, 'frames', 'manifest.json')))
    dwell_starts = manifest['dwell_starts']
    if len(dwell_starts) < len(pages):
        raise SystemExit(f'错误: 录制页数({len(dwell_starts)})少于解说页数({len(pages)})')

    spans = []
    for i, p in enumerate(pages):
        wav = os.path.join(args.work, 'tts', f"page_{p['page']:02d}.wav")
        d = wav_dur(wav)
        start = dwell_starts[i] + lead
        spans.append((p['page'], start, start + d, p['text']))

    total = spans[-1][2] + 2.0
    out_wav = os.path.join(args.work, 'tts', 'full_audio.wav')
    with wave.open(out_wav, 'wb') as out:
        out.setnchannels(1); out.setsampwidth(2); out.setframerate(SR)
        pos = 0.0
        for no, start, end, _ in spans:
            gap = start - pos
            if gap > 0:
                out.writeframes(b'\x00' * int(gap * SR) * 2)
                pos += gap
            with wave.open(os.path.join(args.work, 'tts', f'page_{no:02d}.wav'), 'rb') as w:
                out.writeframes(w.readframes(w.getnframes()))
            pos = end
        if total - pos > 0:
            out.writeframes(b'\x00' * int((total - pos) * SR) * 2)

    cues = []
    for no, start, end, text in spans:
        lines = split_lines(text)
        n_chars = sum(len(l) for l in lines)
        t = start
        for l in lines:
            d = (end - start) * len(l) / n_chars
            cues.append((t, t + d, l))
            t += d
    with open(args.srt, 'w', encoding='utf-8') as f:
        for i, (a, b, l) in enumerate(cues, 1):
            f.write(f"{i}\n{fmt_srt(a)} --> {fmt_srt(b)}\n{l}\n\n")

    json.dump({'total': total,
               'spans': [(n, round(a, 3), round(b, 3)) for n, a, b, _ in spans],
               'cues': len(cues)},
              open(os.path.join(args.work, 'tts', 'timeline.json'), 'w'),
              ensure_ascii=False)
    print(f'音轨 {total:.1f}s -> {out_wav}')
    print(f'字幕 {len(cues)} 条 -> {args.srt}')

if __name__ == '__main__':
    main()
