#!/usr/bin/env node
// run-b-dqd.cjs — 上海海港B队「纯懂球帝单源」批量生成 + 完整性核对（B队唯一维护入口）
//
// 日常新增比赛流程:
//   1. 在 public/data/schedule_b.json 补齐该轮条目（比分/主客队/教练/上座; 客场 venue 填真实场地名则报告采用）
//   2. node scripts/collect_match/run-b-dqd.cjs             # 全量重生成（DQD 原始数据走本地缓存, 不重复请求）
//      node scripts/collect_match/run-b-dqd.cjs --round 31  # 只跑指定轮
//      node scripts/collect_match/run-b-dqd.cjs --from 31 --to 34
//   3. 报告直接写入 public/data/team-b/{date}-中乙-{round}.json; 核对明细在 cache/dqd-b-raw/_summary.json
//
// 字段口径（已确认）: 城市/场地/教练/上座 <- schedule_b.json; 比分/事件/阵容/统计/裁判/天气 <- 懂球帝;
//   懂球帝无阵型/队长 => "未知"; 红黄牌计数取事件流（与 highlights/球员累计自洽）。
//
// CLI:
//   --schedule <path>  赛程表(默认 public/data/schedule_b.json)
//   --out <dir>        报告输出目录(默认 public/data/team-b)
//   --raw <dir>        DQD 原始缓存+核对明细目录(默认 scripts/collect_match/cache/dqd-b-raw)
//   --from N --to N    轮次范围(默认全部)
//   --round N          只跑单轮
'use strict';
const fs = require('fs');
const path = require('path');
const DQD = require('./fetch-dongqiudi.cjs');
const { buildReportBFromDqd } = require('./build-report-b-dqd.cjs');

const ROOT = path.join(__dirname, '..', '..');
const DEFAULT_SCHEDULE = path.join(ROOT, 'public', 'data', 'schedule_b.json');
const DEFAULT_OUT = path.join(ROOT, 'public', 'data', 'team-b');
const DEFAULT_RAW = path.join(__dirname, 'cache', 'dqd-b-raw');
const PORT_ALIAS = /上海海港(B队|富盛经开)?/;

function loadJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
const resolveDir = p => (path.isAbsolute(p) ? p : path.join(process.cwd(), p));

