---
name: match-result-updater
description: 自动抓取并生成上海海港一线队或B队赛事报告，再更新赛果、当季统计与历史汇总。用户要求更新比赛结果、更新赛事报告或赛后同步数据时使用。
---

# Match Result Updater

按「自动采集并生成报告 → 更新赛果与赛程明细 → 更新汇总数据 → 校验」的顺序执行。不要先跑汇总脚本再补报告。报告一律写入正式目录，不涉及临时或备份目录。

所有命令从仓库根目录执行。脚本保留在项目 `scripts/`，本技能负责统一编排，无需手工逐个决定后续步骤。

## 0. 处理总览（速查）

**典型触发**：更新中超第30轮，上海海港vs辽宁铁人 / 更新B队第31轮比赛结果 / 重跑亚冠第6轮报告。

**固定流程**（按序执行，任一步失败即停）：

| 阶段 | 做什么 | 命令 | 完成判据 |
|---|---|---|---|
| 1 采集 | 抓 Flashscore 与懂球帝，生成主报告和 MO，跑 V1–V7 | `run-a-csl` / `run-a-cups` / `run-b-dqd` | 所选场次全通过、退出码 0、0 个待确认 |
| 2 赛果 | 标准化报告，写回 result/status，回填裁判、教练、上座、进球者 | `normalize_match_report.py`、`update_schedule_details_v2.py` | 进球者数等于比分，赛程与报告一致 |
| 3 汇总 | 当季统计，一线队四大历史汇总，最终校验 | `update_stats.py --incremental`、`sync_history_data.py`、`update_player_history_stats.py`、`update_player_appearance_details.py`、`validate_data.py` | 校验硬错误为 0 |

**命令速查**：

| 场景 | 命令 |
|---|---|
| 中超单轮 | `node scripts/collect_match/run-a-csl.cjs --round N` |
| 中超多轮 | `node scripts/collect_match/run-a-csl.cjs --from A --to B` |
| 足协杯/亚冠/超级杯 | `node scripts/collect_match/run-a-cups.cjs --type <赛事> --round N` |
| B队单轮 | `node scripts/collect_match/run-b-dqd.cjs --round N` |
| 未登记的新场次 | 同上；runner 按日期+海港比分自动反查 Flashscore ID |
| 反查失败 | 追加 `--fs-id <比赛ID> --opp-coach <教练名>` |

**自动完成**：Flashscore feed、懂球帝 detail/overview、比赛 ID 反查、加时与点球识别、主报告与 MO 生成、V1–V7 校验，以及赛果与汇总脚本的串联。

**仍需补齐**：Flashscore Lineups 阵容 JSON（阵型与队长）、对手主教练联网核实、新场馆入字典。缺失时脚本打印 `[提醒]`、报告记「未知」，不得编造。

**硬性约束**：

- 报告只写 `public/data/team-a/` 或 `public/data/team-b/`，不使用临时或备份目录。
- 采集未通过不得进入赛果与汇总；汇总中途失败则停止后续步骤。
- `update_stats.py` 日常必须带 `--incremental`。
- 一线队 `sync_history_data.py` 必须先于两个球员增量脚本；B队不进入四大历史文件。
- 球员中文名以 `public/data/players.json` 为唯一标准（见第 5 节），汇总各文件不得出现同义异名造成分开统计。

## 1. 先确定模式与目标场次

### 日常赛后更新

用于新结束的比赛。必须完成本技能全部适用阶段：

1. 自动抓取数据并生成正式赛事报告。
2. 以报告为准更新赛程赛果、状态、裁判、教练、上座和进球者。
3. 更新当季统计；一线队还必须更新四大历史汇总文件。
4. 执行数据校验，硬错误为 0 才完成。

### 适用边界

所有触发都走同一条正式链路：一线队报告写入 `public/data/team-a/`，B队写入 `public/data/team-b/`，随后更新赛果与汇总数据。

