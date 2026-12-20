# -*- coding: utf-8 -*-
"""步骤5/5：成品合成（母版 + 烧录字幕版）

用法:
  python mux_av.py --work WORK_DIR --master OUT母版.mp4 --burned OUT字幕版.mp4 \
      [--crf-master 8] [--crf-burned 12] [--font-size 9] [--silent]

规则（勿改动，均为实测教训）:
  - 母版软字幕用流复制单独加入（直编 SRT+mov_text+shortest 会死锁）
  - 烧录版走 yuv420p CRF12 通用兼容；母版走 yuv444p10le 近无损
  - 色彩必须显式 BT.709 矩阵 + VUI 三标签 + range=tv（防播放器矩阵误判偏色）
  - 无音轨时用 --silent（纯无声视频）
"""
import argparse
import os
import subprocess
import sys

FFMPEG = os.environ.get('FFMPEG', r'c:\Users\jack.huang\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe')

def run(cmd):
    print(' '.join(cmd), flush=True)
    subprocess.run(cmd, check=True)

def audio_args(work, silent):
    if silent:
        return [], []
    audio = os.path.join(work, 'tts', 'full_audio.wav')
    if not os.path.exists(audio):
        raise SystemExit(f'未找到音轨 {audio}（如需无声视频请加 --silent）')
    return ['-i', audio], ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
                           '-shortest']

def master(args):
    a_in, a_out = audio_args(args.work, args.silent)
    run([FFMPEG, '-y', '-v', 'error',
         '-f', 'concat', '-safe', '0', '-i',
         os.path.join(args.work, 'frames_out', 'frames.ffconcat')] + a_in + [
        '-fps_mode', 'cfr', '-r', '30',
        '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
        '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709',
        '-color_range', 'tv',
        '-pix_fmt', 'yuv444p10le', '-c:v', 'libx264', '-preset', 'medium',
        '-crf', str(args.crf_master)] + a_out + [
        '-movflags', '+faststart',
        args.master])

def softsub(args):
    if args.silent or not os.path.exists(args.srt):
        return
    tmp = args.master + '.sub.mp4'
    run([FFMPEG, '-y', '-v', 'error', '-i', args.master, '-i', args.srt,
         '-map', '0:v', '-map', '0:a', '-map', '1:0',
         '-c', 'copy', '-c:s', 'mov_text',
         '-metadata:s:s:0', 'language=chi',
         '-movflags', '+faststart', tmp])
    os.replace(tmp, args.master)

def burned(args):
    if args.silent or not os.path.exists(args.srt):
        # 无字幕时与母版同构（420p 通用版）
        a_in, a_out = audio_args(args.work, args.silent)
        run([FFMPEG, '-y', '-v', 'error',
             '-f', 'concat', '-safe', '0', '-i',
             os.path.join(args.work, 'frames_out', 'frames.ffconcat')] + a_in + [
            '-fps_mode', 'cfr', '-r', '30',
            '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
            '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709',
            '-color_range', 'tv',
            '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'medium',
            '-crf', str(args.crf_burned)] + a_out + [
            '-movflags', '+faststart', args.burned])
        return
    a_in, a_out = audio_args(args.work, False)
    srt_escaped = args.srt.replace('\\', '/').replace(':', '\\:')
    vf = (f'scale=out_color_matrix=bt709:out_range=tv,'
          f"subtitles='{srt_escaped}':force_style="
          f"'FontName=Microsoft YaHei,FontSize={args.font_size},"
          f"PrimaryColour=&H00FFFFFF,OutlineColour=&HAA000000,"
          f"BorderStyle=1,Outline=1.5,Shadow=0.7,MarginV=5'")
    run([FFMPEG, '-y', '-v', 'error',
         '-f', 'concat', '-safe', '0', '-i',
         os.path.join(args.work, 'frames_out', 'frames.ffconcat')] + a_in + [
        '-fps_mode', 'cfr', '-r', '30',
        '-vf', vf,
        '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709',
        '-color_range', 'tv',
        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'medium',
        '-crf', str(args.crf_burned)] + a_out + [
        '-movflags', '+faststart', args.burned])

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', required=True)
    ap.add_argument('--master', required=True, help='母版输出路径')
    ap.add_argument('--burned', required=True, help='烧录字幕版输出路径')
    ap.add_argument('--srt', default=None, help='SRT 路径（软字幕/烧录用）')
    ap.add_argument('--crf-master', type=int, default=8)
    ap.add_argument('--crf-burned', type=int, default=12)
    ap.add_argument('--font-size', type=int, default=9,
                    help='烧录字幕字号（libass PlayRes288 空间，9≈37px@1200p）')
    ap.add_argument('--silent', action='store_true', help='无声模式')
    args = ap.parse_args()
    master(args)
    softsub(args)
    burned(args)
    print('DONE')

if __name__ == '__main__':
    main()
