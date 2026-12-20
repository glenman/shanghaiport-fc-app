# -*- coding: utf-8 -*-
"""步骤1/5：逐页TTS配音合成

用法:
  python tts_narration.py --narration narration.json --work WORK_DIR \
      [--voice zh-CN-YunjianNeural] [--rate -8%] [--lead 0.6] [--tail 0.8]

narration.json 格式:
  [{"page": 1, "label": "封面", "text": "显示/字幕文本", "tts": "可选TTS读法文本"}, ...]
  tts 缺省时用 text；数字读法差异（如 53→五十三、4231→四二三一）写入 tts 字段。

输出: WORK_DIR/tts/page_NN.mp3|.wav + durations.json
依赖: pip install edge-tts
"""
import argparse
import asyncio
import json
import os
import subprocess
import sys

FFMPEG = os.environ.get('FFMPEG', r'c:\Users\jack.huang\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe')
FFPROBE = os.environ.get('FFPROBE', r'c:\Users\jack.huang\AppData\Local\Microsoft\WinGet\Links\ffprobe.exe')

async def synth(no, text, voice, rate, tts_dir):
    import edge_tts
    mp3 = os.path.join(tts_dir, f'page_{no:02d}.mp3')
    wav = os.path.join(tts_dir, f'page_{no:02d}.wav')
    tts = edge_tts.Communicate(text, voice, rate=rate)
    with open(mp3, 'wb') as f:
        async for chunk in tts.stream():
            if chunk['type'] == 'audio':
                f.write(chunk['data'])
    subprocess.run([FFMPEG, '-y', '-v', 'error', '-i', mp3,
                    '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', wav],
                   check=True)
    r = subprocess.run([FFPROBE, '-v', 'error', '-show_entries', 'format=duration',
                        '-of', 'default=noprint_wrappers=1:nokey=1', wav],
                       capture_output=True, text=True)
    return no, wav, float(r.stdout.strip())

async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--narration', required=True, help='narration.json 路径')
    ap.add_argument('--work', required=True, help='工作目录')
    ap.add_argument('--voice', default='zh-CN-YunjianNeural')
    ap.add_argument('--rate', default='-8%')
    ap.add_argument('--lead', type=float, default=0.6, help='页首引子秒数')
    ap.add_argument('--tail', type=float, default=0.8, help='页尾余韵秒数')
    args = ap.parse_args()

    pages = json.load(open(args.narration, encoding='utf-8'))
    tts_dir = os.path.join(args.work, 'tts')
    os.makedirs(tts_dir, exist_ok=True)
    results = []
    for p in sorted(pages, key=lambda x: x['page']):
        text = p.get('tts') or p['text']
        no, wav, dur = await synth(p['page'], text, args.voice, args.rate, tts_dir)
        results.append({'page': p['page'], 'label': p.get('label', ''),
                        'wav': wav, 'audio_dur': round(dur, 3),
                        'dwell': round(args.lead + dur + args.tail, 3)})
        print(f"P{p['page']:02d} {p.get('label','')}: 音频{dur:.1f}s", flush=True)
    total = sum(r['audio_dur'] for r in results)
    print(f'配音总长 {total:.1f}s')
    with open(os.path.join(tts_dir, 'durations.json'), 'w', encoding='utf-8') as f:
        json.dump({'lead': args.lead, 'tail': args.tail, 'voice': args.voice,
                   'rate': args.rate, 'pages': results}, f, ensure_ascii=False, indent=2)

if __name__ == '__main__':
    asyncio.run(main())
