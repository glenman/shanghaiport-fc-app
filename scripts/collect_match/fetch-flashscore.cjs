#!/usr/bin/env node
// fetch-flashscore.cjs — 抓取 Flashscore 私有 feed（df_st / df_sui / dc / df_dos）
// feed 可直接请求（无 Cloudflare 拦截），需带 x-fsign 头 + 比赛 Referer + 浏览器 UA
// CLI: node fetch-flashscore.cjs --id <fsMatchId> [--out <dir>] [--kind st|sui|dc|dos]
'use strict';
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FEED_NAMES = {
  st: matchId => `df_st_1_${matchId}`,   // 统计
  sui: matchId => `df_sui_1_${matchId}`, // 事件+裁判场馆+上座（核心）
  dc: matchId => `dc_1_${matchId}`,      // 比分段
  dos: matchId => `df_dos_1_${matchId}`, // 官方阵容(多数场次为空, 空则用 Lineups 页抓取)
};

// 海港在 Flashscore 的队名写法（含国别后缀，用子串匹配）
const PORT_RE = /Shanghai\s+(Port|SIPG)/i;


async function fetchFeed(matchId, kind, outDir) {
  const name = FEED_NAMES[kind](matchId);
  const res = await fetch(`https://www.flashscore.com/x/feed/${name}`, {
    headers: {
      'x-fsign': 'SW9D1eZo',
      'Referer': `https://www.flashscore.com/match/${matchId}/`,
      'User-Agent': UA,
      'Accept': '*/*',
    },
  });
  if (!res.ok) throw new Error(`${name} HTTP ${res.status}`);
  const text = await res.text();
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `fs_${matchId}_${kind}.txt`);
  fs.writeFileSync(file, text);
  return { kind, file, size: text.length, empty: !text || text === '0' };
}

async function fetchAll(matchId, outDir) {
  const out = {};
  for (const kind of ['sui', 'st', 'dc', 'dos']) {
    try { out[kind] = await fetchFeed(matchId, kind, outDir); }
    catch (e) { out[kind] = { kind, error: e.message }; }
  }
  return out;
}

// ---- 按日赛程 feed: 用于新比赛自动反查 Flashscore 比赛 ID ----
// feed 形如 f_1_{日期偏移}_3_en_1（0=今天, -1=昨天）；实测仅近若干天可取，超出返回空
function parseFixtures(text) {
  const rows = [];
  for (const chunk of String(text || '').split('~')) {
    if (!chunk.startsWith('AA÷')) continue;
    const val = k => { const m = chunk.match(new RegExp('(?:^|¬)' + k + '÷([^¬]*)')); return m ? m[1] : ''; };
    rows.push({
      id: val('AA'), ts: Number(val('AD')) || 0,
      home: val('AE'), away: val('AF'),
      homeScore: val('AG') === '' ? null : Number(val('AG')),
      awayScore: val('AH') === '' ? null : Number(val('AH')),
    });
  }
  return rows;
}

async function fetchFixtures(offset, outDir, cacheKey) {
  const f = path.join(outDir, `fs_fixtures_${cacheKey}.txt`);
  if (fs.existsSync(f)) {
    const cached = fs.readFileSync(f, 'utf8');
    if (cached.trim()) return cached;
  }
  const res = await fetch(`https://www.flashscore.com/x/feed/f_1_${offset}_3_en_1`, {
    headers: { 'x-fsign': 'SW9D1eZo', 'User-Agent': UA, 'Accept': '*/*' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return '';
  const text = await res.text();
  fs.mkdirSync(outDir, { recursive: true });
  if (text && text !== '1' && text !== '0') fs.writeFileSync(f, text);
  return text;
}

// 按「日期 + 海港比分」反查比赛 ID：只认海港队名，无需对手中英文字典
async function findMatchId({ date, result, time, portSide, outDir }) {
  const m = String(result || '').match(/(\d+)\s*-\s*(\d+)/);
  if (!date || !m) return null;
  const homeGoals = Number(m[1]), awayGoals = Number(m[2]);
  const expectedPort = portSide === 'home' ? homeGoals : awayGoals;
  const expectedOpp = portSide === 'home' ? awayGoals : homeGoals;

  const [y, mo, d] = date.split('-').map(Number);
  const target = new Date(y, mo - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const base = Math.round((target - today) / 86400000);

  const hits = [];
  const portRows = [];
  for (const off of [base, base - 1, base + 1]) {
    if (off > 0) continue;
    const rows = parseFixtures(await fetchFixtures(off, outDir, `${date}_${off}`));
    for (const r of rows) {
      if (!PORT_RE.test(r.home) && !PORT_RE.test(r.away)) continue;
      const homeIsPort = PORT_RE.test(r.home);
      const t = new Date(r.ts * 1000 + 8 * 3600 * 1000);
      const kickoff = `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
      const item = { ...r, homeIsPort, offset: off, kickoff, localDate: `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}` };
      portRows.push(item);
      if (r.homeScore === null || r.awayScore === null) continue;
      const rowPort = homeIsPort ? r.homeScore : r.awayScore;
      const rowOpp = homeIsPort ? r.awayScore : r.homeScore;
      if (rowPort !== expectedPort || rowOpp !== expectedOpp) continue;
      hits.push(item);
    }
  }
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    const byTime = hits.filter(h => !time || h.kickoff === String(time));
    return byTime.length === 1 ? byTime[0] : null;
  }
  // 比分对不上（加时/点球等口径差异）时，用「当天 + 开球时间」唯一命中兜底
  if (!time) return null;
  const sameDay = portRows.filter(h => h.localDate === date && h.kickoff === String(time));
  return sameDay.length === 1 ? sameDay[0] : null;
}

module.exports = { fetchFeed, fetchAll, fetchFixtures, parseFixtures, findMatchId };


if (require.main === module) {
  const args = process.argv.slice(2);
  const get = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
  const id = get('id'), out = get('out') || '.', kind = get('kind');
  if (!id) { console.error('用法: node fetch-flashscore.cjs --id <fsMatchId> [--out <dir>] [--kind st|sui|dc|dos]'); process.exit(1); }
  (async () => {
    if (kind) {
      const r = await fetchFeed(id, kind, out);
      console.log(`${kind}: ${r.file} (${r.size} bytes${r.empty ? ', 空feed' : ''})`);
    } else {
      const all = await fetchAll(id, out);
      for (const [k, r] of Object.entries(all)) console.log(`${k}: ${r.error ? '失败 ' + r.error : r.file + ' (' + r.size + ' bytes' + (r.empty ? ', 空feed' : '') + ')'}`);
    }
  })().catch(e => { console.error(e.message); process.exit(1); });
}
