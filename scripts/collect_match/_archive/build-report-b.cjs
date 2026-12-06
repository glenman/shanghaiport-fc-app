// build-report-b.cjs — 上海海港B队（team-b）赛事报告生成器（中乙简单模板）
// 输入: match config + parse-flashscore-feed.cjs 结构化输出 P + 可选 extras
// 输出: { main: 单份主报告（team-b 无 MO）, warnings: [] }
//
// 模板依据: public/data/team-b/2026-03-22-中乙-第1轮.json
//   - match: 无 matchweek/season; weather/referee 不猜
//   - highlights: goal/card 事件（time 为 "4'"/"45+2'" 字符串, 进球描述带实时比分）
//   - lineups: players 无 age; substitutes 无 nationality
//   - statistics: 6 项基础数据（控球率/射门/射正/角球/黄牌/红牌, 全部来自 Flashscore feed）
//   - playerStats: 进球/助攻球员列表（rating 无数据源时为 0）
// 设计原则与一队管线一致: 零人肉转录、名字走映射表、不猜输出未知
'use strict';
const fs = require('fs');
const path = require('path');
const RE = require('./resolve-names.cjs');

const CN_NUM = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九', 10: '十' };
const cnNum = n => CN_NUM[n] || String(n);
// 懂球帝 position_x 位置码（仅首发有值）-> 中文位置
const POS_CODE = { GK: '门将', D1: '后卫', D2: '后卫', D3: '后卫', D4: '后卫', DM: '中场', M: '中场', AM: '中场', A: '前锋', F: '前锋', ST: '前锋' };
// 懂球帝 "不猜" 占位符（视同缺失）
const DQD_EMPTY = v => !v || /^暂无/.test(String(v).trim());