async function main() {
  const args = process.argv.slice(2);
  const get = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
  const schedulePath = get('schedule') || DEFAULT_SCHEDULE;
  const outDir = get('out') ? resolveDir(get('out')) : DEFAULT_OUT;
  const rawDir = get('raw') ? resolveDir(get('raw')) : DEFAULT_RAW;
  const from = Number(get('from') || 1);
  const to = Number(get('to') || 999);
  const only = get('round') ? Number(get('round')) : null;

  const scheduleAll = loadJson(schedulePath);
  const schedule = scheduleAll.filter(s => {
    const r = Number(s.id);
    if (only) return r === only;
    return r >= from && r <= to;
  }).sort((a, b) => Number(a.id) - Number(b.id));
  if (!schedule.length) {
    console.error('✗ 未选中任何轮次：请用 --round N 或 --from/--to 指定，并确认该轮次已在 schedule_b.json 中。');
    process.exit(1);
  }

  // 教练补全: schedule_b 个别轮次漏填教练 => 用同一球队其它轮次的教练（多数票, 同源字段）
  const coachVotes = {};
  for (const s of scheduleAll) {
    for (const [team, c] of [[s.homeTeam, s.home_coach], [s.awayTeam, s.away_coach]]) {
      if (!c || /^(未知|未提供)$/.test(c)) continue;
      (coachVotes[team] = coachVotes[team] || {})[c] = (coachVotes[team][c] || 0) + 1;
    }
  }
  const bestCoach = t => {
    const v = coachVotes[t];
    if (!v) return null;
    return Object.entries(v).sort((a, b) => b[1] - a[1])[0][0];
  };
  for (const s of schedule) {
    if (!s.home_coach) s.home_coach = bestCoach(s.homeTeam) || undefined;
    if (!s.away_coach) s.away_coach = bestCoach(s.awayTeam) || undefined;
  }

  console.log(`[1/3] 抓取懂球帝中乙赛程索引 ...`);
  const rows = await DQD.fetchScheduleRows({ cid: DQD.CID['中乙'] });
  const portRows = rows.filter(r => PORT_ALIAS.test(r.home) || PORT_ALIAS.test(r.away));
  console.log(`      赛程 ${rows.length} 场, 海港B队 ${portRows.length} 场`);

  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const results = [];

  const findRow = s => {
    const cands = portRows.filter(r => r.date === s.date);
    if (cands.length === 1) return cands[0];
    const byScore = cands.filter(r => r.score === s.result);
    if (byScore.length === 1) return byScore[0];
    return null;
  };

  console.log(`[2/3] 逐轮抓取 detail+overview 并生成（共 ${schedule.length} 轮, 原始缓存 ${rawDir}）`);
  for (const s of schedule) {
    const row = findRow(s);
    if (!row) { results.push({ round: s.round, date: s.date, error: 'DQD 赛程索引未找到匹配场次' }); console.log(`  ✗ ${s.round} ${s.date} 未定位`); continue; }
    const id = row.id;
    const dPath = path.join(rawDir, `dqd_detail_${id}.json`);
    const oPath = path.join(rawDir, `dqd_overview_${id}.json`);
    let detail, overview;
    try {
      if (fs.existsSync(dPath) && fs.existsSync(oPath)) {
        detail = loadJson(dPath); overview = loadJson(oPath);
      } else {
        detail = await DQD.fetchDetail(id);
        overview = await DQD.fetchOverview(id);
        fs.writeFileSync(dPath, JSON.stringify(detail, null, 1));
        fs.writeFileSync(oPath, JSON.stringify(overview, null, 1));
      }
    } catch (e) {
      results.push({ round: s.round, date: s.date, dqdId: id, error: `抓取失败: ${e.message}` });
      console.log(`  ✗ ${s.round} ${s.date} 抓取失败 ${e.message}`);
      continue;
    }
    const { report, warnings, audit } = buildReportBFromDqd({ schedule: s, detail, overview });
    const file = path.join(outDir, `${s.date}-${s.type || '中乙'}-${s.round}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    results.push({ round: s.round, date: s.date, file: path.basename(file), ...audit });
    console.log(`  ✓ ${s.round} ${s.date} ${report.match.result} 统计${audit.statCount - audit.statMissing.length}/${audit.statCount} 告警${warnings.length}`);
  }

  // ---- 完整性汇总表 ----
  console.log('\n[3/3] 完整性核对');
  console.log('轮次  日期        比分   进球 换人(主/客) 黄红 首发 替补 统计  缺项            裁判 天气 场地  告警');
  for (const r of results) {
    if (r.error) { console.log(`${r.round}  ${r.date}  错误: ${r.error}`); continue; }
    console.log(
      `${r.round.padEnd(5)} ${r.date}  ${r.result.padEnd(5)} ${String(r.goals).padEnd(4)} ` +
      `${(r.subs.home + '/' + r.subs.away).padEnd(11)} ${(r.cards.home + '/' + r.cards.away).padEnd(4)} ` +
      `${(r.starters.home + '/' + r.starters.away).padEnd(4)} ${(r.bench.home + '/' + r.bench.away).padEnd(4)} ` +
      `${(r.statCount - r.statMissing.length + '/' + r.statCount).padEnd(5)} ${(r.statMissing.join(',') || '-').padEnd(15)} ` +
      `${(r.referee === '未知' ? '✗' : '✓')}    ${(r.weather === '未知' ? '✗' : '✓')}    ${(r.venue === '未知' ? '✗' : '✓')}   ${r.warnings.length}`
    );
  }
  const statIncomplete = results.filter(r => !r.error && r.statMissing.length);
  const statFull = results.filter(r => !r.error && !r.statMissing.length);
  console.log(`\n统计完整: ${statFull.length}/${results.length} 场; 缺项场次: ${statIncomplete.length}`);
  for (const r of statIncomplete) console.log(`  ${r.round} ${r.date} 缺: ${r.statMissing.join(',')}`);
  fs.writeFileSync(path.join(rawDir, '_summary.json'), JSON.stringify(results, null, 2));
  console.log(`\n报告目录: ${outDir}`);
  console.log(`核对明细: ${path.join(rawDir, '_summary.json')}`);
  const failed = results.filter(r => r.error);
  if (failed.length) {
    console.error(`✗ ${failed.length} 场失败：${failed.map(r => r.round).join(', ')}；请先修复再进入赛果与汇总更新`);
    process.exitCode = 1;
  }
}

main().catch(e => { console.error(e); process.exit(1); });
