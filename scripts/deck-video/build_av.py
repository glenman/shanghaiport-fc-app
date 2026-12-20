# -*- coding: utf-8 -*-
"""合成完整配音音轨 + SRT 字幕

- 音轨：按 manifest.dwell_starts 精确摆放每页 WAV（页首 LEAD 引子后开始）
- 字幕：解说词按标点切句(<=16字/行)，页内按字符占比分配时间，输出 SRT
- timeline.json 输出每页音频的绝对起止（字幕与校验用）
"""
import json
import os
import re
import sys
import wave

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from narration import get_display

ROOT = r'd:\Workspace\shanghaiport-fc-app'
TTS_DIR = os.path.join(ROOT, 'temp', 'tts')
FRAMES = os.path.join(ROOT, 'temp', 'deck_frames')
OUT_WAV = os.path.join(TTS_DIR, 'full_audio.wav')
OUT_SRT = os.path.join(ROOT, '2026赛季总结-视频解说字幕.srt')
SR = 48000

def wav_dur(path):
    with wave.open(path, 'rb') as w:
        return w.getnframes() / w.getframerate()

def fmt_srt(t):
    h = int(t // 3600); m = int(t % 3600 // 60)
    s = t % 60
    return f"{h:02d}:{m:02d}:{int(s):02d},{int(round((s - int(s)) * 1000)):03d}"

def split_lines(text, max_len=18):
    """按标点切句合并成行：不产生孤字尾行，去行尾标点"""
    clauses = [c for c in re.split(r'(?<=[，。：；？！、])', text) if c.strip()]
    # 超长子句切块，保证尾块 >= 5 字（避免孤字行）
    parts = []
    for c in clauses:
        while len(c) > max_len + 4:
            parts.append(c[:max_len])
            c = c[max_len:]
        parts.append(c)
    # 合并成行
    lines, buf = [], ''
    for p in parts:
        if buf and len(buf) + len(p) > max_len:
            lines.append(buf)
            buf = p
        else:
            buf += p
    if buf:
        lines.append(buf)
    # 短尾行（<5字）并入前行
    if len(lines) > 1 and len(lines[-1]) < 5:
        lines[-2] += lines[-1]
        lines.pop()
    # 去行尾标点（句号/逗号等，简化显示）
    lines = [l.rstrip('。，、：；？！—') for l in lines]
    return [l for l in lines if l]

def main():
    manifest = json.load(open(os.path.join(FRAMES, 'manifest.json')))
    durations = json.load(open(os.path.join(TTS_DIR, 'durations.json'), encoding='utf-8'))
    LEAD = durations['lead']
    dwell_starts = manifest['dwell_starts']

    # 每页音频绝对区间
    spans = []
    for i, (no, label, text) in enumerate(get_display()):
        wav = os.path.join(TTS_DIR, f'page_{no:02d}.wav')
        d = wav_dur(wav)
        start = dwell_starts[i] + LEAD
        spans.append((no, start, start + d, text))

    total = spans[-1][2] + 2.0   # 尾部2秒
    # 写完整音轨
    with wave.open(OUT_WAV, 'wb') as out:
        out.setnchannels(1); out.setsampwidth(2); out.setframerate(SR)
        pos = 0.0
        for no, start, end, _ in spans:
            gap = start - pos
            if gap > 0:
                out.writeframes(b'\x00' * int(gap * SR) * 2)
                pos += gap
            with wave.open(os.path.join(TTS_DIR, f'page_{no:02d}.wav'), 'rb') as w:
                out.writeframes(w.readframes(w.getnframes()))
            pos = end
        if total - pos > 0:
            out.writeframes(b'\x00' * int((total - pos) * SR) * 2)

    # SRT 字幕
    cues = []
    for no, start, end, text in spans:
        lines = split_lines(text)
        n_chars = sum(len(l) for l in lines)
        t = start
        for l in lines:
            d = (end - start) * len(l) / n_chars
            cues.append((t, t + d, l))
            t += d
    with open(OUT_SRT, 'w', encoding='utf-8') as f:
        for i, (a, b, l) in enumerate(cues, 1):
            f.write(f"{i}\n{fmt_srt(a)} --> {fmt_srt(b)}\n{l}\n\n")

    json.dump({'total': total,
               'spans': [(n, round(a, 3), round(b, 3)) for n, a, b, _ in spans],
               'cues': len(cues)},
              open(os.path.join(TTS_DIR, 'timeline.json'), 'w'), ensure_ascii=False)
    print(f'音轨 {total:.1f}s -> {OUT_WAV}')
    print(f'字幕 {len(cues)} 条 -> {OUT_SRT}')
    for n, a, b, _ in spans:
        print(f'  P{n:02d} 音频 {a:7.1f}s - {b:7.1f}s')

if __name__ == '__main__':
    main()
