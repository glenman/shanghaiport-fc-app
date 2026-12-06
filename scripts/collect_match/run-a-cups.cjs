#!/usr/bin/env node
// run-a-cups.cjs — 上海海港一队足协杯/亚冠精英/超级杯批量生成（日常正式更新写 public/data/team-a）
// 输出: {out_dir}/{date}-{足协杯|亚冠|超级杯}-{round}.json + -MO.json（默认 out_dir=public/data/team-a）
//
// 数据口径与 run-a-csl.cjs 相同; 差异点:
//   足协杯/亚冠的懂球帝 cid: 足协杯=251, 亚冠精英=226
//   杯赛淘汰赛: 懂球帝 ets/ps 字段驱动 加时/点球（比分后缀 " (点球 4-3)"、matchDetails.extraTimeScore/penaltyScore、打满=120分钟）
//   对手教练: 足协杯=联网核实(赛更达取 schedule_b 周亚君); 亚冠=沿用旧报告核实值(对手侧精度优先级低)
//
// CLI: node run-a-cups.cjs [--type 足协杯|亚冠|超级杯] [--round N] [--fs-id ID] [--opp-coach 名称] [--out 输出目录]
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const fetchFs = require('./fetch-flashscore.cjs');

const ROOT = path.join(__dirname, '..', '..');
const SCHEDULE = path.join(ROOT, 'public', 'data', 'schedule.json');
const OUT_DIR = path.join(ROOT, 'public', 'data', 'team-a');
const CACHE = path.join(__dirname, 'cache', 'a-2026-csl');
const LINEUP_DIR = path.join(CACHE, 'a-lineups');

const COMP_BY_TYPE = { '足协杯': 'Chinese FA Cup', '亚冠': 'AFC Champions League Elite', '超级杯': 'Chinese Super Cup' };
// 超级杯无懂球帝赛程索引(cid), 比赛id 54330888 取自懂球帝球队页(50007190)内嵌数据的"中国足协超级杯"比赛对象

// fsId=Flashscore 比赛ID(浏览器代理定位), dqdId=懂球帝比赛ID(硬编码或留空由赛程索引按日期+比分自动定位),
// roundStr=轮次原文(默认 "第{round}轮"; 决赛类场次显式给), oppCoach=人工/联网核实值
const MATCHES = [
  { type: '超级杯', round: 0, roundStr: '决赛', fsId: '0UwSV7kt', dqdId: '54330888', oppCoach: '尼克·蒙哥马利' },
  { type: '足协杯', round: 4, fsId: 'KSCKbTup', dqdId: '54457957', oppCoach: '周亚君' },
  { type: '足协杯', round: 5, fsId: 'zyicjwuS', dqdId: '54488707', oppCoach: '罗比·尼尔森' },
  { type: '足协杯', round: 6, fsId: 'GIWcezxA', dqdId: '54524979', oppCoach: '唐田' },
  { type: '足协杯', round: 7, fsId: '6N5zi1CL', dqdId: '54589695', oppCoach: '尼克·蒙哥马利' },
  { type: '亚冠', round: 1, fsId: 'x4kjazpe', dqdId: '54565784', oppCoach: '沃拉武' },
  { type: '亚冠', round: 2, fsId: 'Q134DQ45', dqdId: '54565764', oppCoach: '黄善洪' },
  { type: '亚冠', round: 3, fsId: 'vqtHv334', dqdId: '54565785', oppCoach: '亚历山大·波尔金' },
  { type: '亚冠', round: 4, fsId: 'O8TditmA', dqdId: '54565767', oppCoach: '马克·米利甘' },
  { type: '亚冠', round: 5, fsId: 'zXS4f6aJ', dqdId: '54565760', oppCoach: '卡内达' },
  { type: '亚冠', round: 6, fsId: '6ZeSfzBa', dqdId: '54565774', oppCoach: '金成宰' },
];

const loadJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

