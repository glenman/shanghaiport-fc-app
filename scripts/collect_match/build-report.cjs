// build-report.cjs — 通用赛事报告生成器（每场比赛可复用）
// 输入: match config + parse-flashscore-feed.cjs 的结构化输出 P + 可选 extras
// 输出: { main: 主赛事报告, mo: 详细数据报告, warnings: [] }
//
// 设计原则:
//  1. 只消费结构化输出（P），零人肉转录
//  2. 球员名: 海港侧走 resolve-names 映射表(本站标准名); 对手侧不进映射表,
//     以懂球帝(matchFormation 号码->中文名 + 事件分钟对齐)为联网中文名来源, 桥接 feed 英文名
//  3. 不猜原则: 裁判/天气/场地优先懂球帝实况, 其次 feed 字典; 查不到输出『未知/待确认』
//  4. 海港侧位置/国籍取 players.json；对手侧位置取懂球帝位置码/国籍取 config 约定
//  5. 富模板（12-01 原版式）: 含 age 占位、国籍、进阶统计、duels_won、physical、data_sources
'use strict';
const fs = require('fs');
const path = require('path');
const RE = require('./resolve-names.cjs');

const REASON_CN = { 'Foul': '犯规', 'Unsportsmanlike conduct': '非体育行为', 'Injury': '伤病换人', 'offside': '越位' };
// 懂球帝 position_x 位置码（仅首发有值）-> 中文位置
const POS_CODE = { GK: '门将', D1: '后卫', D2: '后卫', D3: '后卫', D4: '后卫', DM: '中场', M: '中场', AM: '中场', A: '前锋', F: '前锋', ST: '前锋' };
const DQD_EMPTY = v => { const s = String(v == null ? '' : v).trim(); return !s || /^(暂无|未提供)/.test(s); };
const cleanDqdName = p => String(p || '').replace(/\(U21\)/g, '').trim();

// ---- 简名风格 + 场馆标准字典（数据文件在脚本同目录, 便于维护） ----
const STYLE_FILE = path.join(__dirname, 'name-style.json');
const NAME_OVERRIDES = fs.existsSync(STYLE_FILE) ? (JSON.parse(fs.readFileSync(STYLE_FILE, 'utf8'))['简名覆盖'] || {}) : {};
// 规则: 懂球帝连字符全名(名-姓)默认转中点全名; 覆盖表条目优先输出简名
const styleCn = name => {
  const n = String(name || '');
  if (!n) return n;
  if (NAME_OVERRIDES[n] !== undefined) return NAME_OVERRIDES[n];
  return n.includes('-') ? n.replace(/-/g, '·') : n;
};
const VENUE_FILE = path.join(__dirname, 'venue-dict.json');
const VENUE_DICT = fs.existsSync(VENUE_FILE) ? (JSON.parse(fs.readFileSync(VENUE_FILE, 'utf8')).venues || {}) : {};
const CN_NUM = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九', 10: '十' };
const cnNum = n => CN_NUM[n] || String(n);

// ---------- MO 统计取值辅助 ----------
function makeStatHelpers(P, SS, DQD_STATS) {
  const ss_ = (group, name) => { const it = (SS[group] || []).find(i => i.name === name); return it ? { home: it.home, away: it.away } : null; };
  const fp_ = (group, name) => { const g = ((P || {}).stats || {})[group] || {}; return g[name] ? { home: g[name].home, away: g[name].away } : null; };
  const dq_ = name => { const v = (DQD_STATS || {})[name]; return v === undefined || v === null ? null : { home: v.home, away: v.away }; };
  const pick = (...c) => { for (const x of c) if (x && x.home !== undefined && x.home !== null) return x; return null; };
  const num = v => {
    if (v === undefined || v === null) return '未知';
    if (typeof v === 'string' && (v.includes('/') || v.includes('%') || v.includes('km'))) return v;
    const n = Number(v);
    return Number.isFinite(n) && v !== '' ? n : v;
  };
  const stat = (...c) => { const x = pick(...c); return x ? { home: num(x.home), away: num(x.away) } : { home: '未知', away: '未知' }; };
  const pct = (...c) => { const x = pick(...c); if (!x) return { home: '未知', away: '未知' }; const f = v => String(v).includes('%') ? v : v + '%'; return { home: f(x.home), away: f(x.away) }; };
  const numify = (...c) => { const x = pick(...c); if (!x) return { home: '未知', away: '未知' }; const f = v => { const n = Number(v); return Number.isFinite(n) && String(v).trim() !== '' ? n : v; }; return { home: f(x.home), away: f(x.away) }; };
  return { ss_, fp_, dq_, pick, num, stat, pct, numify };
}

