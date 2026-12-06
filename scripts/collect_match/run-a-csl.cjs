#!/usr/bin/env node
// run-a-csl.cjs — 上海海港一队中超批量生成（日常正式更新写 public/data/team-a，历史重生成用 --out 指定备份目录）
// 输出: {out_dir}/{date}-中超-{round}.json + -MO.json（默认 out_dir=public/data/team-a）
//
// 数据分工（口径与 build-report.cjs 一致）:
//   Flashscore feed(sui/st/dc)  事件/比分/上座/统计   —— 比赛ID 取自结果页（人工/浏览器代理定位, 硬编码于下表）
//   懂球帝 detail+overview      对手中文名(号码桥接)/裁判/天气/场地/统计补充 —— matchId 由赛程索引定位
//   Flashscore Lineups 页       阵型/教练/队长/首发替补英文名+号码 —— 结构化 JSON 放 cache/a-lineups/
//   联网搜索(WebSearch)         对手主教练中文名（按比赛日期核对换帅时间线）—— 硬编码于下表
//   player-name-map.json        仅海港一侧标准名（对手不进映射表）
//
// CLI: node run-a-csl.cjs [--from N] [--to N] [--round N] [--fs-id ID] [--opp-coach 名称] [--out 输出目录]
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const fetchFs = require('./fetch-flashscore.cjs');
const DQD = require('./fetch-dongqiudi.cjs');

const ROOT = path.join(__dirname, '..', '..');
const SCHEDULE = path.join(ROOT, 'public', 'data', 'schedule.json');
const OUT_DIR = path.join(ROOT, 'public', 'data', 'team-a');
const CACHE = path.join(__dirname, 'cache', 'a-2026-csl');
const LINEUP_DIR = path.join(CACHE, 'a-lineups');

// 场次基础数据: fsId=Flashscore 比赛ID(结果页 /match/{code}/, 浏览器代理定位), dqdId=懂球帝比赛ID(赛程索引定位),
// oppCoach=联网搜索核实(含换帅时间线核对, 如泰山r21=唐田代理、三镇r23=苏亚雷斯、新鹏城r25=罗比·尼尔森、辽宁铁人r15起=徐正源)
const MATCHES = [
  { round: 1, fsId: 'bHfuYX75', dqdId: '54389767', oppCoach: '丹尼尔·拉莫斯' },
  { round: 2, fsId: '04gfnOSF', dqdId: '54389785', oppCoach: '郑智' },
  { round: 3, fsId: '40rYvtLk', dqdId: '54389787', oppCoach: '李国旭' },
  { round: 4, fsId: '4KK9g0it', dqdId: '54389801', oppCoach: '乔迪' },
  { round: 5, fsId: 'fPJ42ezB', dqdId: '54389814', oppCoach: '莱昂尼德·斯卢茨基' },
  { round: 6, fsId: 'rodO7jCj', dqdId: '54389870', oppCoach: '宿茂臻' },
  { round: 7, fsId: '4d8pKK1D', dqdId: '54389850', oppCoach: '刘建业' },
  { round: 8, fsId: '6HhBf1wQ', dqdId: '54389882', oppCoach: '本杰明·莫拉' },
  { round: 9, fsId: 'CdA2EeUb', dqdId: '54389912', oppCoach: '米兰·里斯蒂奇' },
  { round: 10, fsId: '2NAECfG8', dqdId: '54389916', oppCoach: '陈涛' },
  { round: 11, fsId: 'lbeuGTM0', dqdId: '54390031', oppCoach: '尼克·蒙哥马利' },
  { round: 12, fsId: '6HzDUSyf', dqdId: '54390046', oppCoach: '罗斯·阿洛伊西' },
  { round: 13, fsId: 'nkoJpuSi', dqdId: '54390030', oppCoach: '约翰·阿洛伊西' },
  { round: 14, fsId: '4SW6edtA', dqdId: '54390011', oppCoach: '于根伟' },
  { round: 15, fsId: 'j3HXbVn2', dqdId: '54389822', oppCoach: '徐正源' },
  { round: 16, fsId: '0GJfBaxP', dqdId: '54389933', oppCoach: '丹尼尔·拉莫斯' },
  { round: 17, fsId: '80ucO6XA', dqdId: '54389975', oppCoach: '郑智' },
  { round: 18, fsId: 'EHYrid7E', dqdId: '54390001', oppCoach: '李国旭' },
  { round: 19, fsId: 'QwRUshU0', dqdId: '54389979', oppCoach: '乔迪' },
  { round: 20, fsId: 'Wf0ZAjbm', dqdId: '54389949', oppCoach: '莱昂尼德·斯卢茨基' },
  { round: 21, fsId: 'YsalPtJc', dqdId: '54390000', oppCoach: '唐田' },
  { round: 22, fsId: '0nrHnyHL', dqdId: '54389990', oppCoach: '刘建业' },
  { round: 23, fsId: 'C8z3wXw8', dqdId: '54389951', oppCoach: '里卡多·苏亚雷斯' },
  { round: 24, fsId: 'ptBnjVvB', dqdId: '54389945', oppCoach: '米兰·里斯蒂奇' },
  { round: 25, fsId: '0Q6B6jPi', dqdId: '54389927', oppCoach: '罗比·尼尔森' },
  { round: 26, fsId: 'AJIvcwhe', dqdId: '54389903', oppCoach: '尼克·蒙哥马利' },
  { round: 27, fsId: 'I3hqQyMs', dqdId: '54389884', oppCoach: '罗斯·阿洛伊西' },
  { round: 28, fsId: 'GElwi5Qc', dqdId: '54389878', oppCoach: '约翰·阿洛伊西' },
  { round: 29, fsId: 'tbJGmiy3', dqdId: '54389869', oppCoach: '于根伟' },
  { round: 30, fsId: 'zJcqBoZQ', dqdId: '54389810', oppCoach: '徐正源' },
];

const loadJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

async function ensureFeed(fsId, kind) {
  const f = path.join(CACHE, `fs_${fsId}_${kind}.txt`);
  if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').trim() !== '') return f;
  const r = await fetchFs.fetchFeed(fsId, kind, CACHE);
  return r.empty ? null : r.file;
}
async function ensureDqd(dqdId) {
  const d = path.join(CACHE, `dqd_detail_${dqdId}.json`);
  const o = path.join(CACHE, `dqd_overview_${dqdId}.json`);
  if (!(fs.existsSync(d) && fs.existsSync(o))) {
    const detail = await DQD.fetchDetail(dqdId);
    const overview = await DQD.fetchOverview(dqdId);
    fs.writeFileSync(d, JSON.stringify(detail, null, 1));
    fs.writeFileSync(o, JSON.stringify(overview, null, 1));
  }
  return { d, o };
}

async function main() {
  const args = process.argv.slice(2);
  const get = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
  const outDir = get('out') ? (path.isAbsolute(get('out')) ? get('out') : path.join(ROOT, get('out'))) : OUT_DIR;
  const from = Number(get('from') || 1);
  const to = Number(get('to') || 999);
  const only = get('round') ? Number(get('round')) : null;
  const adhocFsId = get('fs-id');
  const adhocCoach = get('opp-coach');

  const schedule = loadJson(SCHEDULE);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.mkdirSync(LINEUP_DIR, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  console.log(`输出目录: ${outDir}`);

  // 选场: 优先 MATCHES; --round 指定了未登记的轮次时按临时条目处理（新比赛免改代码）
  let rows = MATCHES.filter(m => only ? m.round === only : (m.round >= from && m.round <= to));
  if (only && !rows.length) {
    rows = [{ round: only, fsId: adhocFsId, dqdId: null, oppCoach: adhocCoach || null }];
  } else if (adhocFsId || adhocCoach) {
    rows = rows.map(m => ({ ...m, fsId: adhocFsId || m.fsId, oppCoach: adhocCoach || m.oppCoach }));
  }
  if (!rows.length) {
    console.error('✗ 未选中任何场次：请用 --round N 或 --from/--to 指定，并确认该轮次已在赛程表中。');
    process.exit(1);
  }
  const results = [];
  for (const m of rows) {
    const s = schedule.find(x => x.type === '中超' && x.round === `第${m.round}轮`);
    if (!s) { console.log(`✗ 第${m.round}轮 schedule.json 无该轮，请先补赛程条目`); results.push({ round: m.round, error: 'schedule.json 无该轮' }); continue; }
    const prefix = `${s.date}-${s.type}-${s.round}`;
    try {
      // 0. Flashscore 比赛ID: 未提供则按日期+海港比分自动反查（新比赛免手工填ID）
      let fsId = m.fsId;
      const portSide = s.homeTeam === '上海海港' ? 'home' : 'away';
      if (!fsId) {
        const hit = await fetchFs.findMatchId({ date: s.date, result: s.result, time: s.time, portSide, outDir: CACHE });
        if (!hit) throw new Error('Flashscore 未按日期+比分定位到该场，请用 --fs-id 显式指定比赛ID');
        fsId = hit.id;
        console.log(`  Flashscore 自动定位: ${fsId} (${hit.home} vs ${hit.away})`);
      }
      // 1. feeds + DQD（缓存优先）
      const sui = await ensureFeed(fsId, 'sui');
      const st = await ensureFeed(fsId, 'st');
      const dc = await ensureFeed(fsId, 'dc');
      if (!sui) throw new Error('sui feed 不可得');
      // 懂球帝 id: MATCHES 硬编码优先; 留空则按日期自动定位(海港每天最多一场, 日期即可唯一定位)
      let dqdId = m.dqdId;
      if (!dqdId) {
        const rows2 = await DQD.fetchScheduleRows({ cid: DQD.CID['中超'] });
        const port2 = rows2.filter(r => /上海海港/.test(r.home + r.away));
        const hit = port2.find(r => r.date === s.date) || port2.find(r => r.date === s.date && r.score === s.result);
        if (!hit) throw new Error('懂球帝未定位到该场(日期)');
        dqdId = hit.id;
        console.log(`  DQD 自动定位: ${dqdId}`);
      }
      const dqd = await ensureDqd(dqdId);
      // 2. lineups JSON（浏览器代理抓的 Flashscore Lineups 页; 缺失则懂球帝兜底）
      const luPath = path.join(LINEUP_DIR, `${prefix}.json`);
      const hasLu = fs.existsSync(luPath);
      if (!hasLu) console.log('  [提醒] 无 Flashscore Lineups 缓存，阵型/队长改用懂球帝兜底（不猜）');
      if (!m.oppCoach) console.log('  [提醒] 未提供对手主教练，报告将记为未知，请联网核实');
      // 3. config
      const cfg = {
        _说明: `${prefix} ${s.homeTeam} vs ${s.awayTeam}（run-a-csl.cjs 自动生成）`,
        season: '2026', report_id: m.round, date: s.date, time: s.time,
        round: s.round, matchweek: m.round, competition: 'Chinese Super League',
        home_team: s.homeTeam, away_team: s.awayTeam,
        port_side: s.homeTeam === '上海海港' ? 'home' : 'away',
        city: s.city, fs_match_id: fsId,
        opponent_coach: m.oppCoach || '未知', opponent_default_nationality: '中国',
        files: {
          sui, st, dc,
          dongqiudi_detail: dqd.d, dongqiudi_overview: dqd.o,
          ...(hasLu ? { lineups: luPath } : {}),
        },
        work_dir: CACHE, out_dir: outDir, out_prefix: prefix,
      };
      const cfgPath = path.join(CACHE, `${prefix}.config.json`);
      fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
      // 4. 跑既有 CLI 管线（含 V1-V7 校验）
      const r = spawnSync(process.execPath, [path.join(__dirname, 'collect-match.cjs'), cfgPath], { encoding: 'utf8', timeout: 120000 });
      const out = (r.stdout || '') + (r.stderr || '');
      const ok = r.status === 0 && !/\[FAIL\]/.test(out);
      const pend = (out.match(/待人工确认/g) || []).length;
      results.push({ round: m.round, date: s.date, prefix, ok, pend, lineup: hasLu ? 'fs' : 'dqd兜底', tail: out.trim().split('\n').slice(-3).join(' / ') });
      console.log(`${ok ? '✓' : '✗'} 第${m.round}轮 ${s.date} ${s.result} ${hasLu ? '(Lineups页)' : '(DQD兜底)'} 待确认${pend}`);
      if (!ok) console.log(out.trim().split('\n').slice(-12).join('\n'));
    } catch (e) {
      results.push({ round: m.round, date: s.date, error: e.message });
      console.log(`✗ 第${m.round}轮 ${s.date} ${e.message}`);
    }
  }
  const passed = results.filter(r => r.ok).length;
  console.log(`\n==== 汇总: ${passed}/${results.length} 场通过 ====`);
  console.log(`报告目录: ${outDir}`);
  fs.writeFileSync(path.join(CACHE, '_run-summary.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.ok);
  if (passed !== results.length) {
    console.error(`✗ ${failed.length} 场失败：${failed.map(r => r.round).join(', ')}；请先修复再进入赛果与汇总更新`);
    process.exitCode = 1;
  }
}

main().catch(e => { console.error(e); process.exit(1); });
