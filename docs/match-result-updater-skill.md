# Match Result Updater Skill

## 概述

本技能用于上海海港足球俱乐部比赛结果的赛后全流程处理，覆盖一线队与B队。调用一次即可完成：

1. **自动抓取**赛事数据并生成赛事报告（Flashscore + 懂球帝双源，一线队；纯懂球帝单源，B队）
2. **更新赛果**与赛程明细（比分、状态、裁判、教练、上座、进球者）
3. **更新统计数据**（当季统计 + 一线队四大历史汇总文件）
4. **执行数据校验**（硬错误必须为 0）

技能定义位于 `.trae/skills/match-result-updater/SKILL.md`，处理脚本位于 `scripts/` 与 `scripts/collect_match/`。

## 触发条件

通过技能触发（`Use Skill: match-result-updater`），或用户输入以下类似指令时触发：

- "更新中超第X轮比赛，上海海港vsXXXX"
- "更新一线队比赛结果，上海海港vs武汉三镇 4:0"
- "更新B队比赛结果，山西崇德荣海vs上海海港富盛经开 0:3"
- "重跑亚冠第6轮赛事报告"

## 全流程处理过程

### 阶段一：自动抓取并生成赛事报告

一线队按赛事类型选择入口，报告直接写入正式目录 `public/data/team-a/`：

```powershell
# 中超（单轮 / 连续轮次）
node scripts/collect_match/run-a-csl.cjs --round 30
node scripts/collect_match/run-a-csl.cjs --from 28 --to 30

# 足协杯 / 亚冠 / 超级杯
node scripts/collect_match/run-a-cups.cjs --type 足协杯 --round 5
node scripts/collect_match/run-a-cups.cjs --type 亚冠 --round 6
```

B队走纯懂球帝单源管线，报告写入 `public/data/team-b/`：

```powershell
node scripts/collect_match/run-b-dqd.cjs --round 30
```

runner 自动完成：Flashscore feed 抓取、懂球帝 detail/overview 抓取、config 生成、`collect-match.cjs` 调用、主报告与 MO 报告生成、V1–V7 自动校验。缓存优先，已有缓存不重复请求。

**比赛 ID 自动定位**：未登记在 `MATCHES` 数组的轮次会自动建临时条目——Flashscore 比赛 ID 按「日期 + 海港比分」从当日赛程 feed 反查（只需识别海港队名，不依赖对手中英文对照表）；懂球帝比赛 ID 按日期从赛事索引反查。反查失败时脚本以非 0 退出码退出，并提示用 `--fs-id <比赛ID> --opp-coach <教练名>` 显式指定。

**失败保护**：未选中任何场次、或任一场次失败时，runner 以非 0 退出码结束并列出失败轮次，不进入后续阶段。一线队主报告与 MO 必须均存在且 0 个「待人工确认」字段。

### 阶段二：更新赛果与赛程明细

对已写入正式目录且通过采集门槛的报告执行：

```powershell
# 1. 报告标准化（球员名、场馆、赛事名、时间线名称）
python scripts/normalize_match_report.py public/data/team-a/YYYY-MM-DD-赛事类型-轮次.json

# 2. 回填赛程明细（裁判、双方教练、上座、进球者）
python scripts/update_schedule_details_v2.py
```

同时从报告写回赛程条目：`result = report.match.result`、`status = "已结束"`。杯赛保留完整结果（如 `1-1 (点球 4-3)`）。点球进球者标 `(PK)`，乌龙标 `(OG)`。

一致性核对：常规时间及加时进球者数量必须与两侧比分一致（点球大战不计入）；赛程结果、报告结果、事件累计比分三者一致。任何不一致先修复，不进入汇总阶段。

### 阶段三：更新汇总数据

```powershell
# 当季统计（两队）
python scripts/update_stats.py --incremental

# 一线队四大历史汇总（严格按此顺序）
python scripts/sync_history_data.py
python scripts/update_player_history_stats.py
python scripts/update_player_appearance_details.py

# 最终校验
python .trae/skills/football-data-audit/scripts/validate_data.py
```

`sync_history_data.py` 必须先跑（为出场明细分配 Mxxxx matchId）；两个球员脚本默认增量，`processed` 清单防重复累计。B队比赛不进入四大历史文件。

最终校验硬错误必须为 0；WARN 按既有基线判断，不为此改写历史数据。

## 新比赛接入

说"更新中超第X轮，上海海港vsXXXX"即可按关键词定位处理，无需改代码：