// ---------- 主构建 ----------
function build(cfg, P, extras) {
  const warnings = [];
  extras = extras || {};
  const SS = extras.sofascore || {};
  const LU = extras.lineups || null;
  const MAP = RE.loadMap(cfg.season);
  const TEAM = { home: cfg.home_team, away: cfg.away_team };
  const portSide = cfg.port_side === 'away' ? 'away' : 'home';
  const oppSide = portSide === 'home' ? 'away' : 'home';
  const oppName = TEAM[oppSide];
  const oppMap = MAP.opponents[oppName];
  if (!oppMap) warnings.push('映射表无对手条目（口径: 对手中文名走懂球帝号码/事件桥接, 不进映射表）');
  if (!LU) warnings.push('未提供 lineups 输入 —— 阵容将退化为懂球帝中文阵容(阵型/队长未知)');
  if (!Object.keys(SS).length) warnings.push('未提供 Sofascore 统计 —— MO 报告将退化为 Flashscore+懂球帝双源/未知值');

  // ---- 懂球帝中文实况（对手中文名的联网来源 + 裁判/天气/场地补充） ----
  const DQD = extras.dongqiudi || null;
  const dqdMf = DQD && DQD.detail ? (DQD.detail.matchFormation || {}) : null;
  const dqdMs = DQD && DQD.detail ? (DQD.detail.matchSample || {}) : null;
  const dqdIdx = { home: {}, away: {} };   // 号码 -> 中文名(两队)
  const dqdPos = { home: {}, away: {} };   // 号码 -> 位置码(仅首发)
  const dqdStats = {};                     // 统计名 -> {home, away}(已按本站主客侧对齐)
  let sideOfDqd = null;                    // DQD team_A/team_B -> 本站 home/away
  const dqdReferee = dqdMf && !DQD_EMPTY(dqdMf.referee) ? String(dqdMf.referee).trim() : null;
  const dqdField = dqdMf && !DQD_EMPTY(dqdMf.field) ? String(dqdMf.field).trim() : null;
  const dqdWeather = dqdMf ? [dqdMf.weather, dqdMf.temperature].map(v => String(v || '').trim()).filter(v => v && !DQD_EMPTY(v)).join(' ') : '';
  // 杯赛淘汰赛: 懂球帝 ets_A/ets_B=加时后比分, ps_A/ps_B=点球比分（联赛为空）
  const dqdEts = (dqdMs && dqdMs.ets_A !== '' && dqdMs.ets_A != null) ? `${dqdMs.ets_A}-${dqdMs.ets_B}` : null;
  const dqdPs = (dqdMs && dqdMs.ps_A !== '' && dqdMs.ps_A != null) ? `${dqdMs.ps_A}-${dqdMs.ps_B}` : null;
  const hasExtraTime = !!(dqdEts || dqdPs);
  if (dqdMf && dqdMs) {
    // 侧对齐: DQD team_A 通常为主队, 用比分双重核对
    const ab = `${Number(dqdMs.fs_A)}-${Number(dqdMs.fs_B)}`;
    const ba = `${Number(dqdMs.fs_B)}-${Number(dqdMs.fs_A)}`;
    if (P.fulltimeScore === ba && P.fulltimeScore !== ab) sideOfDqd = { team_A: 'away', team_B: 'home' };
    else sideOfDqd = { team_A: 'home', team_B: 'away' };
    if (P.fulltimeScore && P.fulltimeScore !== ab && P.fulltimeScore !== ba)
      warnings.push(`懂球帝比分 ${ab} 与 feed ${P.fulltimeScore} 不一致 —— 主客侧按 team_A=主队处理, 请人工核`);
    for (const [dqdSide, side] of Object.entries(sideOfDqd)) {
      const t = dqdMf[dqdSide] || {};
      for (const p of [...(t.lineups || []), ...(t.sub || [])]) {
        const num = Number(p.shirtnumber);
        const cn = styleCn(cleanDqdName(p.person));
        if (Number.isFinite(num) && cn) dqdIdx[side][num] = cn;
        if (Number.isFinite(num) && p.position_x) dqdPos[side][num] = POS_CODE[p.position_x] || null;
      }
    }
    for (const it of (((DQD.overview || {}).statistics || {}).list) || []) {
      if (!it || !it.type) continue;
      const A = (it.team_A || {}).value, B = (it.team_B || {}).value;
      dqdStats[it.type] = { home: sideOfDqd.team_A === 'home' ? A : B, away: sideOfDqd.team_A === 'home' ? B : A };
    }
  } else if (DQD) {
    warnings.push('懂球帝数据缺 matchFormation —— 对手中文名/裁判/天气将退化');
  }

  // ---- 无 Flashscore Lineups 页时: 阵容由懂球帝兜底(中文名+号码+位置码) ----
  let LU_FALLBACK = null;
  if (!LU && dqdMf) {
    const L = {};
    for (const [dqdSide, side] of Object.entries(sideOfDqd)) {
      const t = dqdMf[dqdSide] || {};
      L[side] = {
        formation: '未知',   // 懂球帝位置码推导阵型不可靠, 不猜
        coach: undefined,
        starters: (t.lineups || []).map(p => ({ number: Number(p.shirtnumber), en: cleanDqdName(p.person), gk: p.position_x === 'GK' })),
        bench: (t.sub || []).map(p => ({ number: Number(p.shirtnumber), en: cleanDqdName(p.person) })),
      };
    }
    LU_FALLBACK = L;
  }

  // Lineups 英文名 -> 号号 码桥接索引
  const luNum = { home: {}, away: {} };
  const LU_REAL = LU || LU_FALLBACK || null;
  if (LU_REAL) for (const side of ['home', 'away']) for (const p of [...((LU_REAL[side] || {}).starters || []), ...((LU_REAL[side] || {}).bench || [])]) if (p.en && p.number !== undefined) luNum[side][p.en] = p.number;

  // ---- 事件级中英桥接: feed 事件英文名 -> 懂球帝中文名(同队同分钟同类型贪心对齐) ----
  const bridge = { home: {}, away: {} };
  if (DQD && DQD.overview && sideOfDqd) (function buildBridge() {
    const KIND = { G: 'goal', PG: 'goal', AS: 'assist', YC: 'yellow', Y2C: 'yellow', RC: 'red', SI: 'subIn', SO: 'subOut', OG: 'ownGoal', PM: 'penMiss' };
    const toMin = s => { const m = String(s).match(/^(\d+)(?:\+(\d+))?/); return m ? Number(m[1]) + (m[2] ? Number(m[2]) / 100 : 0) : 999; };
    // 1) 懂球帝事件按(队,类型)分组
    const dq = { home: {}, away: {} };
    for (const [min0, v] of Object.entries(DQD.overview.events || {})) {
      for (const [k, dqdSide] of [['teamAEvents', 'team_A'], ['teamBEvents', 'team_B']]) {
        const side = sideOfDqd[dqdSide];
        for (const e of (v[k] || [])) {
          const kind = KIND[e.code];
          const cn = styleCn(cleanDqdName(e.person));
          if (kind && cn) (dq[side][kind] = dq[side][kind] || []).push({ min: toMin(min0), cn });
        }
      }
    }
    for (const side of ['home', 'away']) for (const arr of Object.values(dq[side])) arr.sort((a, b) => a.min - b.min);
    // 2) feed 事件按(队,类型)取英文名序列
    const fsq = { home: {}, away: {} };
    const fsSubs = [];
    const put = (side, kind, min, en) => { if (en) (fsq[side][kind] = fsq[side][kind] || []).push({ min, en }); };
    for (const ev of P.eventsRaw) {
      const m = toMin(`${ev.minute}${ev.minuteExtra ? '+' + ev.minuteExtra : ''}`);
      if (ev.type === 'Goal') {
        put(ev.team, 'goal', m, ev.player);
        const a = (ev.sub || []).find(s => s.type === 'Assistance');
        if (a) put(ev.team, 'assist', m, a.name);
      } else if (ev.type === 'Own goal') put(ev.team, 'ownGoal', m, ev.player);
      else if (ev.type === 'Penalty Awarded') {
        const p2 = (ev.sub || []).find(s => s.type === 'Penalty');
        if (p2) put(ev.team, 'goal', m, p2.name);
        else put(ev.team, 'penMiss', m, ev.player);   // 罚失点球(懂球帝 PM)
      } else if (ev.type === 'Yellow Card') put(ev.team, 'yellow', m, ev.player);
      else if (ev.type === 'Red Card') put(ev.team, 'red', m, ev.player);
      else if (ev.type === 'Substitution - Out') {
        const i = (ev.sub || []).find(s => s.type === 'Substitution - In');
        fsSubs.push({ side: ev.team, min: m, outEn: ev.player, outSlug: ev.playerSlug, outId: ev.playerId, inEn: i ? i.name : null });
      }
    }
    // 3) 换人配对: 同分钟 SI/SO 按序配对(推出 换上<->换下 中文对)
    const rpair = { home: {}, away: {} };
    for (const side of ['home', 'away']) {
      const byMin = {};
      for (const e of (dq[side].subIn || [])) (byMin[e.min] = byMin[e.min] || { si: [], so: [] }).si.push(e);
      for (const e of (dq[side].subOut || [])) (byMin[e.min] = byMin[e.min] || { si: [], so: [] }).so.push(e);
      for (const g of Object.values(byMin)) for (let i = 0; i < Math.min(g.si.length, g.so.length); i++) rpair[side][g.so[i].cn] = g.si[i].cn;
    }
    // 4) 贪心对齐(顺序+分钟容差±2); 换人单独处理(同分钟多人换下时顺序两源不一致, 贪心会错位)
    for (const side of ['home', 'away']) for (const kind of Object.keys(fsq[side] || {})) {
      if (kind === 'subIn' || kind === 'subOut') continue;
      const d = dq[side][kind] || [];
      const f = fsq[side][kind];
      let j = 0;
      for (const item of f) {
        while (j < d.length && d[j].min < item.min - 1) j++;
        if (j < d.length && Math.abs(d[j].min - item.min) <= 2) { bridge[side][item.en] = d[j].cn; j++; }
      }
    }
    // 5) 换上球员中文名: 用"换下球员"作锚(号码/映射表/贪心), 经懂球帝同分钟 SI/SO 配对(rpair)反查换上者;
    //    rpair 键为懂球帝名, 与映射表名可能存在 前缀/全称 差异(如 奥斯卡·梅伦多 vs 梅伦多), 用分段匹配兜底
    const nameParts = s => String(s || '').split(/[·\-—\s]/).filter(Boolean);
    const rp = (side, cn) => {
      const RP = rpair[side];
      if (RP[cn]) return RP[cn];
      const cp = nameParts(cn);
      if (!cp.length) return null;
      for (const [k, v] of Object.entries(RP)) {
        const kp = nameParts(k);
        if (kp.length && kp.some(x => cp.includes(x))) return v;
      }
      return null;
    };
    for (const s of fsSubs) {
      const outNum = luNum[s.side] ? luNum[s.side][s.outEn] : undefined;
      let cnOut = outNum !== undefined && outNum !== null ? dqdIdx[s.side][outNum] : null;
      if (!cnOut && (s.outSlug || s.outId || s.outEn)) {
        const d = RE.resolvePlayer(MAP, { en: s.outEn, slug: s.outSlug, id: s.outId, team: TEAM[s.side], number: outNum });
        if (d.source !== 'none') cnOut = d.cn;
      }
      if (cnOut) {
        bridge[s.side][s.outEn] = cnOut;
        if (s.inEn) { const v = rp(s.side, cnOut); if (v) bridge[s.side][s.inEn] = v; }
        continue;
      }
      const d = dq[s.side].subOut || [];
      let hit = null;
      for (const e of d) if (Math.abs(e.min - s.min) <= 2 && !Object.values(bridge[s.side]).includes(e.cn)) { hit = e; break; }
      if (hit) {
        bridge[s.side][s.outEn] = hit.cn;
        if (s.inEn) { const v = rp(s.side, hit.cn); if (v) bridge[s.side][s.inEn] = v; }
      }
    }
  })();

  // players.json（当季海港档案: 位置/国籍）
  const pjByNum = {};
  const pjPath = cfg.players_json || path.join(__dirname, '..', '..', 'public', 'data', 'players.json');
  if (fs.existsSync(pjPath)) { for (const x of JSON.parse(fs.readFileSync(pjPath, 'utf8'))) pjByNum[x.number] = x; }
  else warnings.push(`players.json 不存在(${pjPath}) —— 海港球员位置/国籍退化为映射表/未知`);

  // 名字解析（分层; isEvent=事件流解析, 阵容解析默认走号码）:
  //   对手侧事件: 懂球帝事件分钟对齐(桥接) -> 懂球帝号码 -> 映射表 -> 待确认
  //     （分钟对齐优先: feed 与懂球帝偶对同一事件的球员归属有分歧, 如 2026-05-15 第12轮 69'黄牌, 以懂球帝为准并告警）
  //   对手侧阵容: 懂球帝号码 -> 事件桥接 -> 映射表 -> 待确认
  //   海港侧: 映射表(本站标准名) -> 懂球帝号码 -> 事件桥接 -> 待确认
  const R = (side, o, isEvent) => {
    const num = o.number !== undefined && o.number !== null ? o.number : (o.en ? luNum[side][o.en] : undefined);
    if (side !== portSide) {
      const br = o.en && bridge[side][o.en] ? bridge[side][o.en] : null;
      const numHit = num !== undefined && num !== null ? dqdIdx[side][num] : null;
      if (isEvent && br) {
        if (numHit && numHit !== br) warnings.push(`对手事件人名分歧 "${o.en}": 懂球帝事件="${br}" vs 懂球帝号码#${num}="${numHit}"（以事件分钟对齐为准, 请核实）`);
        return { cn: br, number: num, source: 'event-bridge' };
      }
      if (numHit) return { cn: numHit, number: num, source: 'dqd' };
      if (br) return { cn: br, number: num, source: 'event-bridge' };
      return RE.resolvePlayer(MAP, { en: o.en, slug: o.slug, id: o.id, team: TEAM[side], number: num });
    }
    const direct = RE.resolvePlayer(MAP, { en: o.en, slug: o.slug, id: o.id, team: TEAM[side], number: num });
    if (direct.source !== 'none') {
      if (num !== undefined && num !== null && dqdIdx[portSide][num]) {
        const norm = s => String(s || '').replace(/[·・\-—\s]/g, '');
        if (norm(direct.cn) !== norm(dqdIdx[portSide][num]))
          warnings.push(`海港 #${num} 名称分歧: 映射表="${direct.cn}" vs 懂球帝="${dqdIdx[portSide][num]}"（以本站映射表为准）`);
      }
      return direct;
    }
    if (num !== undefined && num !== null && dqdIdx[portSide][num])
      return { cn: dqdIdx[portSide][num], number: num, source: 'dqd' };
    if (o.en && bridge[side][o.en]) return { cn: bridge[side][o.en], number: num, source: 'event-bridge' };
    return direct;
  };
  // 事件流统一走 REv（对手事件分钟对齐优先）
  const REv = (side, o) => R(side, o, true);

  // 位置/国籍
  function posCn(side, number, gk) {
    let pos = null;
    if (side === portSide) { const p = pjByNum[number]; pos = p ? p.position : (MAP.port.byNumber[number] ? MAP.port.byNumber[number].position : null); }
    else if (oppMap) { const m = oppMap.byNumber[number]; pos = m ? m.position : null; }
    if (side !== portSide && !pos && number !== undefined && number !== null) pos = dqdPos[side][number] || null;   // 对手: 懂球帝位置码兜底
    if (pos === '守门员' || gk) return '门将';
    return pos || '未知';
  }
  function natCn(side, en, number) {
    if (side === portSide) {
      const p = pjByNum[number];
      if (p && p.nationality) return p.nationality;
      const m = MAP.port.byNumber[number];
      if (m && m.nationality) return m.nationality;
      return '未知';
    }
    const ov = (cfg.opponent_nationalities || {})[en];
    if (ov) return ov;
    return cfg.opponent_default_nationality || '未知';
  }

  // ---------- 时间线: 直接由 eventsRaw 结构化事件生成（零手工） ----------
  const timeline = [];
  const goalCount = { home: {}, away: {} };
  for (const ev of P.eventsRaw) {
    if (ev.minute === null || ev.minute === undefined) continue;   // 点球大战的踢(无分钟号): 不进时间线, 由 matchDetails.penaltyScore 呈现
    const tn = TEAM[ev.team];
    if (ev.type === 'Goal') {
      const p = REv(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId });
      const aSub = ev.sub.find(s => s.type === 'Assistance');
      const a = aSub ? REv(ev.team, { en: aSub.name, slug: aSub.slug, id: aSub.id }) : null;
      goalCount[ev.team][p.cn] = (goalCount[ev.team][p.cn] || 0) + 1;
      const nth = goalCount[ev.team][p.cn];
      const assistTxt = a ? `，${a.cn}助攻` : '';
      let desc;
      if (ev.team === oppSide && nth === 1) {
        // 比分感知措辞: 落后=扳回一球, 扳平=扳平比分, 反超/首开=破门得分（首开纪录不应写"扳回"）
        const oppTotal = Object.values(goalCount[oppSide]).reduce((a, b) => a + b, 0);
        const portTotal = Object.values(goalCount[portSide]).reduce((a, b) => a + b, 0);
        desc = `${tn}${p.cn}${oppTotal < portTotal ? '扳回一球' : oppTotal === portTotal ? '扳平比分' : '破门得分'}${assistTxt}`;
      }
      else if (nth === 1) desc = `${tn}${p.cn}破门得分${assistTxt}`;
      else if (nth === 2) desc = `${tn}${p.cn}梅开二度${assistTxt}`;
      else if (nth === 3) desc = `${tn}${p.cn}上演帽子戏法${assistTxt}`;
      else desc = `${tn}${p.cn}再入一球${assistTxt}`;
      timeline.push({ minute: ev.minute, minute_extra: ev.minuteExtra, type: 'goal', team: ev.team, player: p.cn, player2: a ? a.cn : null, description: desc });
    } else if (ev.type === 'Own goal') {
      // feed 与懂球帝均把乌龙球记在受益方(事件侧=受益队), 球员是送乌龙的对方球员; 进球计入受益方比分
      const p = REv(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId });
      const conceding = ev.team === 'home' ? 'away' : 'home';
      timeline.push({ minute: ev.minute, minute_extra: ev.minuteExtra, type: 'goal', team: ev.team, player: p.cn, player2: null, description: `${TEAM[conceding]}${p.cn}乌龙球` });
    } else if (ev.type === 'Penalty Awarded') {
      const pen = ev.sub.find(s => s.type === 'Penalty');
      if (pen) {  // 内嵌 Penalty 子记录 = 点球进球
        const p = REv(ev.team, { en: pen.name, slug: pen.slug, id: pen.id });
        goalCount[ev.team][p.cn] = (goalCount[ev.team][p.cn] || 0) + 1;
        timeline.push({ minute: ev.minute, minute_extra: ev.minuteExtra, type: 'penalty_goal', team: ev.team, player: p.cn, player2: null, description: `${tn}${p.cn}点球破门` });
      } else {  // 无内嵌进球子记录 = 罚失点球（懂球帝 PM 码, 见 2026-08-19 第18轮）
        const p = REv(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId });
        timeline.push({ minute: ev.minute, minute_extra: ev.minuteExtra, type: 'penalty_miss', team: ev.team, player: p.cn, description: `${tn}${p.cn}罚失点球` });
      }
    } else if (ev.type === 'Substitution - Out') {
      const out = REv(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId });
      const inRec = ev.sub.find(s => s.type === 'Substitution - In');
      const inP = inRec ? REv(ev.team, { en: inRec.name, slug: inRec.slug, id: inRec.id }) : null;
      const injury = ev.cardReason === 'Injury';
      timeline.push({ minute: ev.minute, minute_extra: ev.minuteExtra, type: 'substitution', team: ev.team, playerIn: inP ? inP.cn : null, playerOut: out.cn, description: `${tn}${inP ? inP.cn : '未知'}替换${out.cn}上场${injury ? '（伤病换人）' : ''}` });
    } else if (ev.type === 'Yellow Card' || ev.type === 'Red Card') {
      const p = REv(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId });
      timeline.push({ minute: ev.minute, minute_extra: ev.minuteExtra, type: ev.type === 'Yellow Card' ? 'yellow_card' : 'red_card', team: ev.team, player: p.cn, description: `${tn}${p.cn}${REASON_CN[ev.cardReason] || ev.cardReason || ''}` });
    } else if (ev.type === 'Goal Disallowed') {
      const hasName = ev.player || ev.playerSlug || ev.playerId;
      const p = hasName ? REv(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId }) : null;
      const r = ev.disallowedReason ? (REASON_CN[ev.disallowedReason] || ev.disallowedReason) : null;
      timeline.push({ minute: ev.minute, minute_extra: ev.minuteExtra, type: 'disallowed_goal', team: ev.team, player: p ? p.cn : null, description: p ? `${tn}${p.cn}进球因${r || '未知原因'}被吹无效` : `${tn}进球因${r || '未知原因'}被吹无效（feed 未提供球员）` });
    }
  }

  // ---------- feed 事件稀疏时(如足协杯低轮次只有进球), 用懂球帝 SI/SO 配对补换人 ----------
  if (!timeline.some(e => e.type === 'substitution') && DQD && DQD.overview && sideOfDqd) {
    const toMin2 = s => { const m = String(s).match(/^(\d+)(?:\+(\d+))?/); return m ? { minute: Number(m[1]), extra: m[2] ? Number(m[2]) : 0 } : null; };
    const dqdSubRaw = [];
    for (const [min0, v] of Object.entries(DQD.overview.events || {})) {
      for (const [k, dqdSide] of [['teamAEvents', 'team_A'], ['teamBEvents', 'team_B']]) {
        const side = sideOfDqd[dqdSide];
        for (const e of (v[k] || [])) {
          if (e.code !== 'SI' && e.code !== 'SO') continue;
          const t = toMin2(min0);
          if (t) dqdSubRaw.push({ side, isIn: e.code === 'SI', cn: styleCn(cleanDqdName(e.person)), minute: t.minute, extra: t.extra });
        }
      }
    }
    dqdSubRaw.sort((a, b) => a.minute - b.minute || a.extra - b.extra);
    for (const side of ['home', 'away']) {
      const byMin = {};
      for (const e of dqdSubRaw.filter(x => x.side === side)) {
        const k = e.minute * 100 + e.extra;
        if (!byMin[k]) byMin[k] = { in: [], out: [], minute: e.minute, extra: e.extra };
        if (e.isIn) byMin[k].in.push(e.cn); else byMin[k].out.push(e.cn);
      }
      for (const g of Object.values(byMin)) {
        for (let i = 0; i < Math.min(g.in.length, g.out.length); i++) {
          timeline.push({ minute: g.minute, minute_extra: g.extra, type: 'substitution', team: side, playerIn: g.in[i], playerOut: g.out[i], description: `${TEAM[side]}${g.in[i]}替换${g.out[i]}上场` });
        }
        if (g.in.length !== g.out.length) warnings.push(`${side} ${g.minute}' 懂球帝补的换人 换上/换下数量不等(${g.in.length}/${g.out.length})`);
      }
    }
    timeline.sort((a, b) => a.minute - b.minute || (a.minute_extra || 0) - (b.minute_extra || 0));
    if (timeline.some(e => e.type === 'substitution')) warnings.push('feed 换人事件缺失, 已用懂球帝 SI/SO 配对补充时间线换人');
  }

  // 两黄变一红: 同队同球员第 2 张黄牌 = 红牌(feed 不单发 Red Card 事件时), 与懂球帝 Y2C 语义一致
  const redPlayers = new Set(timeline.filter(e => e.type === 'red_card').map(e => `${e.team}|${e.player}`));
  const yellowTally = {};
  for (const e of timeline) {
    if (e.type !== 'yellow_card') continue;
    const k = `${e.team}|${e.player}`;
    yellowTally[k] = (yellowTally[k] || 0) + 1;
    if (yellowTally[k] >= 2 && !redPlayers.has(k)) {
      e.type = 'red_card';
      e.description = `${TEAM[e.team]}${e.player}两黄变一红，被红牌罚下`;
    }
  }

  // ---------- 球员统计: 由时间线派生 ----------
  const playerStats = (side, name) => ({
    goals: timeline.filter(e => (e.type === 'goal' || e.type === 'penalty_goal') && e.team === side && e.player === name).length,
    assists: timeline.filter(e => (e.type === 'goal' || e.type === 'penalty_goal') && e.team === side && e.player2 === name).length,
    yc: timeline.filter(e => e.type === 'yellow_card' && e.team === side && e.player === name).length,
    rc: timeline.filter(e => e.type === 'red_card' && e.team === side && e.player === name).length,
  });

  // ---------- 阵容 ----------
  function buildSide(side) {
    const L = LU_REAL ? LU_REAL[side] : null;
    if (!L) return { name: TEAM[side], formation: '未知', manager: '未知', captain: '未知', players: [], substitutes: [] };
    const players = (L.starters || []).map(s => {
      const r = R(side, { en: s.en, number: s.number, slug: s.slug, id: s.id });
      const st = playerStats(side, r.cn);
      const subOff = timeline.filter(e => e.type === 'substitution' && e.team === side && e.playerOut === r.cn);
      const minutes = subOff.length ? subOff[subOff.length - 1].minute : (hasExtraTime ? 120 : 90);   // 加时赛打满=120
      return { number: s.number, name: r.cn, position: posCn(side, s.number, s.gk), nationality: natCn(side, s.en, s.number), age: '未知', minutes, goals: st.goals, assists: st.assists, yellowCards: st.yc, redCards: st.rc };
    });
    const subEvents = timeline.filter(e => e.type === 'substitution' && e.team === side);
    const played = subEvents.map(e => (L.bench || []).find(b => R(side, { en: b.en, number: b.number }).cn === e.playerIn)).filter(Boolean);
    const subsPlayed = subEvents.map(e => {
      const b = (L.bench || []).find(x => R(side, { en: x.en, number: x.number }).cn === e.playerIn);
      if (!b) return null;
      return { number: b.number, name: e.playerIn, position: posCn(side, b.number, b.gk), nationality: natCn(side, b.en, b.number), substitutedAt: e.minute, substitutedFor: e.playerOut };
    }).filter(Boolean);
    const benchRest = (L.bench || []).filter(b => !played.includes(b)).map(b => {
      const r = R(side, { en: b.en, number: b.number });
      return { number: b.number, name: r.cn, position: posCn(side, b.number, b.gk), nationality: natCn(side, b.en, b.number) };
    });
    // 教练: 海港走映射表(本站标准名, Lineups 英文名对不上时直接用标准名); 对手用 config 人工核实值, 均不猜
    let manager = '未知';
    if (side === portSide) {
      const c = RE.resolveCoach(MAP, L.coach, '上海海港');
      manager = typeof c === 'string' ? c : (MAP.headCoach && MAP.headCoach.cn) || '未知';
    } else {
      manager = cfg.opponent_coach || '未知';
    }
    const cap = (L.starters || []).find(s => s.captain);
    const captain = cap ? R(side, { en: cap.en, number: cap.number }).cn : (cfg.captain_cn || '未知');
    return { name: TEAM[side], formation: L.formation || '未知', manager, captain, players, substitutes: [...subsPlayed, ...benchRest] };
  }

  // ---------- 不猜项: 场馆走标准字典(懂球帝中文 > Flashscore 英文 > 旧字典), 裁判优先懂球帝实况, 均可 config 覆盖 ----------
  const referee = dqdReferee || RE.resolveReferee(P.meta.REF);
  const vdHit = name => (name && VENUE_DICT[name]) || null;
  const dV = vdHit(dqdField), eV = vdHit(P.meta.VEN);
  const venueDict = P.meta.VEN ? RE.resolveVenue(P.meta.VEN) : null;
  const venue = cfg.venue_cn
    || (dV && dV.cn)
    || (venueDict && venueDict.cn !== '未知' ? venueDict.cn : null)
    || (eV && eV.cn)
    || dqdField || '未知';
  if (dqdField && !cfg.venue_cn && !dV && !(venueDict && venueDict.cn !== '未知') && !eV)
    warnings.push(`场馆「${dqdField}」未在 venue-dict.json 标准字典, 原样采用（建议补条目）`);
  const city = cfg.city || (dV && dV.city) || (eV && eV.city) || (venueDict && venueDict.city) || '未知';
  const weather = dqdWeather || '未知';
  const compInfo = RE.resolveCompetition(cfg.competition);
  const competition = cfg.competition_cn || compInfo.cn;
  const compShort = compInfo.short || competition;
  const attendance = (P.meta.ATT || '').replace(/ /g, '');
  const capacity = (P.meta.CAP || '').replace(/ /g, '');

  // ---------- 文案（自动生成, config 可覆盖; 点球大战场次追加胜负句） ----------
  const helpers = makeStatHelpers(P, SS, dqdStats);
  const summaryBase = cfg.summary || genSummary(cfg, P, timeline, TEAM, portSide, oppSide, compShort);
  const psWinner = dqdPs ? (Number(String(dqdPs).split('-')[0]) > Number(String(dqdPs).split('-')[1]) ? 'home' : 'away') : null;
  const summary = dqdPs
    ? `${summaryBase}常规时间与加时${P.fulltimeScore}战平，点球大战${dqdPs}，${TEAM[psWinner]}最终获胜。`
    : summaryBase;
  const keyFactors = cfg.key_factors || genKeyFactors(P, timeline, TEAM, oppSide, helpers);
  if (dqdPs) keyFactors.push(`点球大战${dqdPs}，${TEAM[psWinner]}获胜`);

  const main = {
    match: {
      id: cfg.report_id, round: cfg.round, date: cfg.date, time: cfg.time,
      homeTeam: TEAM.home, awayTeam: TEAM.away,
      venue, city,
      result: P.fulltimeScore + (dqdPs ? ` (点球 ${dqdPs})` : ''), status: cfg.status || '已结束',
      attendance, referee, weather,
      competition, matchweek: cfg.matchweek, season: cfg.season,
    },
    matchDetails: {
      stadiumCapacity: capacity, pitchCondition: '未知', temperature: '未知',
      kickoffTime: cfg.time, halftimeScore: P.halftimeScore, fulltimeScore: P.fulltimeScore,
      ...(dqdEts ? { extraTimeScore: dqdEts } : {}),
      ...(dqdPs ? { penaltyScore: dqdPs } : {}),
    },
    officials: {
      referee, assistantReferee1: '未知', assistantReferee2: '未知', fourthOfficial: '未知',
      VAR: '未知', assistantVAR: '未知', refereeInspector: '未知',
    },
    lineups: { home: buildSide('home'), away: buildSide('away') },
    matchTimeline: timeline,
    statistics: (() => {
      const XG = helpers.numify(helpers.fp_('Top stats', 'Expected goals (xG)'), helpers.dq_('预期进球(xG)'));
      const POSS = helpers.pct(helpers.fp_('Top stats', 'Ball possession'), helpers.dq_('控球率'));
      const SHOTS = helpers.numify(helpers.fp_('Top stats', 'Total shots'), helpers.dq_('射门'));
      const BC = helpers.numify(helpers.fp_('Top stats', 'Big chances'), helpers.dq_('绝佳机会'));
      const TOUCH = helpers.numify(helpers.fp_('Attack', 'Touches in opposition box'));
      return [
        { name: '期望进球数 (xG)', home: XG.home, away: XG.away },
        { name: '控球率', home: POSS.home, away: POSS.away },
        { name: '总射门', home: SHOTS.home, away: SHOTS.away },
        { name: '绝佳机会', home: BC.home, away: BC.away },
        { name: '对方禁区内触球次数', home: TOUCH.home, away: TOUCH.away },
      ];
    })(),
    summary,
    keyFactors,
    highlights: [],
  };

  // ---------- MO 详细数据报告（Flashscore + Sofascore + 懂球帝 三源取值） ----------
  const { ss_, fp_, dq_, stat } = helpers;
  const mo = {
    match_overview: {
      competition, round: cfg.round, matchweek: cfg.matchweek,
      date: cfg.date, time: cfg.time, status: cfg.status || '已结束',
      home_team: TEAM.home, away_team: TEAM.away, score: P.fulltimeScore,
      data_sources: (() => {
        const ds = {};
        if (cfg.fs_match_id) ds.flashscore = `https://www.flashscore.com/match/${cfg.fs_match_id}/`;
        if (cfg.sofa_url) ds.sofascore = cfg.sofa_url;
        else if (cfg.sofa_event_id) ds.sofascore = `https://www.sofascore.com/event/${cfg.sofa_event_id}`;
        if (dqdMs && dqdMs.match_id) ds.dongqiudi = `https://www.dongqiudi.com/match/${dqdMs.match_id}`;
        return ds;
      })(),
    },
    statistics: {
      possession: stat(ss_('Match overview', 'Ball possession'), fp_('Top stats', 'Ball possession'), dq_('控球率')),
      expected_goals: stat(ss_('Match overview', 'Expected goals'), fp_('Top stats', 'Expected goals (xG)'), dq_('预期进球(xG)')),
      expected_goals_on_target: stat(fp_('Shots', 'xG on target (xGOT)')),
      big_chances: stat(ss_('Match overview', 'Big chances'), fp_('Top stats', 'Big chances'), dq_('绝佳机会')),
      shots: {
        total: stat(ss_('Shots', 'Total shots'), fp_('Top stats', 'Total shots'), fp_('Shots', 'Total shots'), dq_('射门')),
        on_target: stat(ss_('Shots', 'Shots on target'), fp_('Shots', 'Shots on target'), dq_('射正')),
        off_target: stat(ss_('Shots', 'Shots off target'), fp_('Shots', 'Shots off target'), dq_('射偏')),
        blocked: stat(ss_('Shots', 'Blocked shots'), fp_('Shots', 'Blocked shots'), dq_('被封堵')),
        woodwork: stat(fp_('Shots', 'Hit the woodwork'), dq_('击中门框')),
        inside_box: stat(ss_('Shots', 'Shots inside box'), fp_('Shots', 'Shots inside the box'), dq_('禁区内射门')),
        outside_box: stat(ss_('Shots', 'Shots outside box'), fp_('Shots', 'Shots outside the box'), dq_('禁区外射门')),
        headed_goals: stat(fp_('Shots', 'Headed goals')),
      },
      goalkeeping: {
        saves: stat(ss_('Goalkeeping', 'Total saves'), ss_('Match overview', 'Goalkeeper saves'), fp_('Goalkeeping', 'Goalkeeper saves'), dq_('门将扑救')),
        big_saves: stat(ss_('Goalkeeping', 'Big saves')),
        high_claims: stat(ss_('Goalkeeping', 'High claims')),
        punches: { home: '未知', away: '未知' },
        xgot_faced: stat(fp_('Goalkeeping', 'xGOT faced')),
        goals_prevented: stat(fp_('Goalkeeping', 'Goals prevented')),
        goal_kicks: stat(ss_('Goalkeeping', 'Goal kicks')),
      },
      set_pieces: {
        corners: stat(ss_('Match overview', 'Corner kicks'), fp_('Top stats', 'Corner kicks'), fp_('Attack', 'Corner kicks'), dq_('角球')),
        fouls: stat(ss_('Match overview', 'Fouls'), fp_('Defense', 'Fouls'), dq_('犯规')),
        free_kicks: stat(ss_('Match overview', 'Free kicks'), fp_('Attack', 'Free kicks'), dq_('任意球')),
        offsides: stat(ss_('Attack', 'Offsides'), fp_('Attack', 'Offsides'), dq_('越位')),
        yellow_cards: stat(ss_('Match overview', 'Yellow cards'), fp_('Top stats', 'Yellow cards'), dq_('黄牌')),
        red_cards: stat(timeline.length ? { home: String(timeline.filter(e => e.type === 'red_card' && e.team === 'home').length), away: String(timeline.filter(e => e.type === 'red_card' && e.team === 'away').length) } : null, dq_('红牌')),
      },
      passing: {
        total_passes: stat(ss_('Match overview', 'Passes'), dq_('传球')),
        accurate_passes: stat(ss_('Passes', 'Accurate passes')),
        pass_accuracy: stat(fp_('Passes', 'Passes'), dq_('传球成功率')),
        final_third_passes: stat(ss_('Passes', 'Final third phase'), fp_('Passes', 'Passes in final third')),
        long_balls: stat(ss_('Passes', 'Long balls'), dq_('长传')),
        crosses: stat(ss_('Passes', 'Crosses'), dq_('传中')),
        expected_assists: stat(fp_('Passes', 'Expected assists (xA)')),
      },
      defensive: {
        tackles: stat(ss_('Defending', 'Total tackles'), dq_('抢断')),
        tackles_won: stat(ss_('Defending', 'Tackles won')),
        interceptions: stat(ss_('Defending', 'Interceptions'), fp_('Defense', 'Interceptions'), dq_('拦截')),
        recoveries: stat(ss_('Defending', 'Recoveries')),
        clearances: stat(ss_('Defending', 'Clearances'), fp_('Defense', 'Clearances'), dq_('解围')),
        errors_leading_to_goal: stat(ss_('Defending', 'Errors lead to a goal'), fp_('Defense', 'Errors leading to goal')),
      },
      attacking: {
        big_chances_scored: stat(ss_('Attack', 'Big chances scored')),
        big_chances_missed: stat(ss_('Attack', 'Big chances missed'), dq_('错失绝佳机会')),
        through_balls: stat(ss_('Attack', 'Through balls'), fp_('Attack', 'Accurate through passes')),
        touches_in_opposition_box: stat(ss_('Attack', 'Touches in penalty area')),
        fouled_in_final_third: stat(ss_('Attack', 'Fouled in final third')),
        throw_ins: stat(ss_('Passes', 'Throw-ins')),
        final_third_entries: stat(ss_('Passes', 'Final third entries')),
      },
      duels: {
        total_duels: stat(ss_('Duels', 'Duels')),
        duels_won: stat(fp_('Defense', 'Duels won')),   // Flashscore feed 提供计数值
        ground_duels: stat(ss_('Duels', 'Ground duels')),
        aerial_duels: stat(ss_('Duels', 'Aerial duels')),
        dribbles: stat(ss_('Duels', 'Dribbles'), dq_('过人')),
        dispossessed: stat(ss_('Duels', 'Dispossessed')),
      },
      physical: {
        distance_covered: stat(ss_('Match overview', 'Distance covered by outfield players')),
        number_of_sprints: stat(ss_('Match overview', 'Number of sprints')),
      },
    },
  };

  return { main, mo, warnings };
}