- 不要创建或使用临时目录、备份目录，也不要传 `--out` 改变输出位置。
- 重跑已有比赛同样写正式目录并按完整流程更新，不做「先备份再转正」。
- 只有用户明确要求比对或隔离输出时，才额外处理输出位置。

### 定位输入

从用户输入和赛程表确定：队伍（一线队/B队）、赛事类型、日期、轮次、主客队。比分可作为定位辅助，但最终以新报告 `match.result` 为准。

开始前查看：

- `public/data/schedule.json` 或 `public/data/schedule_b.json`，确认目标条目和文件命名前缀。
- `scripts/update_state.json`，查看 `baselineDate`、`lastMatch` 和各脚本 `processed`，避免重复累计。

若赛程条目不存在，先补齐唯一 `id`、`round`、`date`、`time`、`homeTeam`、`awayTeam`、`venue`、`city`、`type`。一线队新条目可先设 `result: "-"`、`status: "未开始"`；报告生成后再更新。

## 2. 阶段一——自动抓取并生成赛事报告

### 2.1 一线队入口

报告固定写入正式目录 `public/data/team-a`，不需要也不应传 `--out`。

中超使用 `run-a-csl.cjs`：

```powershell
# 单轮
node scripts/collect_match/run-a-csl.cjs --round 30

# 连续轮次
node scripts/collect_match/run-a-csl.cjs --from 28 --to 30
```

足协杯、亚冠、超级杯使用 `run-a-cups.cjs`：

```powershell
node scripts/collect_match/run-a-cups.cjs --type 足协杯 --round 5
node scripts/collect_match/run-a-cups.cjs --type 亚冠 --round 6
node scripts/collect_match/run-a-cups.cjs --type 超级杯
```

新比赛可直接用命令行参数，无需先改代码：

```powershell
# 轮次未登记在 MATCHES 时：按赛程日期 + 海港比分自动反查 Flashscore 比赛ID
node scripts/collect_match/run-a-cups.cjs --type 足协杯 --round 8

# 自动反查失败（历史场次或比分口径特殊）时显式给 ID 与对手教练
node scripts/collect_match/run-a-cups.cjs --type 足协杯 --round 8 --fs-id <fsMatchId> --opp-coach <教练名>

# 已登记轮次临时覆盖 ID / 教练
node scripts/collect_match/run-a-csl.cjs --round 30 --fs-id <fsMatchId> --opp-coach <教练名>
```

一线队每场生成：

- `public/data/team-a/YYYY-MM-DD-赛事类型-轮次.json`
- `public/data/team-a/YYYY-MM-DD-赛事类型-轮次-MO.json`

runner 会依次完成 Flashscore feed 抓取、懂球帝 detail/overview 抓取、config 写入、`collect-match.cjs` 调用、主报告与 MO 生成以及 V1–V7 校验。缓存优先，已有缓存不重复请求。

### 2.2 B队入口

B队只走懂球帝单源管线：

```powershell
# 单轮
node scripts/collect_match/run-b-dqd.cjs --round 30

# 连续轮次
node scripts/collect_match/run-b-dqd.cjs --from 28 --to 30
```

B队每场只生成主报告 `public/data/team-b/YYYY-MM-DD-中乙-轮次.json`。懂球帝比赛 ID 从中乙赛程索引按日期自动定位，比分只在同日出现多个候选时辅助消歧。

### 2.3 新比赛接入 runbook

用户说「更新中超第X轮，上海海港vsXXXX」这类指令时，先按关键词定位，再抓取。不要凭记忆编造 ID、教练或阵容。

自动部分：

1. 在 `public/data/schedule.json` 补齐或确认该场条目（`type`、`round`、`date`、`time`、`homeTeam`、`awayTeam`、`result`、`status`）。未开赛的场次先设 `result: "-"`。
2. 直接运行 runner：`--round N`（杯赛再加 `--type`）。未登记在 `MATCHES` 的轮次会自动建临时条目：
   - Flashscore 比赛 ID 按「日期 + 海港比分」从当日赛程 feed 反查，只需认得海港队名，不依赖对手中英文对照表。
   - 懂球帝比赛 ID 按日期从对应赛事索引反查；超级杯无索引，需从懂球帝球队页内嵌比赛对象取。
