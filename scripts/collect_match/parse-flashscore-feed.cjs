#!/usr/bin/env node
// parse-flashscore-feed.cjs — Flashscore 私有 feed 程序化解析器（v2）
//
// 输入: df_sui(事件) / df_st(统计) / dc(比分段) / df_dos(阵容) feed 文本
// 输出: 结构化 JSON（事件、比分分段、阵容、统计、场馆信息）
//
// 协议规则（逆向自 2026-11-08 / 2026-12-01 两场实测）:
//  - 字段间 ¬ 分隔; ~ 为段(事件)边界
//  - df_sui: AC 段(半场比分 IG/IH) / III 段(事件) / IIIX 段(撤销进球) / MIT 段(裁判场馆键值)
//  - 事件父层字段: IA=队伍(1主/2客) IB=分钟 IE=球员序号 IF=球员名 IU=球员链接
//    ICT=空 IK=事件类型 IM=球员id IJ/IL=牌/原因 INX/IOX=事件时实时比分 ID=补时
//  - 嵌套子记录(助攻/换入/点球进球): 父层 type+player 就绪后, IE 开启新子记录, IF/IU/IK 填充
//    （11-08 教训: 60' Penalty Awarded 内嵌 IE+INX÷4+IOX+IF+IK÷Penalty 子记录 = 点球进球）
//  - 换人天然配对: 父层为 Substitution - Out, 子记录为 Substitution - In
//  - df_st: SE=period SF=group SG=统计名 SH/SI=主/客值（取 period==='Match'）
// CLI: node parse-flashscore-feed.cjs <sui> [st] [dc] [dos] <输出json>
'use strict';
const fs = require('fs');
const slugRe = /\/player\/([a-z0-9-]+)\/([A-Za-z0-9]+)\//;

// ---------- ¬/~ 协议 tokenize ----------
function tokens(text) {
  const out = [];
  for (const part of text.split('¬')) {
    if (part === '') continue;
    if (part === '~') { out.push({ k: '__SEG__' }); continue; }
    let v = part;
    if (v.startsWith('~')) { out.push({ k: '__SEG__' }); v = v.slice(1); }
    if (v === '') continue;
    if (v.endsWith('~')) { v = v.slice(0, -1); if (v) out.push(kv(v)); out.push({ k: '__SEG__' }); continue; }
    out.push(kv(v));
  }
  return out;
}
function kv(part) {
  const eq = part.indexOf('÷');
  return eq < 0 ? { k: part } : { k: part.slice(0, eq), v: part.slice(eq + 1) };
}
function peek(tks, i, key) { for (let j = i + 1; j < i + 4 && j < tks.length; j++) if (tks[j].k === key) return tks[j].v; }