// ---------- 自动战报文案 ----------
function genSummary(cfg, P, timeline, TEAM, portSide, oppSide, compShort) {
  const [h, a] = (P.fulltimeScore || '0-0').split('-').map(Number);
  const diff = h - a;
  const portName = TEAM[portSide];
  const oppName = TEAM[oppSide];
  // 结果句
  let verdict;
  const portIsHome = portSide === 'home';
  const portScore = portIsHome ? h : a, oppScore = portIsHome ? a : h;
  if (diff === 0) verdict = `${TEAM.home}主场${h}-${a}战平${TEAM.away}`;
  else {
    const portWon = (portIsHome && diff > 0) || (!portIsHome && diff < 0);
    const m = Math.abs(diff);
    const word = m >= 3 ? (portWon ? '大胜' : '惨败') : (portWon ? '战胜' : '不敌');
    if (portIsHome) verdict = `${portName}主场${portScore}-${oppScore}${word}${oppName}`;
    else verdict = `${portName}客场${portScore}-${oppScore}${word}${oppName}`;
  }
  // 上下半场进球描述（45' 平分钟及 +1~+15 补时算上半场）
  const goals = timeline.filter(e => e.type === 'goal' || e.type === 'penalty_goal');
  const halfDesc = isH1 => {
    const gs = goals.filter(e => isH1 ? (e.minute < 45 || (e.minute === 45 && e.minute_extra <= 15)) : (e.minute > 45 || (e.minute === 45 && e.minute_extra > 15)));
    if (!gs.length) return '双方均未破门';
    const parts = [];
    for (const side of ['home', 'away']) {
      const sideGoals = gs.filter(g => g.team === side);
      if (!sideGoals.length) continue;
      const tally = {};
      for (const g of sideGoals) tally[g.player] = (tally[g.player] || 0) + 1;
      const list = Object.entries(tally).map(([n, c]) => c >= 3 ? `${n}（帽子戏法）` : c === 2 ? `${n}（梅开二度）` : n).join('、');
      const hasPen = sideGoals.some(g => g.type === 'penalty_goal');
      const n = sideGoals.length;
      const trailing = (side === oppSide && h !== a) ? `扳回${n === 1 ? '一球' : cnNum(n) + '球'}` : `连入${cnNum(n)}球`;
      parts.push(`${TEAM[side]}由${list}${trailing}${hasPen ? '（含点球）' : ''}`);
    }
    return parts.join('，');
  };
  return `${cfg.season}赛季${compShort}${cfg.round}，${verdict}。上半场${halfDesc(true)}；下半场${halfDesc(false)}。`;
}

