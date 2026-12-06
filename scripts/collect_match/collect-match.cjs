#!/usr/bin/env node
// collect-match.cjs — 上海海港一队赛事报告采集与生成一体化入口（每场比赛可复用）
// （B队/中乙走 run-b-dqd.cjs 纯懂球帝管线, 不经过本脚本）
//
// 流程: 备齐 Flashscore feed(本地文件优先, 缺失自动在线抓取) -> 程序化解析 ->
//       名字映射解析(不猜原则) -> 生成主报告 + MO 详细数据报告 -> 自动校验(V1-V7)
//
// 用法:
//   node collect-match.cjs <match-config.json>          全流程
//   node collect-match.cjs fetch --id <fsMatchId> [--out <dir>] [--kind st|sui|dc|dos]
//   node collect-match.cjs build --config <cfg.json>    仅生成(同全流程, 需文件齐全)
//   node collect-match.cjs validate --report <f> --feed <f>
//
// ---- match-config.json 字段 ----
// 必填:
//   season        赛季(如 "2026", 对应 player-name-map.json 的 seasons 节点)
//   date time     比赛日期/开球时间(如 "2026-11-08" "15:30")
//   round matchweek   轮次(如 "第30轮" 30)
//   home_team away_team  两队中文名(上海海港为主队时 home_team=上海海港)
//   port_side     上海海港所在侧: "home" | "away"
//   out_dir out_prefix   输出目录与文件名前缀 -> 生成 {prefix}.json 与 {prefix}-MO.json
// 可选:
//   fs_match_id   Flashscore 比赛 ID(比赛页 URL /match/{id}/ 里的 id); 有它才能自动抓 feed
//   report_id     主报告 match.id(站内编号, 人工分配)
//   competition   赛事英文名(走字典: "Chinese Super League"/"AFC Champions League Elite"...) 或 competition_cn 直接给中文
//   city / venue_cn   城市/场馆中文名(不猜: feed 场馆不在字典时人工填)
//   opponent_coach    对手教练中文名(人工核实后填, 不填为未知)
//   opponent_default_nationality / opponent_nationalities {英文名:国籍}   对手球员国籍约定
//   sofa_url / sofa_event_id   Sofascore 溯源链接
//   summary / key_factors     人工覆盖自动生成的战报文案
//   files { sui, st, dc, dos, sofascore, lineups }   预抓取文件路径(相对 config 所在目录); 缺失的 feed 自动在线抓取
//   work_dir      中间文件目录(默认 config 同目录), 产出 parsed-{prefix}.json
//   players_json  海港球员档案路径(默认 public/data/players.json, 换赛季时更新)
//
// ---- lineups JSON 格式(Flashscore Lineups 页结构化抓取, 参见 example-2026-11-08.lineups.json) ----
//   { "home": { "formation": "3-4-3", "coach": "Muscat K.",
//               "starters": [ { "number": 1, "en": "Yan Junling", "gk": true, "captain": true }, ... ],
//               "bench": [ { "number": 31, "en": "Bao Shimeng" }, ... ] },
//     "away": { ... } }
//   替补归队以 feed 换人事件 IA 字段为准(自动), lineups 只提供号码+英文名。
'use strict';
const fs = require('fs');
const path = require('path');
const fetchFs = require('./fetch-flashscore.cjs');
const { parseFeeds } = require('./parse-flashscore-feed.cjs');
const validate = require('./validate-report.cjs');

function usage() {
  console.log('用法:\n  node collect-match.cjs <match-config.json>\n  node collect-match.cjs fetch --id <fsMatchId> [--out <dir>] [--kind st|sui|dc|dos]\n  node collect-match.cjs validate --report <f> --feed <f>\n字段说明见脚本头部注释。');
}

