#!/usr/bin/env node
// fetch-dongqiudi.cjs — 懂球帝数据采集（中文名阵容/裁判/天气/统计, 全 curl 无需浏览器）
//
// 端点（实测 2026-12-04, 无鉴权）:
//   赛程页(SSR): https://www.dongqiudi.com/data?cid=1535&tab=schedule      中乙整季中文赛程+比赛ID
//   详情 API:    https://www.dongqiudi.com/api/data/detail/match/{id}?platform=iphone&version=862
//                -> matchFormation: 双方 lineups/sub(中文名+号码+位置) + referee/weather/temperature/field
//   统计 API:    https://www.dongqiudi.com/api/data/overview/match/{id}
//                -> statistics.list[]: {type:'控球率', team_A:{value}, team_B:{value}} x28; events: 中文事件流
//   cid: 中超=43, 中甲=129, 中乙=1535
//
// CLI:
//   node fetch-dongqiudi.cjs find --date 2026-11-08 --home 深圳二零二八 --away 上海海港富盛经开 [--cid 1535]
//   node fetch-dongqiudi.cjs fetch --id 54591946 [--out <dir>]   # 下载 detail+overview 两个 JSON
'use strict';
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'www.dongqiudi.com';
// cid: 中超=43, 中甲=129, 中乙=1535, 足协杯=251, 亚冠精英=226
//   （超级杯无赛程索引页: 比赛id 从懂球帝球队页内嵌数据提取, 见 run-a-cups.cjs 头部注释）
const CID = { '中超': 43, '中甲': 129, '中乙': 1535, '足协杯': 251, '亚冠精英': 226 };

async function fetchText(url, referer) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9', ...(referer ? { Referer: referer } : {}) } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}
async function fetchJson(url, referer) {
  const t = await fetchText(url, referer);
  return JSON.parse(t);
}

// ---- 比赛定位: 赛程页 SSR HTML 圈定候选, 再用 detail API 验证队名（确定性） ----
// 注意: DQD 与本站报告的队名可能不同(如 DQD"上海海港B队" vs 报告"上海海港富盛经开"), 调用方传别名数组
async function findMatchId({ date, homeCn, awayCn, homeAliases = [], awayAliases = [], cid = 1535 }) {
  const names = arr => [...new Set(arr.flatMap(n => [n, String(n).replace(/队$/, '')]))].filter(Boolean);
  const homeSet = names([homeCn, ...homeAliases]);
  const awaySet = names([awayCn, ...awayAliases]);
  const html = await fetchText(`https://${BASE}/data?cid=${cid}&tab=schedule`);
  // 1) 候选: 同一次链接出现处 ±700 内两队名同现(任一别名) 且 ±2500 内含比赛日期
  const cands = new Set();
  for (const m of html.matchAll(/\/match\/(\d+)/g)) {
    const ctx = html.slice(Math.max(0, m.index - 700), m.index + 700);
    if (!(homeSet.some(n => ctx.includes(n)) && awaySet.some(n => ctx.includes(n)))) continue;
    if (date && !html.slice(Math.max(0, m.index - 2500), m.index + 2500).includes(date)) continue;
    cands.add(m[1]);
  }
  const pool = [...cands];
  if (pool.length === 0) throw new Error(`DQD 未找到比赛: ${date} ${homeCn} vs ${awayCn}（赛程页无队名候选, 请检查队名/别名）`);
  if (pool.length > 12) throw new Error(`DQD 候选过多(${pool.length}): ${pool.join(',')}（请用 config 的 dqd_match_id 显式指定）`);
  // 2) 验证: detail API 队名+日期（确定性）
  const hit = (teamName, set) => set.some(n => String(teamName || '').includes(n) || n.includes(String(teamName || '')));
  const verified = [];
  for (const id of pool) {
    try {
      const d = await fetchDetail(id);
      const mf = d.matchFormation || {}, ms = d.matchSample || {};
      const a = (mf.team_A || {}).team_name, b = (mf.team_B || {}).team_name;
      const ok = (hit(a, homeSet) && hit(b, awaySet)) || (hit(a, awaySet) && hit(b, homeSet));
      if (!ok) continue;
      if (date && ms.date_utc) {
        // date_utc/time_utc 为 UTC, 转 UTC+8 本地日期
        const t = String(ms.time_utc || '00:00:00');
        const local = new Date(new Date(`${ms.date_utc}T${t}Z`).getTime() + 8 * 3600 * 1000);
        const ds = local.toISOString().slice(0, 10);
        if (ds !== date) { console.warn(`[DQD] 候选 ${id}(${a} vs ${b}) 日期 ${ds} ≠ ${date}, 跳过`); continue; }
      }
      verified.push({ id, teamA: a, teamB: b });
    } catch (e) { console.warn(`[DQD] 候选 ${id} 验证失败: ${e.message}`); }
  }
  if (verified.length === 1) { console.log(`[DQD] 定位成功: ${verified[0].id} ${verified[0].teamA} vs ${verified[0].teamB}`); return verified[0].id; }
  if (verified.length === 0) throw new Error(`DQD 候选均未通过队名/日期验证: ${[...cands].join(',')}`);
  throw new Error(`DQD 验证后仍多个命中: ${verified.map(v => v.id).join(',')}（请用 dqd_match_id 显式指定）`);
}

