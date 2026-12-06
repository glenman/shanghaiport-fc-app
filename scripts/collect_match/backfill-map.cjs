#!/usr/bin/env node
// backfill-map.cjs — 用已缓存的 Lineups(号码↔英文名) 与事件(英文名↔id/slug) 回填 player-name-map.json
//   海港侧缺失的 flashscore 标识（id/slug/display_names），只补空缺不覆盖已有值。
//   背景: 2026-07-21 足协杯第5轮 让克劳德(无英文名)事件被桥接错配, 回填后 id/slug 直接命中映射表。
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const MAP_PATH = path.join(ROOT, 'scripts', 'player-name-map.json');
const CACHE = path.join(__dirname, 'cache', 'a-2026-csl');
const LINEUP_DIR = path.join(CACHE, 'a-lineups');
const PORT = '上海海港';

const map = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
const season = map.seasons['2026'];

// 1) Lineups: 海港侧 en -> number（两个 side 都扫, 海港可能在 home 或 away）
const enNum = {};
for (const f of fs.readdirSync(LINEUP_DIR).filter(x => x.endsWith('.json'))) {
  const LU = JSON.parse(fs.readFileSync(path.join(LINEUP_DIR, f), 'utf8'));
  for (const side of ['home', 'away']) {
    const L = LU[side];
    if (!L) continue;
    for (const p of [...(L.starters || []), ...(L.bench || [])]) {
      if (p.en && p.number !== undefined) enNum[p.en] = { number: p.number, src: f.slice(0, 16) };
    }
  }
}
// 海港侧过滤: 只有号码能在海港映射表找到的 en 才算海港球员
const portByNum = {};
for (const p of season.port_players) portByNum[p.number] = p;

// 2) 事件: en -> {id, slug}（来自 parsed-*.json 的球员链接）
const evIds = {};
for (const f of fs.readdirSync(CACHE).filter(x => x.startsWith('parsed-') && x.endsWith('.json'))) {
  const P = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'));
  for (const ev of P.eventsRaw || []) {
    const collect = (name, id, slug) => {
      if (!name || !id) return;
      if (!evIds[name]) evIds[name] = {};
      if (id) evIds[name].id = id;
      if (slug) evIds[name].slug = slug;
    };
    collect(ev.player, ev.playerId, ev.playerSlug);
    for (const s of ev.sub || []) collect(s.name, s.id, s.slug);
  }
}

// 3) 回填: 海港号码 -> en -> id/slug/display
let filled = 0;
for (const [en, info] of Object.entries(enNum)) {
  const player = portByNum[info.number];
  if (!player) continue;   // 非海港(对手侧)号码
  if (evIds[en] === undefined) continue;
  player.flashscore = player.flashscore || {};
  const f = player.flashscore;
  const before = JSON.stringify(f);
  if (!f.id && evIds[en].id) f.id = evIds[en].id;
  if (!f.slug && evIds[en].slug) f.slug = evIds[en].slug;
  if (!f.display_names || !f.display_names.length) f.display_names = [en];
  else if (!f.display_names.includes(en)) f.display_names.push(en);
  if (JSON.stringify(f) !== before) {
    filled++;
    console.log(`回填 #${player.number} ${player.cn}: ${JSON.stringify(f)} (证据: ${info.src} lineups + 事件链接)`);
  }
}

if (filled) {
  fs.writeFileSync(MAP_PATH, JSON.stringify(map, null, 2));
  console.log(`\n共回填 ${filled} 名球员, 已写回 ${MAP_PATH}`);
} else {
  console.log('\n无缺口需要回填');
}

// 4) 体检: 仍缺标识的海港球员
const still = season.port_players.filter(p => {
  const f = p.flashscore || {};
  return !f.id || !f.slug || !f.display_names || !f.display_names.length;
});
console.log(`仍缺完整标识的海港球员 ${still.length} 名:`);
for (const p of still) console.log(`  #${p.number} ${p.cn}: id=${(p.flashscore || {}).id || '-'} slug=${(p.flashscore || {}).slug || '-'} display=${JSON.stringify((p.flashscore || {}).display_names || [])}`);
