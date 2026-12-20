# -*- coding: utf-8 -*-
"""编码母版：deck_frames_out 帧序列 -> 2026赛季总结-无声视频-master10bit.mp4

最终参数（2026-12-19 定稿）：
- 输出 1920x1200 / 30fps CFR / H.264 High 4:4:4 Predictive / yuv444p10le
- CRF 8（近无损，PSNR>50dB）preset medium
- 色彩：BT.709 矩阵转换 + VUI 全标签(colormatrix/colorprim/transfer=bt709) + range=tv
- faststart
"""
import os
import subprocess
import sys

ROOT = r'd:\Workspace\shanghaiport-fc-app'
FFMPEG = r'c:\Users\jack.huang\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe'
CONCAT = os.path.join(ROOT, 'temp', 'deck_frames_out', 'frames.ffconcat')
OUT = os.path.join(ROOT, '2026赛季总结-无声视频-master10bit.mp4')

def encode(out=OUT, crf='8', pix_fmt='yuv444p10le'):
    cmd = [
        FFMPEG, '-y', '-v', 'error',
        '-f', 'concat', '-safe', '0', '-i', CONCAT,
        '-fps_mode', 'cfr', '-r', '30',
        '-pix_fmt', pix_fmt,
        '-c:v', 'libx264', '-preset', 'medium',
        '-crf', crf,
        '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
        '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709',
        '-color_range', 'tv',
        '-movflags', '+faststart',
        out,
    ]
    print(' '.join(cmd), flush=True)
    r = subprocess.run(cmd)
    if r.returncode != 0:
        sys.exit(1)
    print('SAVED:', out)

if __name__ == '__main__':
    encode()