// ---- 赛程索引: 一次抓赛程页(SSR), 解析出全部场次 [ {id, date, time, home, away, score} ] ----
// 相比 findMatchId 的逐个候选验证, 索引法只需 1 次请求且能拿到赛程页上的真实队名/比分
async function fetchScheduleRows({ cid = 1535 } = {}) {
  const html = await fetchText(`https://${BASE}/data?cid=${cid}&tab=schedule`);
  const re = /<a href="\/match\/(\d+)"[^>]*class="dp-schedule-row"[^>]*>([\s\S]*?)<\/a>/g;
  const rows = [];
  let m;
  while ((m = re.exec(html))) {
    const inner = m[2];
    const time = (inner.match(/dp-schedule-row__time[^>]*>([^<]*)</) || [])[1] || '';
    const home = (inner.match(/__team--home[^>]*>([^<]*)</) || [])[1] || '';
    const away = (inner.match(/__team--away[^>]*>([^<]*)</) || [])[1] || '';
    const score = (inner.match(/dp-schedule-row__score[^>]*>([^<]*)</) || [])[1] || '';
    rows.push({ id: m[1], date: time.slice(0, 10), time: time.slice(11), home, away, score: score.replace(/\s/g, '') });
  }
  return rows;
}

// ---- 详情/统计 ----
async function fetchDetail(matchId) {
  return fetchJson(`https://${BASE}/api/data/detail/match/${matchId}?platform=iphone&version=862`, `https://${BASE}/match/${matchId}`);
}
async function fetchOverview(matchId) {
  return fetchJson(`https://${BASE}/api/data/overview/match/${matchId}`, `https://${BASE}/match/${matchId}`);
}
async function fetchAll(matchId, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const detail = await fetchDetail(matchId);
  const overview = await fetchOverview(matchId);
  const dPath = path.join(outDir, `dqd_detail_${matchId}.json`);
  const oPath = path.join(outDir, `dqd_overview_${matchId}.json`);
  fs.writeFileSync(dPath, JSON.stringify(detail, null, 1));
  fs.writeFileSync(oPath, JSON.stringify(overview, null, 1));
  const mf = (detail.matchFormation || {});
  const cnt = s => ((mf[s] || {}).lineups || []).length + ((mf[s] || {}).sub || []).length;
  return {
    dPath, oPath,
    summary: {
      matchId,
      referee: mf.referee, weather: mf.weather, temperature: mf.temperature, field: mf.field,
      teamA: mf.team_A && mf.team_A.team_name, teamAPlayers: cnt('team_A'),
      teamB: mf.team_B && mf.team_B.team_name, teamBPlayers: cnt('team_B'),
      statItems: ((overview.statistics || {}).list || []).length,
    },
  };
}

module.exports = { findMatchId, fetchDetail, fetchOverview, fetchAll, fetchScheduleRows, CID };

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
  (async () => {
    const cmd = args[0];
    if (cmd === 'find') {
      const date = get('date'), homeCn = get('home'), awayCn = get('away');
      if (!date || !homeCn || !awayCn) { console.error('用法: find --date 2026-11-08 --home 深圳二零二八 --away 上海海港富盛经开,上海海港B队 [--cid 1535]（多别名逗号分隔）'); process.exit(1); }
      const id = await findMatchId({
        date, homeCn, awayCn,
        homeAliases: (get('home') || '').split(',').slice(1),
        awayAliases: (get('away') || '').split(',').slice(1),
        cid: Number(get('cid') || 1535),
      });
      console.log(`DQD matchId = ${id}`);
      console.log(`https://${BASE}/match/${id}`);
    } else if (cmd === 'fetch') {
      const id = get('id'), out = get('out') || '.';
      if (!id) { console.error('用法: fetch --id 54591946 [--out <dir>]'); process.exit(1); }
      const r = await fetchAll(id, out);
      console.log(JSON.stringify(r, null, 2));
    } else {
      console.error('用法: node fetch-dongqiudi.cjs find|fetch ...');
      process.exit(1);
    }
  })().catch(e => { console.error('错误: ' + e.message); process.exit(1); });
}