function build(cfg, P, extras) {
  const warnings = [];
  extras = extras || {};
  // 输出格式口径: r30 = 对齐 2026-11-08-中乙-第30轮.json（新模板, 默认, 结构基准, 无 playerStats）
  //             r1  = 对齐 2026-03-22-中乙-第1轮.json（旧模板, 仅用于逐行对比历史轮次）
  const FMT = cfg.format === 'r1' ? 'r1' : 'r30';
  let LU = extras.lineups || null;
  const MAP = RE.loadMap(cfg.season, 'b');
  const TEAM = { home: cfg.home_team, away: cfg.away_team };
  const portSide = cfg.port_side === 'away' ? 'away' : 'home';
  const oppSide = portSide === 'home' ? 'away' : 'home';
  const oppName = TEAM[oppSide];
  const oppMap = MAP.opponents[oppName];
  if (!oppMap) warnings.push(`B队映射表无对手「${oppName}」条目 —— 名字/位置以懂球帝号码对齐为主, 缺失项将标记待确认`);
  if (!LU) warnings.push('未提供 lineups 输入 —— lineups 部分为空（需 Flashscore Lineups 页结构化 JSON）');
  if (FMT === 'r1') warnings.push('playerStats.rating 取自 Flashscore Lineups 页球员评分（无评分的未登场球员为 0）');

  // players_b.json（B队名单: 位置/国籍）
  const pjByNum = {};
  const pjPath = cfg.players_json || path.join(__dirname, '..', '..', 'public', 'data', 'players_b.json');
  if (fs.existsSync(pjPath)) { for (const x of JSON.parse(fs.readFileSync(pjPath, 'utf8'))) pjByNum[x.number] = x; }
  else warnings.push(`players_b.json 不存在(${pjPath}) —— B队位置/国籍退化为映射表/未知`);

  // Lineups 英文名→号码 桥接: feed 事件只有英文名时经 Lineups 号码落到映射表
  const luIndex = { home: {}, away: {} };
  if (LU) for (const side of ['home', 'away']) for (const p of [...(LU[side].starters || []), ...(LU[side].bench || [])]) luIndex[side][p.en] = p;

  // ---- 懂球帝中文阵容: 号码 -> 中文名（本次比赛两队, 名字去 (U21) 后缀） ----
  const DQD = extras.dongqiudi || null;
  const dqdMf = DQD && DQD.detail ? (DQD.detail.matchFormation || {}) : null;
  const dqdIdx = { home: {}, away: {} };
  const dqdPos = { home: {}, away: {} };   // 懂球帝位置码(GK/D1/DM/AM/A) -> 号码, 用于对手位置兜底
  if (dqdMf) {
    for (const [dqdSide, side] of [['team_A', 'home'], ['team_B', 'away']]) {
      const t = dqdMf[dqdSide] || {};
      for (const p of [...(t.lineups || []), ...(t.sub || [])]) {
        const num = Number(p.shirtnumber);
        const cn = String(p.person || '').replace(/\(U21\)/g, '').trim();
        if (Number.isFinite(num) && cn) dqdIdx[side][num] = cn;
        if (Number.isFinite(num) && p.position_x) dqdPos[side][num] = POS_CODE[p.position_x] || null;
      }
    }
    // 与映射表交叉验证（不一致仅告警, DQD 为当次比赛实况来源）
    for (const side of ['home', 'away']) {
      for (const [num, cn] of Object.entries(dqdIdx[side])) {
        const m = side === portSide ? MAP.port.byNumber[Number(num)] : (oppMap ? oppMap.byNumber[Number(num)] : null);
        if (m && m.cn !== cn) warnings.push(`号码对齐分歧 ${side} #${num}: DQD="${cn}" vs 映射表="${m.cn}"（请核实）`);
      }
    }
  } else {
    warnings.push('未提供懂球帝数据 —— 中文名依赖映射表, 新对手将标记待确认（建议 config 配 dqd_match_id 或 dqd_auto）');
  }

  // ---- 事件级中英桥接: 无 Flashscore Lineups 页时, 用懂球帝事件(同队同分钟同类型)反查中文名 ----
  const bridge = { home: {}, away: {} };
  function buildBridge() {
    const KIND = { G: 'goal', AS: 'assist', YC: 'yellow', Y2C: 'yellow', RC: 'red', SI: 'subIn', SO: 'subOut', OG: 'ownGoal' };
    const toMin = s => { const m = String(s).match(/^(\d+)(?:\+(\d+))?/); return m ? Number(m[1]) + (m[2] ? Number(m[2]) / 100 : 0) : 999; };
    // 1) 懂球帝事件, 按(队, 类型)分组并按时间排序
    const dq = { home: {}, away: {} };
    const all = [];
    for (const [min0, v] of Object.entries((DQD.overview || {}).events || {})) {
      for (const [k, side] of [['teamAEvents', 'home'], ['teamBEvents', 'away']]) {
        for (const e of (v[k] || [])) {
          const kind = KIND[e.code];
          const cn = String(e.person || '').replace(/\(U21\)/g, '').trim();
          if (kind && cn) all.push({ side, kind, min: toMin(min0), cn });
        }
      }
    }
    all.sort((a, b) => a.min - b.min);
    for (const e of all) { (dq[e.side][e.kind] = dq[e.side][e.kind] || []).push(e); }
    // 2) Flashscore 事件, 按(队, 类型)取英文名序列
    const fs = { home: {}, away: {} };
    const fsSubs = [];
    const put = (side, kind, min, en) => { if (en) (fs[side][kind] = fs[side][kind] || []).push({ min, en }); };
    for (const ev of P.eventsRaw) {
      const m = toMin(`${ev.minute}${ev.minuteExtra ? '+' + ev.minuteExtra : ''}`);
      if (ev.type === 'Goal') {
        put(ev.team, 'goal', m, ev.player);
        const a = (ev.sub || []).find(s => s.type === 'Assistance');
        if (a) put(ev.team, 'assist', m, a.name);
      } else if (ev.type === 'Own goal') put(ev.team, 'ownGoal', m, ev.player);
      else if (ev.type === 'Penalty Awarded') {
        const p = (ev.sub || []).find(s => s.type === 'Penalty');
        if (p) put(ev.team, 'goal', m, p.name);
      } else if (ev.type === 'Yellow Card') put(ev.team, 'yellow', m, ev.player);
      else if (ev.type === 'Red Card') put(ev.team, 'red', m, ev.player);
      else if (ev.type === 'Substitution - Out') {
        const i = (ev.sub || []).find(s => s.type === 'Substitution - In');
        if (i) put(ev.team, 'subIn', m, i.name);
        fsSubs.push({ side: ev.team, min: m, outEn: ev.player, inEn: i ? i.name : null });
      }
    }
    // 3) 换人配对: 同分钟多名换人时, 两源的出场顺序不一定一致, 因此以"换上球员"为锚,
    //    用懂球帝同分钟的 SI/SO 配对关系推出换下球员, 避免换下人名错位
    const pair = { home: {}, away: {} };
    const rpair = { home: {}, away: {} };
    for (const side of ['home', 'away']) {
      const byMin = {};
      for (const e of (dq[side].subIn || [])) (byMin[e.min] = byMin[e.min] || { si: [], so: [] }).si.push(e);
      for (const e of (dq[side].subOut || [])) (byMin[e.min] = byMin[e.min] || { si: [], so: [] }).so.push(e);
      for (const k of Object.keys(byMin)) {
        const g = byMin[k];
        for (let i = 0; i < Math.min(g.si.length, g.so.length); i++) { pair[side][g.si[i].cn] = g.so[i].cn; rpair[side][g.so[i].cn] = g.si[i].cn; }
      }
    }
    // 4) 贪心对齐: 顺序 + 分钟容差(±2), 兼顾两源偶有 1 分钟偏差/缺项（换人单独处理, 见下）
    for (const side of ['home', 'away']) {
      for (const kind of Object.keys(fs[side] || {})) {
        if (kind === 'subOut' || kind === 'subIn') continue;
        const d = dq[side][kind] || [];
        const f = fs[side][kind];
        let j = 0;
        for (const item of f) {
          while (j < d.length && d[j].min < item.min - 1) j++;
          if (j < d.length && Math.abs(d[j].min - item.min) <= 2) { bridge[side][item.en] = d[j].cn; j++; }
        }
      }
    }
    // 5) 换人: 优先用"换下球员"作锚(首发有 Lineups 号码, 可精确解析) -> 懂球帝 SO -> 反查其配对的 SI;
    //    没有 Lineups 号码时退回顺序对齐
    for (const s of fsSubs) {
      const outNum = (luIndex[s.side] || {})[s.outEn] ? luIndex[s.side][s.outEn].number : undefined;
      const cnOut = outNum !== undefined ? dqdIdx[s.side][outNum] : null;
      if (cnOut) {
        bridge[s.side][s.outEn] = cnOut;
        if (rpair[s.side][cnOut]) bridge[s.side][s.inEn] = rpair[s.side][cnOut];
        continue;
      }
      const d = dq[s.side].subOut || [];
      let hit = null;
      for (const e of d) if (Math.abs(e.min - s.min) <= 2 && !Object.values(bridge[s.side]).includes(e.cn)) { hit = e; break; }
      if (hit) bridge[s.side][s.outEn] = hit.cn;
    }
  }
  if (DQD && DQD.overview) buildBridge();

  // ---- 无 Lineups 页时: 阵容由懂球帝(号码+中文名+位置码)兜底, 阵型按位置码推导 ----
  if (!LU && dqdMf) {
    const nm = p => String(p.person || '').replace(/\(U21\)/g, '').trim();
    LU = {};
    for (const [dqdSide, side] of [['team_A', 'home'], ['team_B', 'away']]) {
      const t = dqdMf[dqdSide] || {};
      LU[side] = {
        formation: '未知',   // 懂球帝位置码(GK/D1/DM/AM/A)判阵型不可靠(实测出现 6-3-1), 按不猜原则留空
        coach: undefined,
        starters: (t.lineups || []).map(p => ({ number: Number(p.shirtnumber), en: nm(p), gk: p.position_x === 'GK' })),
        bench: (t.sub || []).map(p => ({ number: Number(p.shirtnumber), en: nm(p) })),
      };
    }
    warnings.push('未抓 Flashscore Lineups 页 —— 阵容由懂球帝(号码+中文名)兜底; 阵型/队长/评分缺失');
  }
  // Lineups 只给了首发(英文名+号码)时, 替补席用懂球帝补(号码对齐后仍能精确解析中文名)
  if (LU && dqdMf) {
    const nm = p => String(p.person || '').replace(/\(U21\)/g, '').trim();
    for (const [dqdSide, side] of [['team_A', 'home'], ['team_B', 'away']]) {
      if (!LU[side]) continue;
      if (!(LU[side].bench || []).length) LU[side].bench = ((dqdMf[dqdSide] || {}).sub || []).map(p => ({ number: Number(p.shirtnumber), en: nm(p) }));
    }
  }

  // 名字解析: DQD 号码对齐(优先) -> 事件级中英桥接 -> 映射表 -> Lineups 桥接号码 -> 待确认
  function R(side, o) {
    const num = o.number !== undefined && o.number !== null ? o.number : (o.en ? (luIndex[side][o.en] || {}).number : undefined);
    if (num !== undefined && num !== null && dqdIdx[side][num]) return { cn: dqdIdx[side][num], number: num, source: 'dqd' };
    if (o.en && bridge[side][o.en]) return { cn: bridge[side][o.en], number: num, source: 'event-bridge' };
    const direct = RE.resolvePlayer(MAP, { en: o.en, slug: o.slug, id: o.id, team: TEAM[side], number: num });
    if (direct.source !== 'none') return direct;
    if (num !== undefined && num !== null) return RE.resolvePlayer(MAP, { team: TEAM[side], number: num });
    return direct;
  }

  // ---------- 事件遍历: 生成 highlights + 内部派生数据 ----------
  const goals = [];    // {minute, minuteExtra, team, playerRes, assistRes, penalty, liveH, liveA}
  const cards = [];    // {minute, minuteExtra, team, playerRes, card}
  const subs = [];     // {minute, team, out, in}
  const disallowed = [];
  for (const ev of P.eventsRaw) {
    if (ev.type === 'Goal') {
      const aSub = ev.sub.find(s => s.type === 'Assistance');
      goals.push({ minute: ev.minute, minuteExtra: ev.minuteExtra, team: ev.team, player: R(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId }), assist: aSub ? R(ev.team, { en: aSub.name, slug: aSub.slug, id: aSub.id }) : null, penalty: false, liveH: ev.liveHomeGoals, liveA: ev.liveAwayGoals });
    } else if (ev.type === 'Penalty Awarded') {
      const pen = ev.sub.find(s => s.type === 'Penalty');
      if (pen) goals.push({ minute: ev.minute, minuteExtra: ev.minuteExtra, team: ev.team, player: R(ev.team, { en: pen.name, slug: pen.slug, id: pen.id }), assist: null, penalty: true, liveH: ev.liveHomeGoals, liveA: ev.liveAwayGoals });
    } else if (ev.type === 'Own goal') {
      goals.push({ minute: ev.minute, minuteExtra: ev.minuteExtra, team: ev.team, player: R(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId }), assist: null, penalty: false, ownGoal: true, liveH: ev.liveHomeGoals, liveA: ev.liveAwayGoals });
    } else if (ev.type === 'Substitution - Out') {
      const inRec = ev.sub.find(s => s.type === 'Substitution - In');
      subs.push({ minute: ev.minute, team: ev.team, out: R(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId }), in: inRec ? R(ev.team, { en: inRec.name, slug: inRec.slug, id: inRec.id }) : null, injury: ev.cardReason === 'Injury' });
    } else if (ev.type === 'Yellow Card' || ev.type === 'Red Card') {
      const pl = R(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId });
      let card = ev.type === 'Yellow Card' ? 'yellow' : 'red';
      // 同一球员第二张黄牌 = 两黄一红被罚下（Flashscore 常不合并为红牌事件, 需自行归一）
      if (card === 'yellow' && cards.some(x => x.card === 'yellow' && x.team === ev.team && x.player.cn === pl.cn)) card = 'red';
      cards.push({ minute: ev.minute, minuteExtra: ev.minuteExtra, team: ev.team, player: pl, card });
    } else if (ev.type === 'Goal Disallowed') {
      disallowed.push({ minute: ev.minute, team: ev.team, player: R(ev.team, { en: ev.player, slug: ev.playerSlug, id: ev.playerId }) });
    }
  }

  // ---------- highlights（时间顺序全事件; 描述风格对齐原版第30轮: goal/substitution/yellow_card/red_card） ----------
  const goalCount = { home: {}, away: {} };
  const evs = [];
  goals.forEach((g, i) => {
    goalCount[g.team][g.player.cn] = (goalCount[g.team][g.player.cn] || 0) + 1;
    const nth = goalCount[g.team][g.player.cn];
    const live = `${g.liveH ?? '?'}-${g.liveA ?? '?'}`;
    const lead = (g.liveH ?? 0) - (g.liveA ?? 0);
    const state = g.team === 'home' ? (lead > 0 ? '领先' : lead === 0 ? '扳平比分' : '落后') : (lead < 0 ? '领先' : lead === 0 ? '扳平比分' : '落后');
    const assistTxt = g.assist ? `，${g.assist.cn}助攻` : '';
    const word = g.ownGoal ? '乌龙球' : (nth >= 3 ? '上演帽子戏法' : nth === 2 ? '梅开二度' : (g.penalty ? '点球破门' : '进球'));
    const who = g.ownGoal ? TEAM[g.team === 'home' ? 'away' : 'home'] : TEAM[g.team];
    evs.push({ m: g.minute, x: g.minuteExtra, o: i, hl: { time: `${g.minute}${g.minuteExtra ? '+' + g.minuteExtra : ''}'`, description: `${who}${g.player.cn}${word}${assistTxt}，${TEAM[g.team]}${live}${state}`, type: 'goal', team: g.team, player: g.player.cn, ...(g.assist ? { player2: g.assist.cn } : {}) } });
  });
  subs.forEach((s, i) => {
    if (FMT === 'r1') return;            // 旧模板 highlights 只含进球与红黄牌, 换人只在 lineups.substitutes
    if (!s.in || !s.out) return;
    evs.push({ m: s.minute, x: 0, o: i, hl: { time: `${s.minute}'`, description: `${TEAM[s.team]}换人：${s.in.cn}替补登场，换下${s.out.cn}`, type: 'substitution', team: s.team, playerIn: s.in.cn, playerOut: s.out.cn } });
  });
  cards.forEach((c, i) => {
    const secondYellow = c.card === 'red' && cards.some(x => x.card === 'yellow' && x.player.cn === c.player.cn && x.minute <= c.minute);
    const desc = c.card === 'yellow'
      ? `${TEAM[c.team]}球员${c.player.cn}领到黄牌`
      : (secondYellow ? `${TEAM[c.team]}球员${c.player.cn}再次领到黄牌，两黄一红被罚下` : `${TEAM[c.team]}球员${c.player.cn}被红牌罚下`);
    const hl = FMT === 'r1'
      ? { time: `${c.minute}${c.minuteExtra ? '+' + c.minuteExtra : ''}'`, description: desc, type: 'card', team: c.team, player: c.player.cn, cardType: c.card }
      : { time: `${c.minute}${c.minuteExtra ? '+' + c.minuteExtra : ''}'`, description: desc, type: c.card === 'yellow' ? 'yellow_card' : 'red_card', team: c.team, player: c.player.cn };
    evs.push({ m: c.minute, x: c.minuteExtra, o: i, hl });
  });
  disallowed.forEach((d, i) => {
    evs.push({ m: d.minute, x: 0, o: i, hl: { time: `${d.minute}'`, description: `${TEAM[d.team]}${d.player.cn}进球被吹无效`, type: 'disallowed_goal', team: d.team, player: d.player.cn } });
  });
  evs.sort((a, b) => (a.m - b.m) || ((a.x || 0) - (b.x || 0)));
  const highlights = evs.map(e => e.hl);

  // ---------- 阵容（players_b 的"前卫"按原版报告用词统一转"中场"） ----------
  function posCn(side, number, gk) {
    // 以懂球帝"当场比赛"位置码为准(GK/D1/DM/M/AM/A), 缺失时回退球员档案
    let pos = dqdPos[side][number] || null;
    if (!pos) {
      if (side === portSide) { const p = pjByNum[number]; pos = p ? p.position : (MAP.port.byNumber[number] ? MAP.port.byNumber[number].position : null); }
      else if (oppMap) { const m = oppMap.byNumber[number]; pos = m ? m.position : null; }
    }
    if (pos === '前卫') pos = '中场';
    if (gk && pos !== '门将') return '门将';
    return pos || '未知';
  }
  function natCn(side, en, number) {
    if (side === portSide) { const p = pjByNum[number]; return p && p.nationality ? p.nationality : '未知'; }
    const ov = (cfg.opponent_nationalities || {})[en];
    if (ov) return ov;
    return cfg.opponent_default_nationality || '未知';
  }
  function buildSide(side) {
    const L = LU ? LU[side] : null;
    if (!L) return { name: TEAM[side], formation: '未知', manager: '未知', captain: '未知', players: [], substitutes: [] };
    // 姓名比对归一: 忽略 ·/-/空格等分隔符差异（懂球帝"艾沙江-库尔班" vs 原版"艾沙江·库尔班"）
    const nk = s => String(s || '').replace(/[·・\-—–\s.]/g, '');
    const cnName = n => cards.filter(c => nk(c.player.cn) === nk(n) && c.team === side && c.card === 'yellow').length;
    const redCount = n => cards.filter(c => nk(c.player.cn) === nk(n) && c.team === side && c.card === 'red').length;
    const players = (L.starters || []).map(s => {
      const r = R(side, { en: s.en, number: s.number });
      const subOff = subs.filter(x => x.team === side && nk(x.out.cn) === nk(r.cn));
      const minutes = subOff.length ? subOff[subOff.length - 1].minute : 90;
      return {
        number: s.number, name: r.cn, position: posCn(side, s.number, s.gk), nationality: natCn(side, s.en, s.number),
        minutes, goals: goals.filter(g => g.team === side && nk(g.player.cn) === nk(r.cn)).length,
        assists: goals.filter(g => g.team === side && g.assist && nk(g.assist.cn) === nk(r.cn)).length,
        yellowCards: cnName(r.cn), redCards: redCount(r.cn),
      };
    });
    const subEvents = subs.filter(x => x.team === side);
    const benchOf = x => (L.bench || []).find(y => y.en && x.in && nk(R(side, { en: y.en, number: y.number }).cn) === nk(x.in.cn));
    const playedNums = subEvents.map(x => benchOf(x)).filter(Boolean);
    const subsPlayed = subEvents.map(x => {
      const b = benchOf(x);
      if (!b) return null;
      return {
        number: b.number, name: x.in.cn, position: posCn(side, b.number, b.gk),
        ...(FMT === 'r30' ? { nationality: natCn(side, b.en, b.number) } : {}),
        substitutedAt: x.minute, substitutedFor: x.out.cn,
      };
    }).filter(Boolean);
    const benchRest = (L.bench || []).filter(b => !playedNums.includes(b)).map(b => {
      const r = R(side, { en: b.en, number: b.number });
      return {
        number: b.number, name: r.cn, position: posCn(side, b.number, b.gk),
        ...(FMT === 'r30' ? { nationality: natCn(side, b.en, b.number) } : {}),
      };
    });
    let manager = '未知';
    if (side === portSide) {
      const c = RE.resolveCoach(MAP, L.coach, MAP.portTeam);
      manager = typeof c === 'string' ? c : (cfg.coach_cn || '未知');
    } else {
      manager = cfg.opponent_coach || '未知';
    }
    const cap = (L.starters || []).find(s => s.captain);
    const captain = cap ? R(side, { en: cap.en, number: cap.number }).cn : (cfg.captain_cn || '未知');
    return { name: TEAM[side], formation: L.formation || '未知', manager, captain, players, substitutes: FMT === 'r1' ? subsPlayed : [...subsPlayed, ...benchRest] };
  }

  // ---------- 不猜项: 裁判/天气/场馆优先取懂球帝(中文), 回退字典/未知 ----------
  const referee = (dqdMf && !DQD_EMPTY(dqdMf.referee) ? dqdMf.referee : null) || RE.resolveReferee(P.meta.REF);
  if (dqdMf && DQD_EMPTY(dqdMf.referee) && P.meta.REF) warnings.push(`懂球帝裁判为占位符「${dqdMf.referee}」, 已回退 Flashscore 裁判名(${P.meta.REF})的字典映射`);
  const weather = cfg.weather || (dqdMf ? [dqdMf.weather, dqdMf.temperature].filter(v => !DQD_EMPTY(v)).join(' ') : '') || '未知';
  const venueDict = P.meta.VEN ? RE.resolveVenue(P.meta.VEN) : null;
  const venueKnown = venueDict && venueDict.cn !== '未知' ? venueDict.cn : null;   // Flashscore 场馆名(本场)优先, 懂球帝 field 偶有脏数据
  // 上海海港B队主场固定为「乐动力临港足球综合运动中心」(用户口径, 不随 feed 的场馆名变化)
  const HOME_VENUE = cfg.home_venue_cn || '乐动力临港足球综合运动中心';
  const venue = cfg.venue_cn
    || (portSide === 'home' ? HOME_VENUE : (venueKnown || (dqdMf && !DQD_EMPTY(dqdMf.field) ? dqdMf.field : null)))
    || '未知';
  if (!cfg.venue_cn && portSide !== 'home' && dqdMf && DQD_EMPTY(dqdMf.field) && !venueKnown) warnings.push('懂球帝场地为占位符「暂无信息」且 feed 场馆名无映射, 场馆输出「未知」(不猜), 可在 config 指定 venue_cn');
  const city = cfg.city || (venueDict && venueDict.city) || '未知';
  const compInfo = RE.resolveCompetition(cfg.competition);
  const competition = cfg.competition_cn || compInfo.cn;
  const compShort = compInfo.short || competition;
  const attendance = (P.meta.ATT || '').replace(/ /g, '');

  // ---------- statistics（对齐原版第30轮 10 项; 值优先懂球帝, 回退 feed/时间线） ----------
  const dqdStats = {};
  if (DQD && DQD.overview) {
    for (const it of ((DQD.overview.statistics || {}).list) || []) {
      dqdStats[it.type] = { home: it.team_A && it.team_A.value, away: it.team_B && it.team_B.value };
    }
  }
  const ts = (P.stats || {})['Top stats'] || {};
  const tsShots = (P.stats || {})['Shots'] || {};
  const numify = v => { const n = Number(v); return Number.isFinite(n) && String(v).trim() !== '' ? String(n) : (v ?? '未知'); };   // 原版统计值为字符串风格
  const pct = v => v === undefined || v === null ? '未知' : (String(v).includes('%') ? v : v + '%');
  const [rH, rA] = (P.fulltimeScore || '0-0').split('-').map(Number);
  const pick2 = (name, feedHome, feedAway) => {
    const d = dqdStats[name];
    const fmt = v => (name === '控球率' ? pct(v) : numify(v));
    if (d && d.home !== undefined && d.home !== null && d.home !== '') return { name, home: fmt(d.home), away: fmt(d.away) };
    if (feedHome !== undefined && feedHome !== null) return { name, home: feedHome, away: feedAway };
    return null;
  };
  // 射门总数: 对齐原版口径 = 射正 + 射偏（不含封堵）; 无懂球帝时回退 feed Total shots
  const dqdShots = (() => {
    const on = dqdStats['射正'], off = dqdStats['射偏'];
    if (!on || !off) return null;
    const h = Number(on.home) + Number(off.home), a = Number(on.away) + Number(off.away);
    return Number.isFinite(h) && Number.isFinite(a) ? { home: String(h), away: String(a) } : null;
  })();
  const shotsItem = dqdShots
    ? { name: '射门', home: dqdShots.home, away: dqdShots.away }
    : pick2('射门', numify(ts['Total shots']?.home), numify(ts['Total shots']?.away));
  const common = {
    possession: pick2('控球率', pct(ts['Ball possession']?.home), pct(ts['Ball possession']?.away)),
    shots: shotsItem,
    onTarget: pick2('射正', numify(ts['Shots on target']?.home), numify(ts['Shots on target']?.away)),
    corners: pick2('角球', numify(ts['Corner kicks']?.home), numify(ts['Corner kicks']?.away)),
    yellow: pick2('黄牌', String(cards.filter(c => c.team === 'home' && c.card === 'yellow').length), String(cards.filter(c => c.team === 'away' && c.card === 'yellow').length)),
    red: pick2('红牌', String(cards.filter(c => c.team === 'home' && c.card === 'red').length), String(cards.filter(c => c.team === 'away' && c.card === 'red').length)),
  };
  // r1: 6 项基础数据（控球率/射门/射正/角球/黄牌/红牌）; r30: 10 项（含进球/进攻/危险进攻/射偏/点球）
  const statistics = (FMT === 'r1' ? [
    common.possession, common.shots, common.onTarget, common.corners, common.yellow, common.red,
  ] : [
    { name: '进球', home: String(rH), away: String(rA) },
    common.possession,
    pick2('进攻'),
    pick2('危险进攻'),
    common.onTarget,
    pick2('射偏', numify(tsShots['Shots off target']?.home), numify(tsShots['Shots off target']?.away)),
    common.corners,
    { name: '点球', home: String(goals.filter(g => g.team === 'home' && g.penalty).length), away: String(goals.filter(g => g.team === 'away' && g.penalty).length) },
    common.yellow,
    common.red,
  ]).filter(Boolean);
  if (FMT === 'r30' && !statistics.find(s => s.name === '进攻')) warnings.push('statistics 无"进攻/危险进攻"（懂球帝与 feed 均未提供）');

  // ---------- playerStats（r1: 进球球员; r30: 进球/助攻球员; rating 取自 Lineups 页评分） ----------
  const playerStats = {};
  if (FMT === 'r1') for (const side of ['home', 'away']) {
    const list = [];
    for (const p of [...(LU ? LU[side].starters || [] : []), ...(LU ? LU[side].bench || [] : [])]) {
      const r = R(side, { en: p.en, number: p.number });
      const g = goals.filter(x => x.team === side && x.player.cn === r.cn).length;
      const a = goals.filter(x => x.team === side && x.assist && x.assist.cn === r.cn).length;
      if (FMT === 'r1' ? g === 0 : g + a === 0) continue;
      list.push({
        player: r.cn, goals: g, assists: a, shots: 0, shotsOnTarget: 0, passes: 0, passAccuracy: '0%',
        dribbles: 0, dribbleSuccess: 0, foulsWon: 0, foulsCommitted: 0,
        yellowCards: cards.filter(c => c.team === side && c.player.cn === r.cn && c.card === 'yellow').length,
        rating: p.rating ?? 0,
      });
    }
    playerStats[side] = list;
  }

  // ---------- 文案 ----------
  const summary = cfg.summary || genSummary(cfg, P, goals, TEAM, portSide, oppSide, compShort);
  const keyFactors = cfg.key_factors || genKeyFactors(P, goals, cards, TEAM, portSide, oppSide, statistics);

  const main = {
    match: {
      id: cfg.report_id, round: cfg.round, competition,
      date: cfg.date, time: cfg.time,
      homeTeam: TEAM.home, awayTeam: TEAM.away,
      venue, city, result: P.fulltimeScore, status: cfg.status || '已结束',
      attendance, referee, weather,
    },
    summary,
    highlights,
    lineups: { home: buildSide('home'), away: buildSide('away') },
    statistics,
    ...(FMT === 'r1' ? { playerStats } : {}),   // 原版 30 份中仅第1轮有 playerStats, r30 结构基准不含此节
    keyFactors,
  };
  return { main, mo: null, warnings };
}