3. 反查失败时脚本会退出并提示用 `--fs-id` 显式指定。此时用浏览器代理打开 Flashscore 结果页或球队页取得 ID，再用 `--fs-id` 重跑。日赛程 feed 只覆盖近期若干天，历史场次必须走这条。

仍需人工或联网补齐的部分：

4. Flashscore Lineups 页结构化阵容（阵型、教练、队长、首发替补英文名+号码），保存为 `scripts/collect_match/cache/a-2026-csl/a-lineups/{date}-{type}-{round}.json`，结构参照 `scripts/collect_match/example-2026-11-08.lineups.json`。缺失时用懂球帝兜底并打印提醒，不得猜测阵型或队长。
5. 联网搜索并按比赛日期核实对手主教练，用 `--opp-coach` 传入或写入 `MATCHES`，注意换帅和代理指挥时间线。未提供时报告记「未知」并打印提醒，不要编造。
6. 同一场比赛若会反复重跑，可把 `{ round, fsId, dqdId, oppCoach }`（杯赛再加 `type`、`roundStr`）补进 `MATCHES`，便于留档；非必需。

B队新比赛只需在 `schedule_b.json` 补齐条目，再运行 `run-b-dqd.cjs --round N`。城市、场地、教练、上座采用赛程表；B队主场固定为「乐动力临港足球综合运动中心」。若赛程暂未填写比分，生成后必须重点核对懂球帝主客方向，再继续赛果更新。

### 2.4 数据源与名称口径

| 数据 | 一线队来源 | B队来源 |
|---|---|---|
| 比分、事件、技术统计、上座 | Flashscore feed 为主，懂球帝补充 | 懂球帝 |
| 对手中文名、裁判、天气、场地 | 懂球帝 detail/overview | 懂球帝 |
| 阵型、队长、号码与英文阵容 | Flashscore Lineups 结构化数据 | 懂球帝没有则未知 |
| 对手主教练 | 联网按比赛日期核实 | `schedule_b.json` |
| 城市、场馆、教练、上座补充 | 赛程表与标准字典 | `schedule_b.json` |
| 加时、点球大战 | 懂球帝 `ets_*`、`ps_*` 与 Flashscore periods | 按懂球帝实际字段 |

必须遵守：

- `scripts/player-name-map.json` 只维护上海海港一侧标准名，不把对手球员写入映射表。
- 对手名称通过懂球帝号码、阵容和事件分钟桥接获得；海港名称优先采用本站标准映射。
- 名称使用简名风格，覆盖规则在 `scripts/collect_match/name-style.json`。
- 场馆使用 `scripts/collect_match/venue-dict.json` 标准字典，新场馆核实后再补字典。
- 阵型与队长出现来源分歧时采信 Flashscore Lineups。
- 一线队报告赛季标签使用起始年，跨年亚冠也归入起始年。

### 2.5 采集完成门槛

继续下一阶段前必须满足：

- runner 汇总显示所选场次全部通过；一线队 V1–V7 无 FAIL。
- runner 在「未选中任何场次」或「任一场失败」时以非 0 退出码结束，看到 `✗` 与失败轮次提示即视为失败，不要继续后续阶段。
- 一线队主报告和 MO 均存在，0 个「待人工确认」；有缺项先补数据源并重跑。
- 报告比分、主客队、赛事、轮次、日期与目标场次一致。
- 海港侧球员名、进球、助攻、红黄牌、换人和出场时间优先逐项核对；对手小问题单独列出，不掩盖海港侧错误。
- B队查看 `scripts/collect_match/cache/dqd-b-raw/_summary.json`；统计缺项只有确认懂球帝源本身缺失才可保留，并明确说明。

PowerShell 下批量运行时将输出重定向到日志文件，不要经 `Select-Object` 等管道消费 runner 输出，以免提前断流。避免在 `node -e` 内嵌中文和复杂引号，需要临时逻辑时使用临时 `.cjs` 文件。

