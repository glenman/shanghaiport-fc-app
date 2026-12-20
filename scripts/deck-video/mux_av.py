# -*- coding: utf-8 -*-
"""最终合成：帧序列 + 配音 + 字段 -> 母版(软字幕) 与 烧录版(硬字幕)"""
import os
import subprocess
import sys

ROOT = r'd:\Workspace\shanghaiport-fc-app'
FFMPEG = r'c:\Users\jack.huang\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe'
CONCAT = os.path.join(ROOT, 'temp', 'deck_frames_out', 'frames.ffconcat')
AUDIO = os.path.join(ROOT, 'temp', 'tts', 'full_audio.wav')
SRT = os.path.join(ROOT, '2026赛季总结-视频解说字幕.srt')

MASTER = os.path.join(ROOT, '2026赛季总结-视频-配音母版.mp4')
BURNED = os.path.join(ROOT, '2026赛季总结-视频-配音字幕版.mp4')

def run(cmd):
    print(' '.join(cmd), flush=True)
    subprocess.run(cmd, check=True)

def master():
    """母版：yuv444p10le CRF8 + AAC（软字幕另由 softsub() 流复制加入）"""
    run([
        FFMPEG, '-y', '-v', 'error',
        '-f', 'concat', '-safe', '0', '-i', CONCAT,
        '-i', AUDIO,
        '-fps_mode', 'cfr', '-r', '30',
        '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
        '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709',
        '-color_range', 'tv',
        '-pix_fmt', 'yuv444p10le', '-c:v', 'libx264', '-preset', 'medium',
        '-crf', '8',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-shortest',
        '-movflags', '+faststart',
        MASTER,
    ])

def softsub():
    """母版软字幕：流复制加入 mov_text（无重编码）"""
    tmp = os.path.join(ROOT, 'temp', 'vq', 'master_sub.mp4')
    os.makedirs(os.path.dirname(tmp), exist_ok=True)
    run([
        FFMPEG, '-y', '-v', 'error',
        '-i', MASTER, '-i', SRT,
        '-map', '0:v', '-map', '0:a', '-map', '1:0',
        '-c', 'copy', '-c:s', 'mov_text',
        '-metadata:s:s:0', 'language=chi',
        '-movflags', '+faststart',
        tmp,
    ])
    os.replace(tmp, MASTER)

def burned():
    """烧录版：字幕烧入画面，yuv420p CRF12 通用兼容

    字幕布局说明（1200p 画面，libass SRT 默认 PlayRes 288 → 缩放系数 4.167）：
    - FontSize=10 → 实际约42px；MarginV=5 → 距底约21px，文字带 y≈1137-1180
    - 页面 deck-footer 位于 y≈1140-1167（暗灰），字幕覆盖其上为标准做法
    """
    srt_escaped = SRT.replace('\\', '/').replace(':', '\\:')
    vf = (f'scale=out_color_matrix=bt709:out_range=tv,'
          f"subtitles='{srt_escaped}':force_style="
          f"'FontName=Microsoft YaHei,FontSize=9,PrimaryColour=&H00FFFFFF,"
          f"OutlineColour=&HAA000000,BorderStyle=1,Outline=1.5,Shadow=0.7,MarginV=5'")
    cmd = [
        FFMPEG, '-y', '-v', 'error',
        '-f', 'concat', '-safe', '0', '-i', CONCAT,
        '-i', AUDIO,
        '-fps_mode', 'cfr', '-r', '30',
        '-vf', vf,
        '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709',
        '-color_range', 'tv',
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'medium',
        '-crf', '12',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-shortest',
        '-movflags', '+faststart',
        BURNED,
    ]
    run(cmd)

if __name__ == '__main__':
    which = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if which in ('all', 'master'):
        master()
        softsub()
    if which in ('all', 'burned'):
        burned()
    print('DONE')