1. 在 `public/data/schedule.json` 补齐该场条目（`type`、`round`、`date`、`time`、`homeTeam`、`awayTeam`、`result`、`status`）。
2. 直接运行 runner，比赛 ID 自动反查（见阶段一）。
3. 反查失败时用浏览器代理打开 Flashscore 比赛页取 ID，`--fs-id` 重跑。
4. 需人工/联网补齐：Flashscore Lineups 阵容 JSON（存 `scripts/collect_match/cache/a-2026-csl/a-lineups/`，缺失时懂球帝兜底并打印提醒）、对手主教练核实（`--opp-coach`）。
5. 反复重跑的比赛可把 `{ round, fsId, dqdId, oppCoach }` 补进 `MATCHES` 留档（非必需）。

B队新比赛只需在 `schedule_b.json` 补条目后运行 `run-b-dqd.cjs --round N`。

## 修改的文件

| 文件 | 说明 |
|------|------|
| `public/data/schedule.json` | 一线队赛果、状态、赛程明细 |
| `public/data/schedule_b.json` | B队赛果、状态、赛程明细 |
| `public/data/team-a/` | 一线队主报告与 MO 报告 |
| `public/data/team-b/` | B队主报告 |
| `public/data/current_stats.json` | 当季统计 |
| `public/data/history_schedule.json` | 历史比赛记录（Mxxxx 编号） |
| `public/data/goal_details.json` | 历史进球记录 |
| `public/data/player_history_stats.json` | 球员历史统计 |
| `public/data/player_appearance_details.json` | 球员出场明细 |
| `public/data/history/<年份>/` | 年度出场记录 |
| `scripts/update_state.json` | 增量处理状态（baselineDate / processed） |

## 球员名称口径

球员中文名以 `public/data/players.json` 为唯一标准（B队用 `players_b.json`）。2026-12-06 已完成全量归一，历史旧档案名（让·克劳德、马特乌斯·维塔尔、梅伦多、吾米提江.玉苏普等）已统一为标准名并合并分裂条目。增量脚本的 ALIAS_MAP 与生成侧 `scripts/player-name-map.json` 同向归一，不会出现同义异名导致的分开统计。

## 验证检查

1. **采集门槛**：runner 所选场次全部通过、退出码 0、0 个「待人工确认」
2. **赛果一致**：进球者数量与比分一致；赛程、报告、事件累计比分一致
3. **汇总顺序**：`sync_history_data.py` 先于两个球员增量脚本
4. **最终校验**：`validate_data.py` 硬错误为 0

## 手动执行步骤

按上文「全流程处理过程」三阶段顺序执行对应命令即可。日常更新注意：

- `update_stats.py` 必须带 `--incremental`；`--full` 仅用于明确的数据修复
- 两个球员增量脚本日常不传 `--full`（全量重算会以 Excel 基线重建，仅数据修复用）
- 一线队报告不需要也不应传 `--out`（默认即正式目录）

## 故障排除

### 问题：runner 显示"未选中任何场次"并以非 0 退出
- 检查 `--round` / `--type` 参数是否正确
- 确认该轮次已在 `schedule.json` 中登记

### 问题：Flashscore 比赛 ID 自动反查失败
- 日赛程 feed 只覆盖近期若干天，历史场次需用浏览器代理从 Flashscore 比赛页取 ID 后 `--fs-id` 重跑
- 加时/点球大战场次比分口径特殊时，同样显式指定 `--fs-id`

### 问题：比赛结果未显示
- 检查赛程文件中的比分格式是否正确（"X-Y"，杯赛点球为 "X-Y (点球 A-B)"）
- 确认状态已设置为 "已结束"

### 问题：球员姓名显示错误或统计分开
- 以 `players.json` 标准名为准核对
- 新别名需同步 `normalize_match_report.py` 与两个增量脚本的 ALIAS_MAP

### 问题：统计数据未更新
- 确认按顺序运行了汇总脚本
- 查看 `scripts/update_state.json` 的 `processed` 清单，防止重复或遗漏
- 增量判定依据文件名日期前缀，不是文件修改时间

## 总结

本技能将"自动采集生成报告 → 赛果与赛程明细更新 → 当季统计与历史汇总更新 → 数据校验"整合为一次调用可完成的流水线。新比赛仅需赛程表补条目即可接入，比赛 ID、数据抓取、报告生成、校验全部自动执行；Lineups 阵容与对手主教练仍需人工/联网补齐，缺失时明确提醒并记「未知」，不猜测。
