---
name: deck-to-video
description: 将 HTML 演示 deck 转成视频，支持 TTS 配音、SRT 字幕与烧录字幕版。当用户要求把 PPT/deck 做成视频、为 deck 录制配音视频或生成无声演示视频时使用。不用于网页自动化测试或普通网页截屏。
---

# Deck to Video

把本项目风格的 HTML deck（含 `_shared/runtime.js`、`.slide` 分页、`data-anim` 动画的演示页）转成视频。
脚本在本技能 `scripts/` 目录，全部命令在项目根 `d:\Workspace\shanghaiport-fc-app` 下执行。

## 前置确认（按顺序问清再动手）

1. **deck 路径**：如 `public/port-2026-review/port-2026-review.html`
2. **是否配音**：配音版走全流程五步；无声版跳过步骤 1 和 4（录制时用 `--pages N --dwell S` 固定停留）
3. **声音**（配音版）：默认 `zh-CN-YunjianNeural`（云健，沉稳男声）；女声用 `zh-CN-XiaoxiaoNeural`。可先用 edge-tts CLI 合成一句话试听
4. **输出名前缀**：成品写到项目根，如 `2026赛季总结-视频-配音母版.mp4`
5. **视口观感**：默认 `1536x960@DSF1.25` 等效浏览器 1920x1200 的 125% 缩放全屏观感；若要标准 16:9 用 `--vw 1920 --vh 1080 --dsf 1`

## 解说词文件（配音版必须）

`narration.json`，每页一条，按 deck 页码顺序：

```json
[
  {"page": 1, "label": "封面", "text": "大家好，这里是……", "tts": null},
  {"page": 7, "label": "赛季密码", "text": "61%的进球——53粒", "tts": "61%的进球——五十三粒"}
]
```

- `text`：显示与字幕文本（保留数字/阿拉伯写法）
- `tts`：配音读法文本，仅在读法有歧义时填——数字读法（53→五十三、86→八十六）、阵型（4231→四二三一、343→三四三）；缺省用 `text`
- 写作要求：每页 60-150 字、口语化、页间有承接句、每页有落点收尾；页首留 0.6s 引子、页尾 0.8s 余韵由管线自动处理

## 五步流程（配音版，总耗时约 30 分钟）

设 `WORK=temp/deckvideo`（可自定义），`NARR=narration.json`：

```bash
# 1. TTS 配音（约2分钟）
python .trae/skills/deck-to-video/scripts/tts_narration.py --narration $NARR --work $WORK
# 2. 录制（实时，约 = 全片时长 + 每页过渡1.6s）
python .trae/skills/deck-to-video/scripts/record_deck.py --deck <deck路径> --work $WORK --durations $WORK/tts/durations.json
# 3. 帧合成（约1-2分钟）
python .trae/skills/deck-to-video/scripts/postprocess_frames.py --work $WORK
# 4. 音轨+字幕（秒级；须在步骤3之后重跑一次以便末帧补足音轨总长）
python .trae/skills/deck-to-video/scripts/build_av.py --narration $NARR --work $WORK --srt <输出前缀>.srt
python .trae/skills/deck-to-video/scripts/postprocess_frames.py --work $WORK
# 5. 成品合成（约15分钟）
python .trae/skills/deck-to-video/scripts/mux_av.py --work $WORK --srt <输出前缀>.srt \
    --master <前缀>-配音母版.mp4 --burned <前缀>-配音字幕版.mp4
```

无声版：跳过 1 和 4，步骤 2 用 `--pages N --dwell S`，步骤 5 加 `--silent`。

## 关键约束（脚本内已固化，改动前必读）

- **片首闪现**：封面动画重播必须在 screencast 启动之前（顺序已在 record_deck 固化）
- **帧丢弃区间**：止于下一次按键时刻（keypresses），不能用 dwell_starts，否则误删翻页过渡帧
- **末帧补足**：步骤 3 会读 `tts/timeline.json` 把末帧补到音轨总长，防末页解说被截断——所以步骤 4 之后必须重跑步骤 3
- **母版字幕**：只能流复制加入（直编 SRT+mov_text+shortest 会死锁）
- **色彩**：必须显式 bt709 矩阵 + VUI 三标签 + range=tv，否则播放器按 601 解读会偏色发灰
- **字幕切行**：18 字/行、尾块≥5 字防孤字、行尾标点去除（规则在 build_av.py 的 split_lines）
- **烧录字幕字号**：`--font-size` 为 libass PlayRes288 空间，9 约等于 1200p 下 37px

## 验证要点（交付前自查）

- `ffprobe` 母版应有 3 流（h264/aac/mov_text）、bt709 三标签、`yuv444p10le`
- 抽取片首 0.1/0.3/0.5s 帧：标题应从 0 像素渐现（无满屏闪现）
- 抽取任一解说中时间点：`volumedetect` 应有 -25dB 左右人声
- SRT 无孤字 cue（≤2 字）、无行尾标点

## 依赖

- `pip install playwright edge-tts`（playwright 需 `playwright install chromium`）
- ffmpeg 9.x（gyan full build，路径可用环境变量 `FFMPEG` 覆盖）
- Pillow

## 已知未解问题

- 视频色彩鲜艳度略低于浏览器直读观感（BT.709 limited range vs full-range RGB），排查方向见项目记忆 Open Issues
