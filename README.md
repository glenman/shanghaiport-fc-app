# 上海海港足球俱乐部数据查询应用

上海海港足球俱乐部数据查询平台，基于 Vite + React 实现的单页应用，提供球队当前赛季赛程、球员信息、参赛统计、历史赛季成绩以及进球助攻汇总等数据查询功能。支持移动端响应式展示。

## 功能特性

应用侧边栏提供 **8 大功能模块**：

### 👥 当前球员信息
- 一线队（中超）与 B 队（中乙）球员名单
- 按姓名搜索、按位置筛选
- 展示球衣号码、年龄、国籍、身高、体重等资料

### ⚽ 当前球队赛程
- 一线队赛程（中超 / 足协杯 / 亚冠 / 超级杯）与 B 队赛程（中乙）
- 赛程筛选（全部 / 未赛 / 已赛 / 胜 / 平 / 负）与搜索
- 点球大战比分单独换行展示，避免撑宽列

### 📈 当季数据统计
- 一线队与 B 队战绩总览（场次、胜平负、进失球、积分）
- 进球榜 / 助攻榜 / 黄牌榜 / 红牌榜（可点击查看单场明细）
- 按比赛类型分类展示（中超 / 杯赛 / 中乙）

### 📋 参赛统计查询
> 前身「球员数据统计」，现为「参赛统计查询」，支持 **球员查询** 与 **主教练查询** 两种模式。
- **球员查询**：输入球员姓名，查看其历史参赛统计（出场、首发、替补、分钟、进球、点球、助攻、红黄牌、失球、零封、扑点），并按赛事类型（中乙/中甲/中超/足协杯/亚冠/超级杯）分类展示；门将专属字段按需显示
- **主教练查询**：输入主教练姓名，基于 `history_schedule.json` 前端聚合执教记录，展示执教赛季（首尾年份）、场次、胜平负、进失球、胜率及逐场执教明细
- 外籍教练使用简称展示（如「穆斯卡特」），悬停显示全名，简称映射配置于 `short_names.json`

### 🏆 历史赛季排名
- 联赛各赛季成绩总览（排名、场次、胜平负、进失球、积分、备注）
- **赛季成绩走向折线图**（SVG）：标注冠季军、亚冠区（前 4）、保级线
- **杯赛成绩汇总**：足协杯、亚冠、超级杯各赛季最终成绩汇总（基于 `seasons.json`）
- 支持按赛季、赛事类型、排名 / 最终成绩、备注搜索筛选联赛表与杯赛表

### 📊 进球助攻汇总
- 按赛季切换、按进球 / 助攻切换
- 球员进球 / 助攻榜，按赛事类型细分（中超 / 足协杯 / 超级杯 / 亚冠）及合计

### 📅 历史比赛统计
- 历史所有比赛记录（2015 至今）按赛季折叠浏览
- **历史交锋查询**：选择对手球队，展示对阵胜平负、进失球、净胜、主客场战绩及逐场交锋记录
- 每场比赛可跳转查看赛事报告（`history-match-report.html`）

### 📝 赛事报告
- 详细的比赛分析
- 球员评分
- 比赛亮点和关键时刻
- 乌龙球(OG)标识显示
- 详细数据分析：控球率、预期进球(xG/xGOT)、射门、进攻、传球、对抗、防守、门将、定位球

## 技术栈

- **前端框架**: React 17 + TypeScript
- **构建工具**: Vite
- **样式**: 自定义 CSS（`App.css` / `index.css`，含移动端 ≤768px 响应式）
- **数据格式**: JSON（前端 `fetch` 加载）
- **图表**: SVG（自绘赛季成绩走势图）
- **路由/SPA**: React 组件切换（侧边栏菜单）

## 快速开始

### 安装依赖

```bash
npm install
```

### 开发模式

```bash
npm run dev
```

访问 http://localhost:5173/shanghaiport-fc-app/

### 生产构建

```bash
npm run build
```

### 预览构建结果

```bash
npm run preview
```

## 项目结构