// ---------- 自动文案 ----------
function genSummary(cfg, P, goals, TEAM, portSide, oppSide, compShort) {
  const [h, a] = (P.fulltimeScore || '0-0').split('-').map(Number);
  const portName = TEAM[portSide], oppName = TEAM[oppSide];
  const portIsHome = portSide === 'home';
  const portScore = portIsHome ? h : a, oppScore = portIsHome ? a : h;
  const m = Math.abs(h - a);
  let verdict;
  if (h === a) verdict = `${TEAM.home}主场${h}-${a}战平${TEAM.away}`;
  else {
    const portWon = (portIsHome && h > a) || (!portIsHome && a > h);
    const word = m >= 3 ? (portWon ? '大胜' : '惨败') : (portWon ? '战胜' : '不敌');
    verdict = portIsHome ? `${portName}主场${portScore}-${oppScore}${word}${oppName}` : `${portName}客场${portScore}-${oppScore}${word}${oppName}`;
  }
  const halfDesc = isH1 => {
    const gs = goals.filter(g => isH1 ? (g.minute < 45 || (g.minute === 45 && g.minuteExtra <= 15)) : (g.minute > 45 || (g.minute === 45 && g.minuteExtra > 15)));
    if (!gs.length) return '双方均未破门';
    const parts = [];
    for (const side of ['home', 'away']) {
      const sg = gs.filter(g => g.team === side);
      if (!sg.length) continue;
      const tally = {};
      for (const g of sg) tally[g.player.cn] = (tally[g.player.cn] || 0) + 1;
      const list = Object.entries(tally).map(([n, c]) => c >= 3 ? `${n}（帽子戏法）` : c === 2 ? `${n}（梅开二度）` : n).join('、');
      const trailing = (side === oppSide && h !== a) ? `扳回${sg.length === 1 ? '一球' : cnNum(sg.length) + '球'}` : `连入${cnNum(sg.length)}球`;
      parts.push(`${TEAM[side]}由${list}${trailing}`);
    }
    return parts.join('，');
  };
  const h1 = goals.filter(g => g.minute < 45 || (g.minute === 45 && g.minuteExtra <= 15)).length;
  const h2 = goals.length - h1;
  const halfScore = (isH1) => {
    const gs = goals.filter(g => isH1 ? (g.minute < 45 || (g.minute === 45 && g.minuteExtra <= 15)) : (g.minute > 45 || (g.minute === 45 && g.minuteExtra > 15)));
    const hh = gs.filter(g => g.team === 'home').length, aa = gs.filter(g => g.team === 'away').length;
    return `${hh}-${aa}`;
  };
  return `${verdict}。上半场${halfDesc(true)}（${halfScore(true)}），下半场${halfDesc(false)}（${halfScore(false)}）。`;
}

