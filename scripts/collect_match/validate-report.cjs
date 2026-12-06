#!/usr/bin/env node
// validate-report.cjs — 报告自动校验器（不变式检查, 生成后必跑）
//
// 检查项（对应 11-08 六处硬伤, 全部可程序拦截）:
//  V1 timeline 进球数(含点球) = 最终比分, 且与 feed 进球数一致
//  V2 半场比分 = feed AC 分段值; 上半场 timeline 进球数与半场比分一致
//  V3 每队换人 ≤ 5 组; timeline 换人数 = feed 换人数
//  V4 球员 goals/assists/yellowCards 汇总 = timeline 事件汇总
//  V5 首发 minutes = 90 或被换下分钟
//  V6 全文扫描『待确认』项, 列出待人工处理名单
//  V7 不猜项: 裁判若非"未知"但裁判表无映射 => 报错（防猜测回归）
// CLI: node validate-report.cjs <报告json> <feed解析json>
'use strict';
const fs = require('fs');

function load(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
const errors = [], warnings = [];
const err = msg => errors.push(msg);
const warn = msg => warnings.push(msg);

function main(reportPath, feedPath, opts = {}) {
  errors.length = 0; warnings.length = 0;
  const R = load(reportPath);
  const F = load(feedPath);
  // 比分可能带后缀（杯赛点球 "1-1 (点球 4-3)"），解析时去掉括注
  const [fh, fa] = String(R.match.result || '').replace(/\(.*\)/g, '').split('-').map(x => Number(String(x).trim()));
  const [hh, ha] = (R.matchDetails.halftimeScore || '').split('-').map(Number);

  // ---- V1 进球数 = 最终比分 ----
  const goals = (R.matchTimeline || []).filter(e => e.type === 'goal' || e.type === 'penalty_goal');
  const gh = goals.filter(e => e.team === 'home').length;
  const ga = goals.filter(e => e.team === 'away').length;
  if (gh !== fh || ga !== fa) err(`V1 进球数 ${gh}-${ga} ≠ 最终比分 ${fh}-${fa}`);
  if (F.goals.length !== fh + fa) err(`V1 feed 进球 ${F.goals.length} 个 ≠ 比分合计 ${fh + fa}（feed 数据自相矛盾, 人工核）`);
  else if (goals.length !== F.goals.length) err(`V1 timeline 进球 ${goals.length} ≠ feed 进球 ${F.goals.length}`);

  // ---- V2 半场比分 ----
  if (F.halftimeScore && R.matchDetails.halftimeScore !== F.halftimeScore)
    err(`V2 半场比分 ${R.matchDetails.halftimeScore} ≠ feed AC 分段 ${F.halftimeScore}`);
  const firstHalfGoals = goals.filter(e => e.minute < 45 || (e.minute === 45 && e.minute_extra <= 15));
  const fgh = firstHalfGoals.filter(e => e.team === 'home').length, fga = firstHalfGoals.filter(e => e.team === 'away').length;
  if (fgh !== hh || fga !== ha) err(`V2 上半场 timeline 进球 ${fgh}-${fga} ≠ 半场比分 ${hh}-${ha}`);

  // ---- V3 换人（中超 2026 实测存在 5+1 换人, >6 报错, =6 提示核实） ----
  for (const side of ['home', 'away']) {
    const subs = (R.matchTimeline || []).filter(e => e.type === 'substitution' && e.team === side);
    if (subs.length > 6) err(`V3 ${side} 换人 ${subs.length} 组 > 6`);
    else if (subs.length === 6) warn(`V3 ${side} 换人 6 组（5+1 规则, 请核实）`);
    const fSubs = F.subs.filter(s => s.team === side);
    if (fSubs.length === 0) {
      // feed 无换人数据(稀疏源, 如足协杯低轮次): 时间线换人来自懂球帝补充, 跳过数量核对
      if (subs.length > 6) err(`V3 ${side} 换人 ${subs.length} 组 > 6`);
    } else if (subs.length !== fSubs.length) err(`V3 ${side} timeline 换人 ${subs.length} 组 ≠ feed ${fSubs.length} 组`);
    for (const fs of fSubs) {
      if (!subs.find(s => s.minute === fs.minute)) err(`V3 ${side} ${fs.minute}' 换人在 timeline 缺失（${fs.playerOut}→${fs.playerIn}）`);
    }
  }

  // ---- V4 球员统计 = timeline 汇总 ----
  for (const side of ['home', 'away']) {
    const lineup = R.lineups[side];
    if (!lineup) { warn(`V4 lineups.${side} 缺失, 跳过球员统计校验`); continue; }
    for (const p of lineup.players || []) {
      const tlGoals = goals.filter(e => e.team === side && e.player === p.name).length;
      const tlAssists = goals.filter(e => e.team === side && e.player2 === p.name).length;
      const tlYellows = (R.matchTimeline || []).filter(e => e.type === 'yellow_card' && e.team === side && e.player === p.name).length;
      if (p.goals !== tlGoals) err(`V4 ${side} #${p.number} ${p.name} goals=${p.goals} ≠ timeline ${tlGoals}`);
      if (p.assists !== tlAssists) err(`V4 ${side} #${p.number} ${p.name} assists=${p.assists} ≠ timeline ${tlAssists}`);
      if ((p.yellowCards || 0) !== tlYellows) err(`V4 ${side} #${p.number} ${p.name} yellowCards=${p.yellowCards} ≠ timeline ${tlYellows}`);
    }
    for (const s of lineup.substitutes || []) {
      if (s.substitutedAt !== undefined) {
        const tlG = goals.filter(e => e.team === side && e.player === s.name).length;
        const tlA = goals.filter(e => e.team === side && e.player2 === s.name).length;
        if (s.goals !== undefined && s.goals !== tlG) err(`V4 ${side} 替补 #${s.number} ${s.name} goals=${s.goals} ≠ timeline ${tlG}`);
        if (s.assists !== undefined && s.assists !== tlA) err(`V4 ${side} 替补 #${s.number} ${s.name} assists=${s.assists} ≠ timeline ${tlA}`);
      }
    }
  }

  // ---- V5 minutes（加时赛场打满=120） ----
  for (const side of ['home', 'away']) {
    const lineup = R.lineups[side];
    if (!lineup) continue;
    const fullMin = R.matchDetails && (R.matchDetails.extraTimeScore !== undefined || R.matchDetails.penaltyScore !== undefined) ? 120 : 90;
    for (const p of lineup.players || []) {
      const subbedOut = (R.matchTimeline || []).find(e => e.type === 'substitution' && e.team === side && e.playerOut === p.name);
      const expected = subbedOut ? subbedOut.minute : fullMin;
      if (p.minutes !== expected) err(`V5 ${side} #${p.number} ${p.name} minutes=${p.minutes} ≠ 期望 ${expected}`);
    }
    for (const s of lineup.substitutes || []) {
      if (s.substitutedAt !== undefined && s.minutes !== undefined) {
        if (s.minutes !== 90 - s.substitutedAt) err(`V5 ${side} 替补 #${s.number} ${s.name} minutes=${s.minutes} ≠ ${90 - s.substitutedAt}`);
      }
    }
  }

  // ---- V6 待确认项 ----
  const raw = JSON.stringify(R, null, 2);
  const pend = raw.match(/待确认[^\"]*/g) || [];
  if (pend.length) warnings.push(`V6 待人工确认项 ${pend.length} 处: ${[...new Set(pend)].join('; ')}`);

  // ---- V7 不猜项（DQD 提供的裁判名为合法来源） ----
  const ref = (R.officials || {}).referee || R.match.referee;
  if (F.meta && F.meta.REF) {
    const RE = require('./resolve-names.cjs');
    const expect = RE.resolveReferee(F.meta.REF);
    const fromDQD = ref && opts.dqdReferee && ref === opts.dqdReferee;
    if (ref !== '未知' && ref !== expect && !fromDQD && RE.FIXED_DICT.referees[F.meta.REF] === undefined)
      err(`V7 裁判写了 "${ref}" 但裁判表中无 ${F.meta.REF} 的映射——疑似猜测, 应为"未知"`);
  }

  // ---- 输出 ----
  console.log(`=== 校验 ${reportPath.split(/[\\/]/).pop()} ===`);
  if (errors.length === 0 && warnings.length === 0) { console.log('全部通过（V1-V7）'); return 0; }
  for (const e of errors) console.log('  [FAIL] ' + e);
  for (const w of warnings) console.log('  [WARN] ' + w);
  process.exitCode = errors.length ? 1 : 0;
  return errors.length;
}

if (require.main === module) {
  const [report, feed] = process.argv.slice(2);
  if (!report || !feed) { console.error('用法: node validate-report.cjs <报告json> <feed解析json>'); process.exit(2); }
  main(report, feed);
}
module.exports = { main };