```
shanghaiport-fc-app/
├── public/
│   ├── data/
│   │   ├── team-a/                     # 一线队当前赛季比赛数据
│   │   │   ├── YYYY-MM-DD-赛事-第X轮.json      # 比赛报告
│   │   │   └── YYYY-MM-DD-赛事-第X轮-MO.json   # 赛事统计详情（MO=Match Overview）
│   │   ├── team-b/                     # B队当前赛季比赛数据
│   │   ├── history/                    # 历史逐场比赛报告（2015-2025，按年分目录）
│   │   ├── schedule.json               # 一线队当前赛季赛程
│   │   ├── schedule_b.json             # B队当前赛季赛程
│   │   ├── players.json                # 一线队球员名单
│   │   ├── players_b.json              # B队球员名单
│   │   ├── current_stats.json          # 当季数据统计（进球/助攻/红黄牌）
│   │   ├── seasons.json                # 历史赛季记录（联赛 + 杯赛成绩汇总）
│   │   ├── history_schedule.json       # 历史逐场比赛记录（2015 至今，含主客场教练）
│   │   ├── player_history_stats.json   # 球员历史参赛统计（专家库汇总③）
│   │   ├── goal_details.json           # 逐场进球/助攻明细（专家库汇总②）
│   │   ├── player_appearance_details.json # 球员逐场出场明细（专家库汇总④）
│   │   ├── short_names.json            # 外籍教练/球员简称映射表
│   │   └── competitions.json           # 比赛类型映射
│   ├── match-overview-stats.html       # 赛事统计详情页面
│   ├── match-report.html               # B队赛事报告模板
│   ├── match-report-v2.html            # 一线队赛事报告模板
│   └── history-match-report.html       # 历史赛事报告页面
├── src/
│   ├── components/                     # React组件
│   │   ├── Players.tsx                 # 当前球员信息组件
│   │   ├── Schedule.tsx                # 当前球队赛程组件
│   │   ├── CurrentStats.tsx            # 当季数据统计组件
│   │   ├── PlayerStats.tsx             # 参赛统计查询组件（球员 + 主教练）
│   │   ├── Seasons.tsx                 # 历史赛季排名组件（联赛 + 杯赛汇总）
│   │   ├── Statistics.tsx              # 进球助攻汇总组件
│   │   └── History.tsx                 # 历史比赛统计组件（含历史交锋）
│   ├── App.tsx                         # 主应用组件（侧边栏菜单）
│   └── main.tsx                        # 入口文件
├── scripts/                            # 数据处理脚本
│   ├── collect_match/                  # 赛事数据采集与报告生成（runner/生成器/校验器/字典）
│   ├── normalize_match_report.py       # 报告规范化
│   ├── sync_history_data.py            # 专家库汇总①②
│   ├── update_player_history_stats.py  # 专家库汇总③
│   ├── update_player_appearance_details.py # 专家库汇总④
│   ├── update_stats.py                 # 当季统计
│   └── player-name-map.json            # 海港侧标准名映射（采集侧）
├── datafile/                           # Excel 基线数据（不入库，--full 重算用）
├── .trae/skills/                       # 技能编排（match-result-updater / football-data-audit）
├── docs/                               # 项目文档
└── package.json
```

## 数据更新

### 日常更新比赛赛事报告和结果（Use Skill: match-result-updater）

**首选方式**：在 Trae 中调用 `Use Skill: match-result-updater` 技能，一句话即可完成赛后全部处理：

```
Use Skill: match-result-updater

更新中超第30轮比赛，上海海港vs辽宁铁人
```

技能按固定顺序自动执行三阶段，无需手工干预：

| 阶段 | 自动完成的内容 | 完成判据 |
|---|---|---|
| ① 自动采集 | Flashscore + 懂球帝抓取数据、生成主报告与 MO 报告、V1–V7 校验 | 所选场次全部通过、0 个待人工确认 |
| ② 赛果更新 | 报告标准化、写回赛程比分/状态/裁判/教练/上座/进球者（PK/OG 标记） | 进球者数与比分一致 |
| ③ 汇总统计 | 当季统计 + 专家库四大汇总 + 数据校验 | validate_data.py 硬错误为 0 |

**适用指令示例**：

- 「更新一线队比赛结果，上海海港vs武汉三镇 4:0」
- 「更新中超第31轮比赛，上海海港vsXXX」
- 「更新B队比赛结果，山西崇德荣海vs上海海港富盛经开 0:3」
- 「重跑亚冠第6轮赛事报告」

