# -*- coding: utf-8 -*-
"""逐页 TTS 合成（edge-tts 云健）→ WAV + durations.json（音频实测时长）"""
import asyncio
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from narration import get_tts

ROOT = r'd:\Workspace\shanghaiport-fc-app'
TTS_DIR = os.path.join(ROOT, 'temp', 'tts')
FFMPEG = r'c:\Users\jack.huang\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe'
FFPROBE = r'c:\Users\jack.huang\AppData\Local\Microsoft\WinGet\Links\ffprobe.exe'
VOICE = 'zh-CN-YunjianNeural'
RATE = '-8%'
LEAD = 0.6   # 页首引子（秒）
TAIL = 0.8   # 页尾余韵（秒）

async def synth_page(no, text):
    import edge_tts
    mp3 = os.path.join(TTS_DIR, f'page_{no:02d}.mp3')
    wav = os.path.join(TTS_DIR, f'page_{no:02d}.wav')
    tts = edge_tts.Communicate(text, VOICE, rate=RATE)
    with open(mp3, 'wb') as f:
        async for chunk in tts.stream():
            if chunk['type'] == 'audio':
                f.write(chunk['data'])
    # 转 WAV 48kHz，样本级精确时长
    subprocess.run([FFMPEG, '-y', '-v', 'error', '-i', mp3,
                    '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', wav],
                   check=True)
    r = subprocess.run([FFPROBE, '-v', 'error', '-show_entries',
                        'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1',
                        wav], capture_output=True, text=True)
    dur = float(r.stdout.strip())
    return no, wav, dur

async def main():
    os.makedirs(TTS_DIR, exist_ok=True)
    results = []
    for no, label, text in get_tts():
        no, wav, dur = await synth_page(no, text)
        results.append({'page': no, 'label': label, 'wav': wav,
                        'audio_dur': round(dur, 3),
                        'dwell': round(LEAD + dur + TAIL, 3)})
        print(f'P{no:02d} {label}: 音频{dur:.1f}s, 页停留{LEAD+dur+TAIL:.1f}s', flush=True)
    total_audio = sum(r['audio_dur'] for r in results)
    total_dwell = sum(r['dwell'] for r in results)
    print(f'配音总长 {total_audio:.1f}s, 页停留合计 {total_dwell:.1f}s')
    with open(os.path.join(TTS_DIR, 'durations.json'), 'w', encoding='utf-8') as f:
        json.dump({'lead': LEAD, 'tail': TAIL, 'voice': VOICE, 'rate': RATE,
                   'pages': results}, f, ensure_ascii=False, indent=2)
    print('durations.json saved')

if __name__ == '__main__':
    asyncio.run(main())