function genKeyFactors(P, goals, cards, TEAM, portSide, oppSide, statistics) {
  const factors = [];
  const [h, a] = (P.fulltimeScore || '0-0').split('-').map(Number);
  const portName = TEAM[portSide], oppName = TEAM[oppSide];
  const portIsHome = portSide === 'home';
  const portScore = portIsHome ? h : a, oppScore = portIsHome ? a : h;
  // 1) 比赛走向
  const portWon = (portIsHome && h > a) || (!portIsHome && a > h);
  if (h === a) factors.push('双方势均力敌，比分胶着至终场');
  else if (portWon && Math.abs(h - a) >= 3) factors.push(`${portName}${portIsHome ? '主' : '客'}场火力全开，净胜${Math.abs(h - a)}球`);
  else if (portWon) factors.push(`${portName}${portIsHome ? '主' : '客'}场掌控比赛节奏，取得关键胜利`);
  else factors.push(`${portName}${portIsHome ? '主' : '客'}场发挥不佳，未能拿下比赛`);
  // 2) 得分点
  const tally = {};
  for (const g of goals) if (g.team === portSide) tally[g.player.cn] = (tally[g.player.cn] || 0) + 1;
  const entries = Object.entries(tally);
  const brace = entries.filter(([, c]) => c >= 2).map(([n]) => n);
  if (brace.length) factors.push(`${brace.join('和')}分别梅开二度，表现突出`);
  else if (entries.length) factors.push(`${entries.map(([n]) => n).join('、')}分别为球队建功`);
  if (entries.length >= 3) factors.push(`进攻端多点开花，共${entries.length}名球员取得进球`);
  // 3) 防守/对手
  const loser = h > a ? TEAM.away : h < a ? TEAM.home : null;
  if (loser && Math.abs(h - a) >= 3) factors.push(`${loser}防守漏洞明显，被对手打入${Math.max(h, a)}球`);
  else if (loser) factors.push(`${loser}未能改写比分走势`);
  if (cards.length) factors.push(`全场共出现${cards.filter(c => c.card === 'yellow').length}张黄牌${cards.some(c => c.card === 'red') ? '、' + cards.filter(c => c.card === 'red').length + '张红牌' : ''}`);
  return factors.slice(0, 4);
}

module.exports = { build };