// ---------- df_sui: 事件流状态机 ----------
function parseSui(text) {
  const tks = tokens(text);
  const out = { periods: [], events: [], meta: {} };
  let cur = null;
  const flush = () => { if (cur) { out.events.push(cur); cur = null; } };

  for (let i = 0; i < tks.length; i++) {
    let { k, v } = tks[i];
    if (k === '__SEG__') { flush(); continue; }
    if (k === 'AC') { out.periods.push({ period: v, homeGoals: Number(peek(tks, i, 'IG')), awayGoals: Number(peek(tks, i, 'IH')) }); continue; }
    if (k === 'MIT') { const val = peek(tks, i, 'MIV'); if (val !== undefined) out.meta[v] = val; continue; } // MIT÷REF¬MIV÷Ma Y. => meta.REF='Ma Y.'
    if (k === 'III' || k === 'IIIX') {
      flush();
      cur = { eventId: v, isX: k === 'IIIX', team: null, minute: null, minuteExtra: 0, type: null, player: null, playerId: null, playerSlug: null, sub: [], liveHomeGoals: null, liveAwayGoals: null, cardCode: null, cardReason: null, disallowedReason: null };
      continue;
    }
    if (!cur) continue;
    if (cur.isX && k.length > 2 && k.endsWith('X') && k !== '__SEG__') k = k.slice(0, -1); // IIIX 字段去 X 尾
    if (v === undefined) v = '';

    if (!cur.type || !cur.player) {
      // ---- 父层头部: type/player 未就绪 ----
      if (k === 'IA') cur.team = v === '1' ? 'home' : 'away';
      else if (k === 'IB') { const m = String(v).match(/^(\d+)\+?(\d+)?'/); if (m) { cur.minute = Number(m[1]); cur.minuteExtra = m[2] ? Number(m[2]) : 0; } }
      else if (k === 'IK') cur.type = v;
      else if (k === 'IF') cur.player = v;
      else if (k === 'IU') { const m = String(v).match(slugRe); if (m) { cur.playerSlug = m[1]; cur.playerId = m[2]; } }
      else if (k === 'ID') { if (Number(v)) cur.minuteExtra = Number(v); }
      else if (k === 'INX') cur.liveHomeGoals = Number(v);
      else if (k === 'IOX') cur.liveAwayGoals = Number(v);
      continue; // IE/ICT/IM 及未知键忽略
    }
    // ---- 父层尾部: type+player 已就绪 ----
    if (k === 'IE') { cur.sub.push({ idx: v }); continue; }             // 新子记录
    const s = cur.sub.length ? cur.sub[cur.sub.length - 1] : null;
    if (s && k === 'IF') { s.name = v; continue; }
    if (s && k === 'IU') { const m = String(v).match(slugRe); if (m) { s.slug = m[1]; s.id = m[2]; } continue; }
    if (s && k === 'IK') { s.type = v; continue; }
    if (k === 'IJ') { cur.cardCode = v; continue; }
    if (k === 'IL') { cur.cardReason = v; if (cur.type === 'Goal Disallowed') cur.disallowedReason = v; continue; }
    if (k === 'INX') { cur.liveHomeGoals = Number(v); continue; }       // 点球子记录内实时比分
    if (k === 'IOX') { cur.liveAwayGoals = Number(v); continue; }
    if (k === 'IA') { cur.team = v === '1' ? 'home' : 'away'; continue; }
    // ICT/IM 及未知键忽略
  }
  flush();
  return out;
}

// ---------- df_st: 统计 ----------
function parseStats(text) {
  const tks = tokens(text);
  const items = [];
  let period = null, group = null, cur = null;
  for (const { k, v } of tks) {
    if (k === '__SEG__') continue;
    if (k === 'SE') period = v;
    else if (k === 'SF') group = v;
    else if (k === 'SG') { cur = { period, group, name: v, home: null, away: null }; items.push(cur); }
    else if (k === 'SH' && cur) cur.home = v;
    else if (k === 'SI' && cur) cur.away = v;
  }
  const out = {};
  for (const it of items.filter(i => i.period === 'Match')) {
    out[it.group] = out[it.group] || {};
    out[it.group][it.name] = { home: it.home, away: it.away };
  }
  return out;
}

// ---------- dc: 比分段 ----------
function parseDc(text) {
  const segs = [];
  for (const seg of text.split('~').filter(s => s && s !== '0')) {
    const f = {};
    for (const part of seg.split('¬').filter(Boolean)) {
      const eq = part.indexOf('÷');
      if (eq > 0) f[part.slice(0, eq)] = part.slice(eq + 1);
    }
    if (f.AA !== undefined) segs.push({ key: f.AA, home: f.AC, away: f.AD, time: f.AB });
  }
  return segs;
}

// ---------- df_dos: 官方阵容（多数场次为空; 非空时保留原文待人工分析） ----------
function parseDos(text) {
  if (!text || text.trim() === '' || text.trim() === '0') return null;
  return { raw_length: text.length, note: 'dos feed 非空但解析未实现, 保留待人工分析' };
}

// ---------- 汇总 ----------
function parseFeeds(suiPath, stPath, dcPath, dosPath) {
  const read = p => (p && fs.existsSync(p)) ? fs.readFileSync(p, 'utf8') : '';
  const sui = parseSui(read(suiPath));

  const first = sui.periods.find(p => /1st/i.test(p.period));
  const second = sui.periods.find(p => /2nd/i.test(p.period));
  const halftime = first ? `${first.homeGoals}-${first.awayGoals}` : null;
  const fulltime = (first && second) ? `${first.homeGoals + second.homeGoals}-${first.awayGoals + second.awayGoals}` : null;

  // 进球: Goal 事件 + Penalty Awarded 内嵌 Penalty 子记录（点球）
  //   注意: 点球大战的每一脚也以 Penalty Awarded 出现且 minute=null, 不计入进球(比分含在 Penalties 段, 由 matchDetails.penaltyScore 呈现)
  const goals = [];
  for (const ev of sui.events) {
    if (ev.minute === null || ev.minute === undefined) continue;   // 点球大战踢(无分钟号)
    if (ev.type === 'Goal') {
      const a = ev.sub.find(s => s.type === 'Assistance');
      goals.push({ minute: ev.minute, minuteExtra: ev.minuteExtra, team: ev.team, player: ev.player, slug: ev.playerSlug, id: ev.playerId, assist: a ? a.name : null, assistSlug: a ? a.slug : null, live: `${ev.liveHomeGoals ?? '?'}-${ev.liveAwayGoals ?? '?'}` });
    }
    if (ev.type === 'Own goal') {
      goals.push({ minute: ev.minute, minuteExtra: ev.minuteExtra, team: ev.team, player: ev.player, slug: ev.playerSlug, id: ev.playerId, assist: null, ownGoal: true, live: `${ev.liveHomeGoals ?? '?'}-${ev.liveAwayGoals ?? '?'}` });
    }
    if (ev.type === 'Penalty Awarded') {
      const pen = ev.sub.find(s => s.type === 'Penalty');
      if (pen) goals.push({ minute: ev.minute, minuteExtra: ev.minuteExtra, team: ev.team, player: pen.name || ev.player, slug: pen.slug || ev.playerSlug, id: pen.id || ev.playerId, assist: null, penalty: true, live: `${ev.liveHomeGoals ?? '?'}-${ev.liveAwayGoals ?? '?'}` });
    }
  }
  // 换人: 父 Out + 子 In 天然配对
  const subs = sui.events.filter(e => e.type === 'Substitution - Out').map(e => {
    const inRec = e.sub.find(s => s.type === 'Substitution - In');
    return { minute: e.minute, team: e.team, playerOut: e.player, playerOutSlug: e.playerSlug, playerIn: inRec ? inRec.name : null, playerInSlug: inRec ? inRec.slug : null, injury: e.cardReason === 'Injury' };
  });
  const cards = sui.events.filter(e => e.type === 'Yellow Card' || e.type === 'Red Card').map(e => ({ minute: e.minute, team: e.team, player: e.player, slug: e.playerSlug, card: e.type === 'Yellow Card' ? 'yellow' : 'red', reason: e.cardReason }));
  const disallowed = sui.events.filter(e => e.type === 'Goal Disallowed').map(e => ({ minute: e.minute, team: e.team, player: e.player, slug: e.playerSlug, reason: e.disallowedReason }));

  return {
    meta: sui.meta, periods: sui.periods,
    halftimeScore: halftime, fulltimeScore: fulltime,
    goals, subs, cards, disallowed,
    eventsRaw: sui.events,
    stats: stPath ? parseStats(read(stPath)) : null,
    dc: dcPath ? parseDc(read(dcPath)) : null,
    dos: dosPath ? parseDos(read(dosPath)) : null,
  };
}

module.exports = { parseFeeds, parseSui, parseStats, parseDc, tokens };
if (require.main === module) {
  const args = process.argv.slice(2);
  const out = args[args.length - 1];
  const [sui, st, dc, dos] = args.slice(0, -1);
  if (!sui || !out) { console.error('用法: node parse-flashscore-feed.cjs <sui> [st] [dc] [dos] <输出json>'); process.exit(1); }
  const result = parseFeeds(sui, st, dc, dos);
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(`半场: ${result.halftimeScore}  全场: ${result.fulltimeScore}`);
  console.log(`进球 ${result.goals.length} | 换人 ${result.subs.length} 组 | 黄牌 ${result.cards.filter(c => c.card === 'yellow').length} | 红牌 ${result.cards.filter(c => c.card === 'red').length} | 撤销进球 ${result.disallowed.length}`);
  for (const g of result.goals) console.log(`  进球 ${g.minute}${g.minuteExtra ? '+' + g.minuteExtra : ''}' ${g.team === 'home' ? '主' : '客'} ${g.player}${g.penalty ? '(点球)' : ''}${g.assist ? ' 助攻:' + g.assist : ''} 实时${g.live}`);
  for (const s of result.subs) console.log(`  换人 ${s.minute}' ${s.team === 'home' ? '主' : '客'} ${s.playerOut} OUT -> ${s.playerIn} IN${s.injury ? '(伤病)' : ''}`);
  for (const c of result.cards) console.log(`  ${c.card === 'yellow' ? '黄' : '红'}牌 ${c.minute}' ${c.team === 'home' ? '主' : '客'} ${c.player} ${c.reason || ''}`);
  for (const d of result.disallowed) console.log(`  撤销 ${d.minute}' ${d.player} ${d.reason || ''}`);
}
