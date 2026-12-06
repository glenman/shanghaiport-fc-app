#!/usr/bin/env node
// repair-map.cjs — 修复被撞号污染的 player-name-map.json
//   原则: 只信任"海港侧阵容"(>=10个号码在海港映射表 且 含 颜骏凌#1)中出现的 en;
//         display_names 重建为该号码在海港侧的全部 en; id/slug 取自可信 en 的事件链接;
//         无可信 en 的球员清空 id/slug/display(退回号码锚定, 同原始状态)。
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const MAP_PATH = path.join(ROOT, 'scripts', 'player-name-map.json');
const CACHE = path.join(__dirname, 'cache', 'a-2026-csl');
const LINEUP_DIR = path.join(CACHE, 'a-lineups');

const map = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
const port = map.seasons['2026'].port_players;
const portByNum = new Map(port.map(p => [p.number, p]));

// 1) 海港侧 en -> { number, order }(首次出现顺序, 优先常用)
const trusted = {};   // en -> number
let seq = 0;
const order = {};
for (const f of fs.readdirSync(LINEUP_DIR).filter(x => x.endsWith('.json')).sort()) {
  const LU = JSON.parse(fs.readFileSync(path.join(LINEUP_DIR, f), 'utf8'));
  for (const side of ['home', 'away']) {
    const L = LU[side];
    if (!L) continue;
    const all = [...(L.starters || []), ...(L.bench || [])];
    const matchCount = all.filter(p => portByNum.has(p.number)).length;
    const hasYan = all.some(p => p.en === 'Yan Junling' && p.number === 1);
    if (!(matchCount >= 10 && hasYan)) continue;   // 非海港侧
    for (const p of all) {
      if (!p.en || p.number === undefined) continue;
      if (trusted[p.en] === undefined) { trusted[p.en] = p.number; order[p.en] = seq++; }
    }
  }
}

// 2) 事件 en -> id/slug
const evIds = {};
for (const f of fs.readdirSync(CACHE).filter(x => x.startsWith('parsed-') && x.endsWith('.json'))) {
  const P = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'));
  for (const ev of P.eventsRaw || []) {
    const collect = (name, id, slug) => {
      if (!name) return;
      if (id && !evIds[name]) evIds[name] = {};
      if (id && !evIds[name].id) evIds[name].id = id;
      if (slug && !evIds[name]) evIds[name] = {};
      if (slug && !evIds[name].slug) evIds[name].slug = slug;
    };
    collect(ev.player, ev.playerId, ev.playerSlug);
    for (const s of ev.sub || []) collect(s.name, s.id, s.slug);
  }
}

// 3) 重建每个球员的 flashscore 标识
let repaired = 0, cleared = 0;
for (const p of port) {
  const ens = Object.keys(trusted).filter(e => trusted[e] === p.number).sort((a, b) => order[a] - order[b]);
  p.flashscore = p.flashscore || {};
  const f = p.flashscore;
  const before = JSON.stringify(f);
  if (ens.length) {
    f.display_names = ens;
    // id/slug: 取第一个有事件链接的可信 en
    for (const en of ens) {
      if (evIds[en] && evIds[en].id) { f.id = evIds[en].id; f.slug = evIds[en].slug || f.slug; break; }
    }
    if (!evIds[ens[0]] || !evIds[ens[0]].id) { /* 该 en 无事件: 保留原 id(可能来自更早人工采集) */ }
  } else {
    // 海港侧从未出现(未出场球员): 清掉污染的 id/slug/display, 保留 evidence
    delete f.id; delete f.slug; delete f.display_names;
  }
  if (JSON.stringify(f) !== before) { if (ens.length) repaired++; else cleared++; }
}
fs.writeFileSync(MAP_PATH, JSON.stringify(map, null, 2));
console.log(`重建 ${repaired} 名球员标识, 清空 ${cleared} 名未出场球员的污染标识`);

// 4) 自检: 每个 display 都应在海港侧出现过
let bad = 0;
for (const p of port) {
  for (const d of (p.flashscore || {}).display_names || []) {
    if (trusted[d] !== p.number) { bad++; console.log(`✗ #${p.number} ${p.cn} display "${d}" 非海港侧`); }
  }
}
console.log(`自检污染残留: ${bad} 处`);
// 5) 摘要
for (const p of port.slice(0, 45)) {
  const f = p.flashscore || {};
  if (f.display_names && f.display_names.length) console.log(`#${p.number} ${p.cn}: ${f.display_names.join('|')} id=${f.id || '-'}`);
}