## 3. 阶段二——更新赛果与赛程明细

仅对已经写入正式目录且通过采集门槛的报告执行。

### 3.1 报告标准化

对本次生成的主报告显式传参，不得无参数运行：

```powershell
python scripts/normalize_match_report.py public/data/team-a/YYYY-MM-DD-赛事类型-轮次.json
```

B队改为对应的 `public/data/team-b/*.json` 路径。该步骤标准化球员名、场馆、赛事名和时间线名称。

### 3.2 更新赛果

按日期、主客队找到赛程条目，从报告写回：

- `schedule.result = report.match.result`
- `schedule.status = report.match.status`，已赛应为「已结束」

保留完整杯赛结果，例如 `1-1 (点球 4-3)`，不要把点球大战比分并入常规时间比分。

### 3.3 回填赛程明细

赛果和状态更新后运行：

```powershell
python scripts/update_schedule_details_v2.py
```

脚本从正式报告提取：

- `officials.referee` → `referee`
- `lineups.home.manager` / `lineups.away.manager` → 双方教练
- `match.attendance` → `attendance`
- `matchTimeline` 的进球事件 → `scorers`

点球标 `(PK)`，乌龙标 `(OG)`。脚本只填赛程中不存在的字段；若本次是纠正既有字段，先核对报告，再明确修改对应字段，不能假设脚本会覆盖旧值。

### 3.4 赛果一致性核对

逐场确认：

- 常规时间及加时进球者数量与两侧比分一致，点球大战不计入常规进球者数。
- 每个进球只出现一次；替补进球不得遗漏。
- 点球、乌龙标记正确，乌龙球助攻不计助攻。
- 赛程结果、报告结果、事件累计比分三者一致。

任何一项不一致都停止，先修报告或赛程，不得继续汇总。

## 4. 阶段三——更新汇总数据

逐步执行并检查输出；任一步失败则停止后续步骤。

### 4.1 一线队与B队当季统计

```powershell
python scripts/update_stats.py --incremental
```

必须显式使用 `--incremental` 进行日常更新。`--full` 只用于明确的数据修复，不作为日常默认。

### 4.2 一线队四大历史汇总文件

以下仅适用于一线队，严格按顺序执行：

```powershell
python scripts/sync_history_data.py
python scripts/update_player_history_stats.py
python scripts/update_player_appearance_details.py
```

B队比赛不进入这四个文件，跳过本小节。

| # | 文件 | 更新脚本 | 更新方式 |
|---|---|---|---|
| 1 | `public/data/history_schedule.json` | `sync_history_data.py` | 幂等追加新比赛，分配 Mxxxx matchId |
| 2 | `public/data/goal_details.json` | `sync_history_data.py` | 幂等追加海港进球，去重并保留 PK/OG 口径 |
| 3 | `public/data/player_history_stats.json` | `update_player_history_stats.py` | 默认增量累加，`processed` 防重复 |
| 4 | `public/data/player_appearance_details.json` | `update_player_appearance_details.py` | 默认增量追加明细并同步年度归档 |

`sync_history_data.py` 必须先跑，为后续出场明细提供 matchId。两个球员脚本日常均不传 `--full`。

汇总口径：

- 首发来自 `lineups.{role}.players[]`；替补出场来自带 `substitutedAt` 或 `minutes > 0` 的替补。
- 进球只取 `matchTimeline` 的非乌龙 `goal` 与 `penalty_goal`；门将失球、零封、扑点记到当场门将。
- 出场明细条目共用 `{matchId, status, minutes}`，状态只用「首发」或「替补」；替补未登场不进入 details。
- 事件字段 `goals/penaltyGoals/assists/yellowCards/redCards` 仅在大于 0 时写入，goals 含点球，penaltyGoals 是其子集。
- 年度文件写入 `public/data/history/<起始年>/<起始年>-出场记录.json`；跨年赛事归入起始年，同一球员同一年份只保留一个 seasons 节点并按 matchId 去重。
- 增量处理依据文件名日期前缀和 `scripts/update_state.json`，不是文件修改时间。基线日及之前的数据已冻结；历史补缺不能直接当日常增量处理。

