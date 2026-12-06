#!/usr/bin/env node
// compare-a-backup.cjs — 一队报告新旧版本一致性对比（重点: 队名/主教练/球员中文名）
//
// 用法: node compare-a-backup.cjs [旧目录 新目录]
//   默认: 旧 = public/data/team-a, 新 = public/data/team-a/_backup_20261203
// 输出: 每场一节的差异清单 + 汇总表（比分/事件数/人名差异/待确认数）
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OLD_DIR = process.argv[2] || path.join(ROOT, 'public', 'data', 'team-a');
const NEW_DIR = process.argv[3] || path.join(ROOT, 'public', 'data', 'team-a', '_backup_20261203');

const load = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const eq = (a, b) => String(a) === String(b);

function playerNameDiffs(oldLu, newLu, sideLabel) {
  const diffs = [];
  const oByNum = new Map((oldLu.players || []).map(p => [p.number, p]));
  const nByNum = new Map((newLu.players || []).map(p => [p.number, p]));
  for (const [num, o] of oByNum) {
    const n = nByNum.get(num);
    if (!n) diffs.push(`${sideLabel} 首发 #${num} ${o.name}: 新版缺失`);
    else if (!eq(o.name, n.name)) diffs.push(`${sideLabel} 首发 #${num}: 旧"${o.name}" vs 新"${n.name}"`);
  }
  for (const [num, n] of nByNum) if (!oByNum.has(num)) diffs.push(`${sideLabel} 首发 #${num} ${n.name}: 旧版无此号码`);
  const oSub = new Map((oldLu.substitutes || []).map(p => [p.number, p]));
  const nSub = new Map((newLu.substitutes || []).map(p => [p.number, p]));
  for (const [num, o] of oSub) {
    const n = nSub.get(num);
    if (!n) diffs.push(`${sideLabel} 替补 #${num} ${o.name}: 新版缺失`);
    else if (!eq(o.name, n.name)) diffs.push(`${sideLabel} 替补 #${num}: 旧"${o.name}" vs 新"${n.name}"`);
  }
  return diffs;
}

function compareFile(f) {
  const O = load(path.join(OLD_DIR, f));
  const N = load(path.join(NEW_DIR, f));
  const lines = [];
  const push = s => lines.push(s);
  // ---- match 层 ----
  for (const k of ['homeTeam', 'awayTeam', 'result', 'referee', 'weather', 'venue', 'attendance']) {
    if (!eq(O.match[k] ?? '', N.match[k] ?? '')) push(`  [match.${k}] 旧: ${JSON.stringify(O.match[k])} -> 新: ${JSON.stringify(N.match[k])}`);
  }
  if (!eq(O.matchDetails.halftimeScore, N.matchDetails.halftimeScore)) push(`  [半场] 旧: ${O.matchDetails.halftimeScore} -> 新: ${N.matchDetails.halftimeScore}`);
  // ---- timeline ----
  const kinds = ['goal', 'penalty_goal', 'yellow_card', 'red_card', 'substitution', 'disallowed_goal'];
  const cnt = (T, t) => (T || []).filter(e => e.type === t).length;
  for (const t of kinds) {
    const a = cnt(O.matchTimeline, t), b = cnt(N.matchTimeline, t);
    if (a !== b) push(`  [事件数] ${t}: 旧 ${a} -> 新 ${b}`);
  }
  const evName = (T, t) => (T || []).filter(e => e.type === t).map(e => (e.player || '') + (e.playerIn ? '/' + e.playerIn : '') + (e.player2 ? '/' + e.player2 : '')).join('|');
  for (const t of ['goal', 'penalty_goal', 'yellow_card', 'red_card']) {
    const a = evName(O.matchTimeline, t), b = evName(N.matchTimeline, t);
    if (a !== b) push(`  [人名:${t}] 旧: ${a || '-'} -> 新: ${b || '-'}`);
  }
  const aSub = evName(O.matchTimeline, 'substitution'), bSub = evName(N.matchTimeline, 'substitution');
  if (aSub !== bSub) push(`  [人名:换人] 旧: ${aSub} -> 新: ${bSub}`);
  // ---- lineups ----
  for (const side of ['home', 'away']) {
    const o = O.lineups[side], n = N.lineups[side];
    for (const k of ['name', 'formation', 'manager', 'captain']) {
      if (!eq(o[k] ?? '', n[k] ?? '')) push(`  [${side}.${k}] 旧: ${o[k]} -> 新: ${n[k]}`);
    }
    for (const d of playerNameDiffs(o, n, side === 'home' ? '主' : '客')) push('  [人名] ' + d);
  }
  // ---- statistics ----
  const oSt = new Map((O.statistics || []).map(s => [s.name, s]));
  for (const s of N.statistics || []) {
    const o = oSt.get(s.name);
    if (!o) { lines.push(`  [统计] ${s.name}: 新增 ${s.home}/${s.away}`); continue; }
    if (!eq(o.home, s.home) || !eq(o.away, s.away)) push(`  [统计:${s.name}] 旧: ${o.home}/${o.away} -> 新: ${s.home}/${s.away}`);
  }
  // ---- 待确认 ----
  const pend = (JSON.stringify(N).match(/待确认/g) || []).length;
  if (pend) push(`  [待确认] 新版含 ${pend} 处`);
  return { file: f, diffCount: lines.length, lines, pend };
}

function main() {
  const files = fs.readdirSync(NEW_DIR).filter(f => f.endsWith('.json') && !f.endsWith('-MO.json') && !f.startsWith('_')).sort();
  if (!files.length) { console.log('新目录无主报告: ' + NEW_DIR); process.exit(1); }
  let totalDiffs = 0, totalPend = 0;
  const rows = [];
  for (const f of files) {
    let r;
    try { r = compareFile(f); } catch (e) { console.log(`✗ ${f}: ${e.message}`); continue; }
    totalDiffs += r.diffCount; totalPend += r.pend;
    rows.push(r);
    console.log(`\n=== ${f} — ${r.diffCount} 处差异${r.pend ? `, 待确认 ${r.pend} 处` : ''}`);
    r.lines.forEach(l => console.log(l));
  }
  console.log(`\n===== 汇总: ${files.length} 场, 共 ${totalDiffs} 处差异, ${totalPend} 处待确认 =====`);
}
main();
