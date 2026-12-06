// audit-backfill.cjs — 审计回填: 只有"海港侧阵容"里的 en 才可信; 检查每个海港球员的标识是否来自海港侧
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const MAP_PATH = path.join(ROOT, 'scripts', 'player-name-map.json');
const LINEUP_DIR = path.join(__dirname, 'cache', 'a-2026-csl', 'a-lineups');

const map = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
const port = map.seasons['2026'].port_players;
const portByNum = new Map(port.map(p => [p.number, p]));

// 1) 逐场逐侧判定: 该侧 >= 6 名球员号码在海港映射表 且 含门将1号/或含'Yan Junling' => 海港侧
const portSideEns = new Set();   // 可信 en 集合
const suspect = [];
for (const f of fs.readdirSync(LINEUP_DIR).filter(x => x.endsWith('.json'))) {
  const LU = JSON.parse(fs.readFileSync(path.join(LINEUP_DIR, f), 'utf8'));
  for (const side of ['home', 'away']) {
    const L = LU[side];
    if (!L) continue;
    const all = [...(L.starters || []), ...(L.bench || [])];
    const matchCount = all.filter(p => portByNum.has(p.number)).length;
    const hasYan = all.some(p => p.en === 'Yan Junling' && p.number === 1);
    const isPort = matchCount >= 10 && hasYan;   // 海港侧: 大半号码在映射表 + 颜骏凌1号
    if (isPort) for (const p of all) if (p.en) portSideEns.add(p.en);
  }
}

// 2) 每个海港球员: display_names 里的 en 是否全部来自海港侧; id/slug 与 en 事件一致性抽查
let bad = 0;
for (const p of port) {
  const f = p.flashscore || {};
  const displays = f.display_names || [];
  const badDisplays = displays.filter(d => !portSideEns.has(d));
  if (badDisplays.length) {
    bad++;
    console.log(`✗ #${p.number} ${p.cn} 的 display ${JSON.stringify(badDisplays)} 不在海港侧阵容出现过（疑似对手撞号污染!）`);
  }
}
// 3) 海港侧出现过但映射表无此号码的 en（新球员?）
const knownEns = new Set(port.flatMap(p => (p.flashscore || {}).display_names || []));
const unknown = [...portSideEns].filter(e => !knownEns.has(e));
if (unknown.length) console.log('海港侧出现但映射表未覆盖的 en:', unknown.join(', '));
console.log(`\n审计结果: display 污染 ${bad} 处; 海港侧可信 en ${portSideEns.size} 个, 映射表已覆盖 ${knownEns.size} 个`);