function genKeyFactors(P, timeline, TEAM, oppSide, helpers) {
  const factors = [];
  // 1) 统计压制面（有数据才写）
  const xg = helpers.fp_('Top stats', 'Expected goals (xG)');
  const bc = helpers.fp_('Top stats', 'Big chances');
  const poss = helpers.fp_('Top stats', 'Ball possession');
  if (xg && bc && poss) {
    const advSide = Number(xg.home) >= Number(xg.away) ? 'home' : 'away';
    const x = helpers.numify(xg), b = helpers.numify(bc), p = helpers.pct(poss);
    factors.push(`${TEAM[advSide]}在期望进球（${advSide === 'home' ? x.home : x.away}比${advSide === 'home' ? x.away : x.home}）、绝佳机会（${advSide === 'home' ? b.home : b.away}次比${advSide === 'home' ? b.away : b.home}次）和控球率（${advSide === 'home' ? p.home : p.away}）上全面压制对手`);
  }
  // 2) 进球参与面（聚焦海港一侧）
  const portSide = oppSide === 'home' ? 'away' : 'home';
  const goals = timeline.filter(e => e.type === 'goal' || e.type === 'penalty_goal');
  const portGoals = goals.filter(g => g.team === portSide);
  if (portGoals.length) {
    const tally = {};
    for (const g of portGoals) {
      if (g.player) { tally[g.player] = tally[g.player] || { g: 0, a: 0 }; tally[g.player].g++; }
      if (g.player2) { tally[g.player2] = tally[g.player2] || { g: 0, a: 0 }; tally[g.player2].a++; }
    }
    const list = Object.entries(tally).filter(([, v]) => v.g + v.a > 0)
      .sort((x, y) => (y[1].g + y[1].a) - (x[1].g + x[1].a))
      .map(([n, v]) => `${n}（${v.g}球${v.a}助攻）`).join('、');
    factors.push(`${list}，合计参与本队全部${portGoals.length}粒进球`);
  }
  // 3) 落败/胶着收尾
  const [h, a] = (P.fulltimeScore || '0-0').split('-').map(Number);
  const loser = h > a ? TEAM.away : h < a ? TEAM.home : null;
  if (loser && Math.abs(h - a) >= 3) factors.push(`${loser}虽多次调整试图止颓，但防守端漏洞依旧，最终遭遇惨败`);
  else if (loser) factors.push(`${loser}由替补球员登场后加强攻势，但未能改写比分走势`);
  else factors.push('双方势均力敌，比分胶着至终场');
  return factors;
}

module.exports = { build };