async function ensureFeed(fsId, kind) {
  const f = path.join(CACHE, `fs_${fsId}_${kind}.txt`);
  if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').trim() !== '') return f;
  const r = await fetchFs.fetchFeed(fsId, kind, CACHE);
  return r.empty ? null : r.file;
}

async function main() {
  const args = process.argv.slice(2);
  const get = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
  const outDir = get('out') ? (path.isAbsolute(get('out')) ? get('out') : path.join(ROOT, get('out'))) : OUT_DIR;
  const typeFilter = get('type');
  const only = get('round') ? Number(get('round')) : null;
  const adhocFsId = get('fs-id');
  const adhocCoach = get('opp-coach');

  const schedule = loadJson(SCHEDULE);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.mkdirSync(LINEUP_DIR, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  console.log(`输出目录: ${outDir}`);

  // 选场: 优先 MATCHES; 未登记的场次（--type + --round）按临时条目处理，ID 可留空由日期+比分自动反查
  let rows = MATCHES.filter(m => (!typeFilter || m.type === typeFilter) && (!only || m.round === only));
  if (!rows.length && only && typeFilter) {
    rows = [{
      type: typeFilter, round: only,
      roundStr: get('round-str') || `第${only}轮`,
      fsId: adhocFsId || null, dqdId: null, oppCoach: adhocCoach || null,
    }];
  } else if (adhocFsId) {
    if (!typeFilter || !only) {
      console.error('✗ 用 --fs-id 指定临时比赛时必须同时给 --type 与 --round');
      process.exit(1);
    }
    const exist = rows[0];
    rows = [{
      type: typeFilter, round: only,
      roundStr: (exist && exist.roundStr) || get('round-str') || `第${only}轮`,
      fsId: adhocFsId, dqdId: exist ? exist.dqdId : null,
      oppCoach: adhocCoach || (exist && exist.oppCoach) || null,
    }];
  } else if (adhocCoach) {
    rows = rows.map(m => ({ ...m, oppCoach: adhocCoach }));
  }
  if (!rows.length) {
    console.error('✗ 未选中任何场次：请用 --type 与 --round（或 --round）指定，并确认该场已在赛程表中。');
    process.exit(1);
  }
  const results = [];
  for (const m of rows) {
    const roundStr = m.roundStr || `第${m.round}轮`;
    const s = schedule.find(x => x.type === m.type && x.round === roundStr);
    if (!s) { console.log(`✗ ${m.type}${roundStr} schedule.json 无该场，请先补赛程条目`); results.push({ type: m.type, round: roundStr, error: 'schedule.json 无该场' }); continue; }
    const prefix = `${s.date}-${s.type}-${s.round}`;
    try {
      // Flashscore 比赛ID: 未提供则按日期+海港比分自动反查（新比赛免手工填ID）
      let fsId = m.fsId;
      const portSide = s.homeTeam === '上海海港' ? 'home' : 'away';
      if (!fsId) {
        const hit = await fetchFs.findMatchId({ date: s.date, result: s.result, time: s.time, portSide, outDir: CACHE });
        if (!hit) throw new Error('Flashscore 未按日期+比分定位到该场，请用 --fs-id 显式指定比赛ID');
        fsId = hit.id;
        console.log(`  Flashscore 自动定位: ${fsId} (${hit.home} vs ${hit.away})`);
      }
      const sui = await ensureFeed(fsId, 'sui');
      const st = await ensureFeed(fsId, 'st');
      const dc = await ensureFeed(fsId, 'dc');
      if (!sui) throw new Error('sui feed 不可得(fsId=' + fsId + ')');
      // 懂球帝: 硬编码 id 优先; 缺失时按日期+比分从赛程索引自动定位(超级杯等无索引的赛事必须硬编码)
      let dqdId = m.dqdId;
      if (!dqdId) {
        const DQD = require('./fetch-dongqiudi.cjs');
        const cidMap = { '足协杯': 251, '亚冠': 226, '中超': 43 };
        const drows = await DQD.fetchScheduleRows({ cid: cidMap[m.type] });
        // 海港每天最多一场, 日期即可唯一定位; 比分作二次校验
        const hit = drows.find(x => x.date === s.date && /上海海港/.test(x.home + x.away)) || drows.find(x => x.date === s.date && x.score === s.result);
        if (!hit) throw new Error('懂球帝未定位到该场(日期)');
        dqdId = hit.id;
        console.log(`  DQD 自动定位: ${dqdId}`);
      }
      const dqdD = path.join(CACHE, `dqd_detail_${dqdId}.json`);
      const dqdO = path.join(CACHE, `dqd_overview_${dqdId}.json`);
      if (!(fs.existsSync(dqdD) && fs.existsSync(dqdO))) {
        const DQD2 = require('./fetch-dongqiudi.cjs');
        const detail = await DQD2.fetchDetail(dqdId);
        const overview = await DQD2.fetchOverview(dqdId);
        fs.writeFileSync(dqdD, JSON.stringify(detail, null, 1));
        fs.writeFileSync(dqdO, JSON.stringify(overview, null, 1));
      }
      const luPath = path.join(LINEUP_DIR, `${prefix}.json`);
      const hasLu = fs.existsSync(luPath);
      if (!hasLu) console.log('  [提醒] 无 Flashscore Lineups 缓存，阵型/队长改用懂球帝兜底（不猜）');
      if (!m.oppCoach) console.log('  [提醒] 未提供对手主教练，报告将记为未知，请联网核实');
      const cfg = {
        _说明: `${prefix} ${s.homeTeam} vs ${s.awayTeam}（run-a-cups.cjs 自动生成）`,
        season: '2026', report_id: m.round || s.id, date: s.date, time: s.time,
        round: s.round, matchweek: m.round || 0, competition: COMP_BY_TYPE[m.type],
        home_team: s.homeTeam, away_team: s.awayTeam,
        port_side: s.homeTeam === '上海海港' ? 'home' : 'away',
        city: s.city, fs_match_id: fsId,
        opponent_coach: m.oppCoach || '未知', opponent_default_nationality: '中国',
        files: {
          sui, st, dc,
          dongqiudi_detail: dqdD,
          dongqiudi_overview: dqdO,
          ...(hasLu ? { lineups: luPath } : {}),
        },
        work_dir: CACHE, out_dir: outDir, out_prefix: prefix,
      };
      const cfgPath = path.join(CACHE, `${prefix}.config.json`);
      fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
      const r = spawnSync(process.execPath, [path.join(__dirname, 'collect-match.cjs'), cfgPath], { encoding: 'utf8', timeout: 120000 });
      const out = (r.stdout || '') + (r.stderr || '');
      const ok = r.status === 0 && !/\[FAIL\]/.test(out);
      const pend = (out.match(/待人工确认/g) || []).length;
      results.push({ type: m.type, round: roundStr, date: s.date, prefix, ok, pend, lineup: hasLu ? 'fs' : 'dqd兜底' });
      console.log(`${ok ? '✓' : '✗'} ${m.type}${roundStr} ${s.date} ${s.result} ${hasLu ? '(Lineups页)' : '(DQD兜底)'} 待确认${pend}`);
      if (!ok) console.log(out.trim().split('\n').slice(-12).join('\n'));
    } catch (e) {
      results.push({ type: m.type, round: roundStr, date: s.date, error: e.message });
      console.log(`✗ ${m.type}${roundStr} ${s.date} ${e.message}`);
    }
  }
  const passed = results.filter(r => r.ok).length;
  console.log(`\n==== 汇总: ${passed}/${results.length} 场通过 ====`);
  console.log(`报告目录: ${outDir}`);
  fs.writeFileSync(path.join(CACHE, '_run-cups-summary.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.ok);
  if (passed !== results.length) {
    console.error(`✗ ${failed.length} 场失败：${failed.map(r => r.type + r.round).join(', ')}；请先修复再进入赛果与汇总更新`);
    process.exitCode = 1;
  }
}

main().catch(e => { console.error(e); process.exit(1); });
