# 赛季总结 Deck 视频录制/编码管线（2026-12-19 定稿）

将 `public/port-2026-review/port-2026-review.html` 录制成无声解说视频，供后期配音。
输出与浏览器 **125% 缩放全屏观感逐像素一致**（用户显示器 1920×1200，16:10）。

## 定稿参数

### 录制（record_deck_hq.py，混合捕获）
| 参数 | 值 | 说明 |
|------|-----|------|
| CSS 视口 | 1536×960 | 等效浏览器 125% 缩放（1920×1200 ÷ 1.25） |
| deviceScaleFactor | 1.25 | page.screenshot 输出原生 1920×1200 锐利帧 |
| 运动帧 | CDP Screencast **PNG** | 1536×960 CSS px，逐帧时间戳（收帧单调时钟） |
| 稳定帧 | page.screenshot PNG | 每页 dwell 开始 +2.5s（ANIM_SETTLE，入场动画结束后）截图，1920×1200 |
| 翻页过渡 | 1.2s（注入 CSS 覆盖 deck 自带 0.5s） | 交叉渐隐更平滑，采集帧更多 |
| 分页时长 | DURATIONS 数组 | 与《2026赛季总结-视频解说词.md》时间表一致（20页共545s） |
| 封面动画 | 录制前重播 data-anim | 录入视频 |

### 合成（postprocess_frames.py）
- 稳定帧后的同页零星 screencast 帧 → 删除（丢弃区间 = [hi帧-0.2s, 下一次按键)，勿用 dwell 起点，否则误删翻页过渡帧）
- 运动帧 PIL LANCZOS 上采样 1536×960 → 1920×1200
- 输出 `temp/deck_frames_out/frames.ffconcat`（时间轴保持原时序）

### 编码（encode_master.py）
| 参数 | 值 |
|------|-----|
| 分辨率/帧率 | 1920×1200 / 30fps CFR |
| 编码器 | libx264 preset medium，**CRF 8** |
| 像素格式 | **yuv444p10le**（High 4:4:4 Predictive，4:4:4 + 10bit） |
| 色彩 | `-vf scale=out_color_matrix=bt709:out_range=tv` + VUI 三标签 bt709 + `-color_range tv` |
| 其他 | faststart |

## 工作流程（3 步）

```bash
cd d:\Workspace\shanghaiport-fc-app
# 1. 录制（约10分钟，实时）
python scripts/deck-video/record_deck_hq.py
# 2. 合成帧序列（约1-2分钟）
python scripts/deck-video/postprocess_frames.py
# 3. 编码母版（约7分钟）
python scripts/deck-video/encode_master.py
```

输出：`2026赛季总结-无声视频-master10bit.mp4`（约47MB，9分30秒）
配音对时：每页停留 = 解说词时间表时长，以画面换页为解说切换点。

## 验证要点
- ffprobe：`yuv444p10le` / `bt709`×3 / `range=tv` / `30/1`
- 第15页稳定帧：红色标题起始 y≈153（浏览器125%缩放实测 y=154）
- 红字均值应接近 (220,28,44)（BT.709 解读下）

## 已知问题（待处理）
- [issue] 视频色彩鲜艳度仍低于浏览器直接观看观感（详见项目记忆）
  - 已排除：BT.601/709 矩阵错配（已修复并打标签）、4:2:0 色度抽样（已用 4:4:4）、8bit 量化（已用 10bit）
  - 待排查：limited range(16-235) vs 浏览器 full-range RGB 的观感差异；可试验 `-color_range pc` 全范围或 libx264rgb RGB 直存

## 依赖
- playwright（Python）+ Chromium
- ffmpeg 9.x（gyan.dev full build，winget 安装于 WinGet Links）