function readJson(p, label) {
  if (!p || !fs.existsSync(p)) throw new Error(`${label} 文件不存在: ${p}`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

async function runFull(configPath) {
  const cfg = readJson(configPath, 'config');
  for (const k of ['season', 'date', 'round', 'home_team', 'away_team', 'port_side', 'out_dir', 'out_prefix']) {
    if (cfg[k] === undefined) throw new Error(`config 缺少必填字段: ${k}`);
  }
  if (cfg.matchweek === undefined) throw new Error('config 缺少必填字段: matchweek');
  const buildReport = require('./build-report.cjs').build;
  const base = path.dirname(path.resolve(configPath));
  const resolveF = p => p ? (path.isAbsolute(p) ? p : path.join(base, p)) : null;
  const work = cfg.work_dir ? (path.isAbsolute(cfg.work_dir) ? cfg.work_dir : path.join(base, cfg.work_dir)) : base;
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(cfg.out_dir, { recursive: true });

  // ---- 1. 备齐 feed 文件（本地优先, 缺失在线抓） ----
  async function ensureFeed(kind) {
    let f = resolveF((cfg.files || {})[kind]);
    const text = f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    if (text && text !== '0') return f;
    if (!cfg.fs_match_id) return null;
    console.log(`  feed ${kind} 缺失, 在线抓取 (match ${cfg.fs_match_id}) ...`);
    try {
      const r = await fetchFs.fetchFeed(cfg.fs_match_id, kind, work);
      if (r.empty) { console.log(`  feed ${kind} 为空(正常, 如 dos) -> 忽略`); return null; }
      console.log(`  已抓取 ${r.file} (${r.size} bytes)`);
      return r.file;
    } catch (e) { console.warn(`  抓取 ${kind} 失败: ${e.message}`); return null; }
  }
  const sui = await ensureFeed('sui');
  if (!sui) throw new Error('df_sui feed 不可得（事件/比分/裁判/场馆均来自它, 必须361）');
  const st = await ensureFeed('st');
  const dc = await ensureFeed('dc');
  const dos = await ensureFeed('dos');

  // ---- 2. 程序化解析 ----
  const P = parseFeeds(sui, st, dc, dos);
  const parsedPath = path.join(work, `parsed-${cfg.out_prefix}.json`);
  fs.writeFileSync(parsedPath, JSON.stringify(P, null, 2));
  console.log(`  解析: 半场 ${P.halftimeScore} 全场 ${P.fulltimeScore} | 进球 ${P.goals.length} 换人 ${P.subs.length} 黄牌 ${P.cards.filter(c => c.card === 'yellow').length} 红牌 ${P.cards.filter(c => c.card === 'red').length}`);

  // ---- 3. 可选输入: Sofascore 统计 / Lineups / 懂球帝中文数据 ----
  const sofascorePath = resolveF((cfg.files || {}).sofascore);
  const sofascore = sofascorePath && fs.existsSync(sofascorePath) ? readJson(sofascorePath, 'sofascore') : null;
  const lineupsPath = resolveF((cfg.files || {}).lineups);
  const lineups = lineupsPath && fs.existsSync(lineupsPath) ? readJson(lineupsPath, 'lineups') : null;

  // ---- 3b. 懂球帝（中文阵容/裁判/天气/统计）: 本地文件优先, 其次 dqd_match_id 或 dqd_auto 自动定位+在线抓取 ----
  let dongqiudi = null;
  const dqdFiles = cfg.files || {};
  const dqdDetailPath = resolveF(dqdFiles.dongqiudi_detail);
  const dqdOverviewPath = resolveF(dqdFiles.dongqiudi_overview);
  if (dqdDetailPath && fs.existsSync(dqdDetailPath) && dqdOverviewPath && fs.existsSync(dqdOverviewPath)) {
    dongqiudi = { detail: readJson(dqdDetailPath, 'dongqiudi_detail'), overview: readJson(dqdOverviewPath, 'dongqiudi_overview') };
    console.log('  DQD: 使用本地 detail/overview 文件');
  } else if (cfg.dqd_match_id || cfg.dqd_auto) {
    const fetchDQD = require('./fetch-dongqiudi.cjs');
    let dqdId = cfg.dqd_match_id;
    if (!dqdId) {
      dqdId = await fetchDQD.findMatchId({ date: cfg.date, homeCn: cfg.home_team, awayCn: cfg.away_team, awayAliases: cfg.dqd_away_aliases || [], homeAliases: cfg.dqd_home_aliases || [], cid: Number(cfg.dqd_cid || 43) });
      console.log(`  DQD: 自动定位 matchId=${dqdId}`);
    }
    const r = await fetchDQD.fetchAll(String(dqdId), work);
    dongqiudi = { detail: JSON.parse(fs.readFileSync(r.dPath, 'utf8')), overview: JSON.parse(fs.readFileSync(r.oPath, 'utf8')) };
    console.log(`  DQD: 裁判=${r.summary.referee} | 天气=${r.summary.weather} ${r.summary.temperature} | 场地=${r.summary.field} | 统计${r.summary.statItems}项 | ${r.summary.teamA} vs ${r.summary.teamB}`);
  }

  // ---- 4. 生成报告（主报告 + MO） ----
  const { main, mo, warnings } = buildReport(cfg, P, { sofascore, lineups, dongqiudi });
  const mainPath = path.join(cfg.out_dir, `${cfg.out_prefix}.json`);
  fs.writeFileSync(mainPath, JSON.stringify(main, null, 2));
  const moPath = path.join(cfg.out_dir, `${cfg.out_prefix}-MO.json`);
  fs.writeFileSync(moPath, JSON.stringify(mo, null, 2));
  console.log(`  生成: ${mainPath}\n        ${moPath}`);

  // ---- 5. 自动校验（传 DQD 裁判作为合法来源） ----
  validate.main(mainPath, parsedPath, { dqdReferee: dongqiudi && dongqiudi.detail && dongqiudi.detail.matchFormation ? dongqiudi.detail.matchFormation.referee : null });

  // ---- 6. 待确认扫描 + 汇总 ----
  const flat = JSON.stringify(main) + JSON.stringify(mo);
  const pend = [...new Set(flat.match(/待确认[^\"]*/g) || [])];
  if (pend.length) console.log(`  [待人工确认] ${pend.length} 项: ${pend.join('; ')}`);
  if (warnings.length) { console.log('  [提示]'); warnings.forEach(w => console.log('    - ' + w)); }
  console.log(`完成。产出 2 份报告 + 1 份解析中间件(${parsedPath})`);
  return { mainPath, moPath, parsedPath, warnings, pending: pend };
}

(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (!cmd) { usage(); process.exit(0); }
    if (cmd === 'fetch') {
      const get = k => { const i = rest.indexOf('--' + k); return i >= 0 ? rest[i + 1] : null; };
      const id = get('id'), out = get('out') || '.', kind = get('kind');
      if (!id) { usage(); process.exit(1); }
      if (kind) {
        const r = await fetchFs.fetchFeed(id, kind, out);
        console.log(`${kind}: ${r.file} (${r.size} bytes${r.empty ? ', 空' : ''})`);
      } else {
        const all = await fetchFs.fetchAll(id, out);
        for (const [k, r] of Object.entries(all)) console.log(`${k}: ${r.error ? '失败 ' + r.error : r.file + ' (' + r.size + ' bytes' + (r.empty ? ', 空' : '') + ')'}`);
      }
    } else if (cmd === 'validate') {
      const get = k => { const i = rest.indexOf('--' + k); return i >= 0 ? rest[i + 1] : null; };
      const report = get('report'), feed = get('feed');
      if (!report || !feed) { usage(); process.exit(1); }
      process.exitCode = validate.main(report, feed) ? 1 : 0;
    } else {
      // 默认: 全流程, 参数即 config 路径
      await runFull(cmd);
    }
  } catch (e) { console.error('错误: ' + e.message); process.exit(1); }
})();