**新比赛接入**：无需改代码——赛程表（`schedule.json` / `schedule_b.json`）补条目后再说一句「更新中超第X轮，上海海港vsXXX」，技能会按「日期 + 海港比分」自动反查 Flashscore 比赛 ID 并完成采集。仍需人工/联网补齐的仅两项：Flashscore Lineups 阵容与对手主教练（缺失时脚本会打印提醒并在报告中记「未知」，不会编造）。

技能定义见 `.trae/skills/match-result-updater/SKILL.md`，完整流程说明见 [docs/match-result-updater-skill.md](docs/match-result-updater-skill.md)。

### 手动执行采集 runner（备选）

不使用技能时可手动执行（比赛 ID 按日期+比分自动反查，报告直接写入正式目录）：

```bash
# 一线队中超
node scripts/collect_match/run-a-csl.cjs --round 30

# 一线队足协杯 / 亚冠 / 超级杯
node scripts/collect_match/run-a-cups.cjs --type 足协杯 --round 5

# B队中乙（纯懂球帝单源）
node scripts/collect_match/run-b-dqd.cjs --round 30

# 当季统计（增量更新，日常必用）
python scripts/update_stats.py --incremental
```

### 专家库四大汇总统计文件

以下 4 个文件为构建**专家库**所用，是一线队比赛更新流程的必达产物。**日常更新比赛结果时，必须在完成正常的 normalization（比赛报告规范化：球员姓名标准化、场地/赛事名本地化等）之后，才执行相关汇总更新**（B队比赛不进这 4 个文件）：

| # | 文件 | 更新脚本 | 更新方式 |
|---|------|---------|---------|
| 1 | `public/data/history_schedule.json` | `scripts/sync_history_data.py` | 幂等追加新比赛，自动分配 Mxxxx 编号 |
| 2 | `public/data/goal_details.json` | `scripts/sync_history_data.py` | 幂等追加海港方进球（乌龙不进；PK/OG 标记） |
| 3 | `public/data/player_history_stats.json` | `scripts/update_player_history_stats.py` | 增量累加（`update_state.json` 防重复） |
| 4 | `public/data/player_appearance_details.json` | `scripts/update_player_appearance_details.py` | 增量追加出场明细（matchId 关联，同步年度归档 `history/<年>/`） |

**顺序依赖**：`sync_history_data.py` 先跑（分配 matchId），两个增量脚本随后。

**更新后校验**：`python .trae/skills/football-data-audit/scripts/validate_data.py`（硬错误必须为 0）。

### 比赛类型说明

比赛类型通过 `competitions.json` 统一管理：

| 比赛类型 | 全称 | 简称 | 类型标识 | 参赛球队 |
|---------|------|------|---------|---------|
| 中超 | 中国足球协会超级联赛 | 中超 | CSL | 一线队 |
| 杯赛 | 中国足球协会杯 | 杯赛 | CFA | 一线队 |
| 亚冠 | 亚足联冠军精英联赛 | 亚冠 | ACLE | 一线队 |
| 中乙 | 中国足球协会乙级联赛 | 中乙 | C2L | B队 |

### 统计数据说明

当季数据统计支持按比赛类型分组显示：
- 一线队：中超联赛战绩 + 杯赛战绩 + 亚冠战绩（分开统计）
- B队：中乙联赛战绩

统计数据包含：
- 进球榜（Top Scorers）
- 助攻榜（Top Assists）
- 黄牌榜（Yellow Cards）
- 红牌榜（Red Cards）

## 文件说明