### 4.3 最终校验

```powershell
python .trae/skills/football-data-audit/scripts/validate_data.py
```

硬错误必须为 0。WARN 按 `football-data-audit` 技能的既有基线判断，不为消除既有 WARN 擅自改写历史数据。

## 5. 姓名标准化与别名

**球员中文名以 `public/data/players.json` 为唯一标准**（B队用 `players_b.json`），所有报告、汇总、赛程 scorers 使用同一套名字，避免分开统计。2026-12-06 已完成全量归一：旧档案名（让·克劳德、让·克洛德、马特乌斯·维塔尔、梅伦多、吾米提江.玉苏普、吾米提江·玉素甫）已全部迁移并合并分裂条目。

报告标准化与增量脚本共用同一映射方向——一切写法归一到 players.json 标准名：

| Alias（各来源写法） | 标准名（players.json） |
|---|---|
| 让·克劳德 / 让·克洛德 / 让·克劳德·阿齐兹 / 克劳德 | 让克劳德 |
| 马特乌斯·维塔尔 / 马特乌斯·维塔乌 | 维塔尔 |
| 梅伦多 / 奇科·梅伦多 | 奥斯卡·梅伦多 |
| 吾米提江.玉苏普 / 吾米提江·玉素甫 / 乌米提江 | 吾米提江 |
| 莱奥 / 莱昂纳多·席尔瓦 | 莱昂纳多 |
| 布朗宁 / Tyias Browning | 蒋光太 |
| 马修·奥尔 / Matthew Orr | 安永佳 |

历史球员（不在 players.json）的错字修正保持不变：

| Alias | 修正名 |
|---|---|
| 柏佳俊 | 柏佳骏 |
| 阿布拉汗 | 阿布拉汗·哈力克 |

口径说明：

- 生成侧标准名来自 `scripts/player-name-map.json`（cn 字段与 players.json 对齐，旧写法仅作为 cn_variants 输入别名）。
- `update_player_history_stats.py` 与 `update_player_appearance_details.py` 的 ALIAS_MAP 与上表同向；`--full` 全量重算时 Excel 基线名字也过同一映射，不会回退旧档案名。
- `player_history_stats.json` 的 `short_name` 是展示简名字段（如让克劳德→克劳德），不参与统计归并，保留不动。
- `history/<年份>/` 历史归档中带后缀的历史条目（如「吾米提江.玉苏普(U21)(B名单)」）属历史数据，不做增量重写。
- 发现新别名时，先以 players.json 核实标准名，再同步 `normalize_match_report.py` 与两个增量脚本的 ALIAS_MAP；不要仅改单场报告造成汇总重名。

## 6. 产物与完成汇报

日常更新可能修改：

| 文件或目录 | 适用队伍 | 内容 |
|---|---|---|
| `public/data/schedule.json` | 一线队 | 赛果、状态、赛程明细 |
| `public/data/schedule_b.json` | B队 | 赛果、状态、赛程明细 |
| `public/data/team-a/` | 一线队 | 主报告与 MO |
| `public/data/team-b/` | B队 | 主报告 |
| `public/data/current_stats.json` | 两队 | 当季统计 |
| `public/data/history_schedule.json` | 一线队 | 历史比赛记录 |
| `public/data/goal_details.json` | 一线队 | 历史进球记录 |
| `public/data/player_history_stats.json` | 一线队 | 球员历史统计 |
| `public/data/player_appearance_details.json` | 一线队 | 球员出场明细 |
| `public/data/history/<年份>/` | 一线队 | 年度出场记录 |
| `scripts/update_state.json` | 一线队 | 增量处理状态 |

完成后简要汇报：生成报告路径、赛果、赛程明细核对结果、当季统计更新结果、一线队四大汇总新增/增量情况、最终校验硬错误数，以及仍需人工确认的来源缺口。不要只报告脚本执行成功。