| 文件 | 说明 |
|------|------|
| public/data/schedule.json | 一线队当前赛季赛程 |
| public/data/schedule_b.json | B队当前赛季赛程 |
| public/data/players.json | 一线队球员名单 |
| public/data/players_b.json | B队球员名单 |
| public/data/current_stats.json | 当季数据统计（按比赛类型分组） |
| public/data/seasons.json | 历史赛季记录（联赛成绩 + 足协杯/亚冠/超级杯杯赛成绩汇总） |
| public/data/history_schedule.json | 历史逐场比赛记录（含主客场教练，2015 至今；专家库汇总文件①） |
| public/data/player_history_stats.json | 球员历史参赛统计（供参赛统计查询使用；专家库汇总文件③） |
| public/data/goal_details.json | 逐场进球/助攻明细（供进球助攻汇总使用；专家库汇总文件②） |
| public/data/player_appearance_details.json | 球员逐场出场明细 matchId/status/minutes（专家库汇总文件④，联动年度归档） |
| public/data/short_names.json | 外籍教练/球员简称映射表 |
| public/data/competitions.json | 比赛类型映射配置 |
| public/data/team-a/YYYY-MM-DD-赛事-第X轮.json | 一线队单场比赛报告 |
| public/data/team-a/YYYY-MM-DD-赛事-第X轮-MO.json | 一线队赛事统计详情（MO=Match Overview） |
| public/data/team-b/YYYY-MM-DD-赛事-第X轮.json | B队单场比赛报告 |
| public/data/history/YYYY/ | 历史逐场比赛报告（2015-2025，按年份分目录） |
| public/match-overview-stats.html | 赛事统计详情页面 |
| public/history-match-report.html | 历史赛事报告页面 |

### 数据来源说明

| 文件类型 | 数据来源 |
|---------|---------|
| 一线队赛事报告（*.json / -MO.json） | Flashscore（feed + Lineups）+ 懂球帝（中文阵容/裁判/天气/统计）双源采集 |
| B队赛事报告（*.json） | 懂球帝单源采集 |
| 对手主教练中文名 | 联网按比赛日期核实 |
| 历史赛季数据 | `datafile/` Excel 基线 + `scripts/convert_player_history.py` |

### 统计数据字段说明

**current_stats.json 结构**:
```json
{
  "first-team": {
    "competitions": {
      "中国足球协会超级联赛": {
        "matchesPlayed": 15,
        "record": "4胜5平6负",
        "goalsFor": 25,
        "goalsAgainst": 22,
        "points": 17,
        "topScorers": [...],
        "topAssists": [...],
        "yellowCards": [...],
        "redCards": [...]
      }
    }
  },
  "team-b": {
    "competitions": {
      "中国足球协会乙级联赛": {...}
    }
  }
}
```

**match_overview 统计维度**:
- `possession`: 控球率
- `expected_goals`: 预期进球(xG)
- `xgot`: 射正预期进球(xGOT)
- `shots`: 射门统计（总射门、射正、射偏、被封堵）
- `attack`: 进攻统计（进攻三区进入次数、危险进攻、界外球）
- `passing`: 传球统计（传球总数、成功率）
- `duels`: 对抗统计（总对抗、成功率）
- `defense`: 防守统计（拦截、解围、铲抢）
- `goalkeeper`: 门将统计（扑救、出击、高空球）
- `set_pieces`: 定位球统计（角球、任意球、红黄牌）

### 历史赛季数据说明（seasons.json）

`seasons.json` 同时存放联赛成绩与杯赛成绩汇总记录，通过 `league` 字段区分：

- **联赛记录**：`league` 为「中超」等非杯赛名称，含 `rank`（排名）、`points`（积分）等字段
- **杯赛记录**：`league` 为「足协杯」「亚冠联赛」「亚冠精英联赛」「超级杯」之一，`rank` 表示最终成绩（冠军 / 亚军 / 四强 / 八强 / 十六强等），`points: null`，`notes` 存最终成绩备注

```json
{
  "id": 42,
  "season": "2024",
  "league": "足协杯",
  "rank": "冠军",
  "matches": 5,
  "wins": 5,
  "draws": 0,
  "losses": 0,
  "goalsFor": 13,
  "goalsAgainst": 4,
  "points": null,
  "notes": "决赛 3-1 胜山东泰山"
}
```

> 说明：杯赛成绩固化为 `seasons.json` 记录，而非存放在 `history_schedule.json`（该文件仅存逐场记录）；逐场杯赛战绩仍由 `history_schedule.json` 提供。

### 简称映射说明（short_names.json）

存储外籍教练/球员的全名 → 简称映射，便于在页面中以简称展示，并与赛事报告相互映射：

```json
{
  "description": "外籍教练/球员简称映射",
  "coaches": {
    "维托尔·佩雷拉": "佩雷拉",
    "凯文·文森特·穆斯卡特": "穆斯卡特"
  },
  "players": {}
}
```

## 日常维护指南

### 每轮一线队比赛后（核心流程，顺序不可乱）

```bash
# ① 更新赛程 schedule.json（比分/状态/裁判/教练/观众/进球者）
# ② 准备比赛报告 public/data/team-a/YYYY-MM-DD-赛事-第X轮.json

# ③ 报告规范化（专家库汇总的前置条件）
python scripts/normalize_match_report.py "public/data/team-a/YYYY-MM-DD-赛事-第X轮.json"

# ④ 专家库四大汇总（sync 先跑分配 matchId）
python scripts/sync_history_data.py
python scripts/update_player_history_stats.py
python scripts/update_player_appearance_details.py

# ⑤ 当季统计（增量；含分赛事合并与赛季罚分）
python scripts/update_stats.py --incremental

# ⑥ 交叉校验（硬错误必须为 0）
python .trae/skills/football-data-audit/scripts/validate_data.py
```

> 全流程推荐直接使用 **match-result-updater** 技能自动编排（`更新一线队比赛结果，XX vs XX X:X`）。

### B队比赛后

仅更新 `schedule_b.json` + 比赛报告 + `update_stats.py --incremental`（B队数据不进专家库四大汇总文件）。

### 其他周期性维护

| 周期 | 事项 |
|------|------|
| 每周 | 数据一致性检查、备份 `public/data/` 与 `datafile/` |
| 每月/转会期 | 球员名单更新（players.json / players_b.json）、号码核对 |
| 赛季末 | 数据归档至 `history/<年份>/`、seasons.json 赛季汇总、新赛季准备 |

详细操作见 [docs/日常维护工作指南.md](docs/日常维护工作指南.md)。

## Issue 处理流程

代码审查与批量修复遵循项目标准 issue 流程（规范定义于 `.trae/skills/issue-workflow`，清单记录在 `.issues/issues.md`）：

```
review-changes → 生成 issue 清单 → 循环{ next-issue → 修复 → resolve-this-issue 验证 → commit → 清单删除 } → 全量核对 → 清单重写存档
```

| 步骤 | 动作 | 说明 |
|------|------|------|
| ① 发现 | `review-changes` 审查工作区变更/代码 | 全部 issue 记入 `.issues/issues.md`（编号、严重度、文件位置、问题描述），先保证全貌无遗漏 |
| ② 分析 | `next-issue` 取下一个待处理项 | 一次只处理一个，输出根因、影响面、修复方案 |
| ③ 修复验证 | 修复 + `resolve-this-issue` | 验证至少含 `npx tsc --noEmit` 与 `npm run build` 通过；UI 改动需浏览器实测 |
| ④ 提交 | 一个 issue 一个 commit | 提交信息注明 issue 编号，验证通过后从清单删除 |
| ⑤ 收尾 | 全量核对 + 重写清单 | 逐条确认修复在位，复跑 tsc 与 build，清单重写为结案存档 |

**关键约定**：

- issue 清单是唯一进度来源：清单里没有的不处理，解掉的必须删除
- 未经 `resolve-this-issue` 验证通过的修复不得 commit
- 误报/按设计接受项不 commit 代码，但需在清单记录核实证据后移除

使用时直接说「处理 issue」「review-changes」或「next-issue」即可进入该流程。

## 文档

- [docs/项目文件结构与数据说明.md](docs/项目文件结构与数据说明.md) - 目录结构与输出数据文件的生产/消费关系
- [docs/match-result-updater-skill.md](docs/match-result-updater-skill.md) - 比赛结果更新技能全流程说明
- [docs/日常维护工作指南.md](docs/日常维护工作指南.md) - 日常维护节奏（每轮/每周/每月/赛季末）
- [docs/e2e-test-guide.md](docs/e2e-test-guide.md) - E2E 测试说明
- [docs/综合项目报告.md](docs/综合项目报告.md) - 项目技术架构分析报告

## 贡献

欢迎提交Issue和Pull Request！

## 许可证

MIT License
