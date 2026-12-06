#!/usr/bin/env node
// build-report-b-dqd.cjs — 上海海港B队赛事报告生成器（纯懂球帝单源）
//
// 输入: schedule_b.json 单场条目 + DQD detail(api/data/detail/match/{id}) + overview(api/data/overview/match/{id})
// 输出: { report, warnings, audit }  —— report 结构对齐 public/data/team-b/2026-11-08-中乙-第30轮.json
//
// 分工原则（用户确认）:
//   - 城市/场地/教练/上座 取自 schedule_b.json（本站维护的赛程表）
//   - 其余（比分/半场/事件/阵容/统计/裁判/天气）全部取自懂球帝，不引入第二数据源
//   - 懂球帝无此字段（阵型/队长/替补位置）=> 输出"未知"，不猜
'use strict';

const COMPETITION = '中国足球协会乙级联赛';
const PORT_HOME_VENUE = '乐动力临港足球综合运动中心';   // B队主场固定场地
const STAT_ORDER = ['进球', '控球率', '进攻', '危险进攻', '射正', '射偏', '角球', '点球', '黄牌', '红牌'];
const POS_CODE = { GK: '门将', D1: '后卫', D2: '后卫', D3: '后卫', D4: '后卫', DM: '中场', M: '中场', AM: '中场', A: '前锋', F: '前锋', ST: '前锋' };
// 懂球帝"暂无信息"占位符
const EMPTY = v => {
  const s = String(v == null ? '' : v).trim();
  return !s || /^(暂无信息|未提供|暂无)$/.test(s);
};
const cleanName = p => String(p || '').replace(/\(U21\)/g, '').trim();

// "45+2" -> 45.02, 用于排序/半场判定
function toMin(str) {
  const m = String(str).match(/^(\d+)(?:\+(\d+))?/);
  if (!m) return { minute: 999, extra: 0, key: 99999 };
  const minute = Number(m[1]);
  const extra = m[2] ? Number(m[2]) : 0;
  return { minute, extra, key: minute * 100 + extra };
}

function buildReportBFromDqd({ schedule, detail, overview }) {
  const warnings = [];
  const ms = detail.matchSample || {};
  const mf = detail.matchFormation || {};
  const homeName = schedule.homeTeam;
  const awayName = schedule.awayTeam;
  const portSide = homeName === '上海海港富盛经开' || /上海海港/.test(homeName) ? 'home' : 'away';
  const nameOf = { home: homeName, away: awayName };

  // ---- 1) 主客场方向: 以比分对齐为准（DQD 的 team_A 恒为主队, 但仍做校验） ----
  const scoreAB = `${Number(ms.fs_A)}-${Number(ms.fs_B)}`;
  const scoreBA = `${Number(ms.fs_B)}-${Number(ms.fs_A)}`;
  let aSide, bSide;
  if (scoreAB === schedule.result) { aSide = 'home'; bSide = 'away'; }
  else if (scoreBA === schedule.result) { aSide = 'away'; bSide = 'home'; warnings.push(`DQD 主客方向与赛程相反(${ms.team_A_name} vs ${ms.team_B_name}), 已按比分对齐`); }
  else {
    aSide = 'home';
    bSide = 'away';
    warnings.push(`DQD 比分 ${scoreAB} 与赛程比分 ${schedule.result} 不一致 —— 按 team_A=主队处理，请人工核`);
  }
  const sideOfDqd = { team_A: aSide, team_B: bSide };
  const dqdTeam = { home: sideOfDqd.team_A === 'home' ? mf.team_A : mf.team_B, away: sideOfDqd.team_B === 'away' ? mf.team_B : mf.team_A };

  // ---- 2) 事件归集（按主客侧归一化） ----
  // code: G 进球 / PG 点球 / OG 乌龙 / AS 助攻 / YC 黄 / Y2C 两黄一红 / RC 红 / SI 上 / SO 下 / VAR 取消
  const evs = [];
  let seq = 0;
  for (const [minuteStr, v] of Object.entries((overview || {}).events || {})) {
    for (const [k, dqdSide] of [['teamAEvents', 'team_A'], ['teamBEvents', 'team_B']]) {
      for (const e of (v[k] || [])) {
        const t = toMin(minuteStr);
        evs.push({
          side: sideOfDqd[dqdSide], code: e.code, person: cleanName(e.person),
          minute: t.minute, extra: t.extra, key: t.key, seq: seq++, reason: e.reason || '',
        });
      }
    }
  }
  evs.sort((x, y) => x.key - y.key || x.seq - y.seq);

  const scoreOfSide = { home: aSide === 'home' ? Number(ms.fs_A) : Number(ms.fs_B), away: aSide === 'away' ? Number(ms.fs_A) : Number(ms.fs_B) };
  const htOfSide = { home: aSide === 'home' ? Number(ms.hts_A) : Number(ms.hts_B), away: aSide === 'away' ? Number(ms.hts_A) : Number(ms.hts_B) };

  // 累计进球生成 highlights（可带 VAR 过滤重算）
  function collectGoals(useVarFilter) {
    const varKeys = new Set(evs.filter(e => e.code === 'VAR').map(e => `${e.side}|${e.key}`));
    const goals = [];
    let run = { home: 0, away: 0 };
    let pending = null;
    for (const e of evs) {
      if (e.code === 'G' || e.code === 'PG' || e.code === 'OG') {
        if (useVarFilter && varKeys.has(`${e.side}|${e.key}`)) { pending = null; continue; }
        run[e.side] += 1;
        const g = {
          time: `${e.minute}'` , minute: e.minute, extra: e.extra, side: e.side, key: e.key, seq: e.seq,
          player: e.person, assist: null, ownGoal: e.code === 'OG', penalty: e.code === 'PG',
          score: { home: run.home, away: run.away },
        };
        goals.push(g);
        pending = g;
      } else if (e.code === 'AS' && pending && pending.side === e.side && pending.key === e.key) {
        pending.assist = e.person;
        pending = null;
      }
    }
    return goals;
  }
  let goals = collectGoals(false);
  let gCount = { home: goals.filter(g => g.side === 'home').length, away: goals.filter(g => g.side === 'away').length };
  if (gCount.home !== scoreOfSide.home || gCount.away !== scoreOfSide.away) {
    const g2 = collectGoals(true);
    const c2 = { home: g2.filter(g => g.side === 'home').length, away: g2.filter(g => g.side === 'away').length };
    if (c2.home === scoreOfSide.home && c2.away === scoreOfSide.away) {
      goals = g2; gCount = c2;
      warnings.push('进球事件与比分不一致, 已按 VAR 事件剔除被取消进球后对齐');
    } else {
      warnings.push(`进球事件 ${gCount.home}-${gCount.away} 与比分 ${scoreOfSide.home}-${scoreOfSide.away} 不一致（VAR 过滤后仍不符），人工核`);
    }
  }

  // 换人: 同侧同分钟 SI 与 SO 按出现顺序配对
  const subs = [];
  for (const side of ['home', 'away']) {
    const byKey = {};
    for (const e of evs) {
      if (e.side !== side || (e.code !== 'SI' && e.code !== 'SO')) continue;
      (byKey[e.key] = byKey[e.key] || { in: [], out: [], key: e.key, minute: e.minute, extra: e.extra, seq: e.seq }).in;
      if (e.code === 'SI') byKey[e.key].in.push(e); else byKey[e.key].out.push(e);
    }
    for (const g of Object.values(byKey)) {
      const n = Math.min(g.in.length, g.out.length);
      for (let i = 0; i < n; i++) subs.push({ side, playerIn: g.in[i].person, playerOut: g.out[i].person, minute: g.minute, extra: g.extra, key: g.key, seq: g.in[i].seq });
      if (g.in.length !== g.out.length) warnings.push(`${side} ${g.minute}' 换上/换下人数不等(${g.in.length}/${g.out.length})，按较少者配对`);
    }
  }

  // 红黄牌
  const cards = [];
  for (const e of evs) {
    if (e.code === 'YC') cards.push({ side: e.side, player: e.person, kind: 'yellow', key: e.key, minute: e.minute, extra: e.extra, seq: e.seq, secondYellow: false });
    else if (e.code === 'Y2C') cards.push({ side: e.side, player: e.person, kind: 'red', key: e.key, minute: e.minute, extra: e.extra, seq: e.seq, secondYellow: true });
    else if (e.code === 'RC') cards.push({ side: e.side, player: e.person, kind: 'red', key: e.key, minute: e.minute, extra: e.extra, seq: e.seq, secondYellow: false });
  }
  const varCodes = evs.filter(e => e.code === 'VAR');

  // 球员累计
  const playerAgg = { home: {}, away: {} };
  const agg = (side, name) => {
    const k = `${side}|${name}`;
    if (!playerAgg[side][k]) playerAgg[side][k] = { goals: 0, assists: 0, yellowCards: 0, redCards: 0 };
    return playerAgg[side][k];
  };
  for (const g of goals) {
    if (g.ownGoal) continue;   // 乌龙球不计入任何球员进球/助攻（DQD 把 OG 挂在受益队事件里, 球员属于对手）
    agg(g.side, g.player).goals += 1;
    if (g.assist) agg(g.side, g.assist).assists += 1;
  }
  for (const c of cards) {
    const a = agg(c.side, c.player);
    if (c.kind === 'yellow') a.yellowCards += 1;
    else { a.redCards += 1; if (c.secondYellow) a.yellowCards += 1; }
  }
  const agget = (side, name) => playerAgg[side][`${side}|${name}`] || { goals: 0, assists: 0, yellowCards: 0, redCards: 0 };

  // ---- 3) lineups（DQD 阵容 11+替补, 位置码 DQD 仅首发有） ----
  const subbedOutAt = {};
  for (const s of subs) subbedOutAt[`${s.side}|${s.playerOut}`] = s.minute;
  const lineup = { home: null, away: null };
  for (const side of ['home', 'away']) {
    const t = dqdTeam[side] || {};
    const players = (t.lineups || []).map(p => {
      const name = cleanName(p.person);
      const a = agget(side, name);
      const outAt = subbedOutAt[`${side}|${name}`];
      return {
        number: Number(p.shirtnumber),
        name,
        position: POS_CODE[p.position_x] || '未知',
        nationality: '中国',
        minutes: outAt !== undefined ? outAt : 90,
        goals: a.goals,
        assists: a.assists,
        yellowCards: a.yellowCards,
        redCards: a.redCards,
      };
    });
    const substitutes = (t.sub || []).map(p => {
      const name = cleanName(p.person);
      const a = agget(side, name);
      const inSub = subs.find(s => s.side === side && s.playerIn === name);
      const o = {
        number: Number(p.shirtnumber),
        name,
        position: POS_CODE[p.position_x] || '未知',
        nationality: '中国',
      };
      if (a.goals || a.assists) { o.goals = a.goals; o.assists = a.assists; }
      if (a.yellowCards || a.redCards) { o.yellowCards = a.yellowCards; o.redCards = a.redCards; }
      if (inSub) { o.substitutedAt = inSub.minute; o.substitutedFor = inSub.playerOut; }
      return o;
    });
    const manager = side === 'home' ? schedule.home_coach : schedule.away_coach;
    lineup[side] = {
      name: nameOf[side],
      formation: '未知',      // 懂球帝不提供阵型, 位置码推导不可靠(实测出现 6-3-1), 不猜
      manager: manager || '未知',
      captain: '未知',        // 懂球帝无队长标识
      players,
      substitutes,
    };
    if (players.length !== 11) warnings.push(`${side} 首发 ${players.length} 人 ≠ 11`);
    if (!manager) warnings.push(`${side} 教练在 schedule_b 中缺失`);
    for (const p of players) if (p.position === '未知') warnings.push(`${side} #${p.number} ${p.name} 位置码缺失`);
  }

  // ---- 4) statistics（模板固定 10 项, 缺项写"未知"并告警） ----
  const statMap = {};
  for (const s of ((overview || {}).statistics || {}).list || []) {
    const A = (s.team_A || {}).value, B = (s.team_B || {}).value;
    const v = { [aSide]: A, [bSide]: B };
    statMap[s.type] = v;
  }
  // 射偏: DQD 个别场次不单列, 用 射门-射正-被封堵 推算（同源字段算术, 不引入外部数据）
  if (!statMap['射偏'] && statMap['射门'] && statMap['射正']) {
    const blk = statMap['被封堵'];
    const calc = k => String(Number(statMap['射门'][k]) - Number(statMap['射正'][k]) - (blk ? Number(blk[k]) : 0));
    statMap['射偏'] = { home: calc('home'), away: calc('away') };
    warnings.push(`statistics 缺「射偏」, 已按 射门-射正-被封堵 推算(${statMap['射偏'].home}/${statMap['射偏'].away})`);
  }
  const pgCount = { home: evs.filter(e => e.code === 'PG' && e.side === 'home').length, away: evs.filter(e => e.code === 'PG' && e.side === 'away').length };
  // 红黄牌以事件流为准（DQD statistics 偶有滞后: 第6轮客队 3 张黄牌只统计 2 张）,
  // 事件流同时驱动 highlights 与球员 yellowCards/redCards, 取它才能保证报告内部自洽
  const cardCount = side => ({
    yellow: cards.filter(c => c.side === side && c.kind === 'yellow').length,
    red: cards.filter(c => c.side === side && c.kind === 'red').length,
  });
  const statistics = STAT_ORDER.map(name => {
    let h, a;
    if (name === '进球') { h = scoreOfSide.home; a = scoreOfSide.away; }
    else if (name === '点球') { h = pgCount.home; a = pgCount.away; }
    else if (name === '黄牌') { const c = cardCount('home'); const d = cardCount('away'); h = c.yellow; a = d.yellow; }
    else if (name === '红牌') { const c = cardCount('home'); const d = cardCount('away'); h = c.red; a = d.red; }
    else if (statMap[name]) {
      h = statMap[name].home; a = statMap[name].away;
      if (name === '控球率') { h = `${h}%`; a = `${a}%`; }
    } else { h = '未知'; a = '未知'; warnings.push(`statistics 缺项「${name}」`); }
    return { name, home: String(h), away: String(a) };
  });
  const goalsStat = statistics.find(s => s.name === '进球');
  if (Number(goalsStat.home) !== scoreOfSide.home || Number(goalsStat.away) !== scoreOfSide.away)
    warnings.push(`statistics.进球 ${goalsStat.home}-${goalsStat.away} ≠ 比分 ${scoreOfSide.home}-${scoreOfSide.away}`);
  for (const [name, key] of [['黄牌', 'yellow'], ['红牌', 'red']]) {
    const dqdStat = statMap[name];
    if (!dqdStat) continue;
    const ev = { home: cardCount('home')[key], away: cardCount('away')[key] };
    if (Number(dqdStat.home) !== ev.home || Number(dqdStat.away) !== ev.away)
      warnings.push(`${name} 事件流 ${ev.home}-${ev.away} 与 DQD 统计 ${dqdStat.home}-${dqdStat.away} 不一致, 报告采用事件流`);
  }

  // ---- 5) highlights（进球/换人/红黄牌, 时间序） ----
  const highlights = [];
  for (const g of goals) {
    const teamName = nameOf[g.side];
    const scoreStr = `${g.score.home}-${g.score.away}`;
    const lead = g.score.home === g.score.away ? '扳平比分'
      : (g.score.home > g.score.away ? `${nameOf.home}${scoreStr}领先` : `${nameOf.away}${scoreStr}领先`);
    let desc;
    if (g.ownGoal) desc = `${nameOf[g.side === 'home' ? 'away' : 'home']}${g.player}乌龙球，${lead}`;
    else if (g.penalty) desc = `${teamName}${g.player}点球破门${g.assist ? `，${g.assist}助攻` : ''}，${lead}`;
    else desc = `${teamName}${g.player}进球${g.assist ? `，${g.assist}助攻` : ''}，${lead}`;
    const h = { time: `${g.minute}'`, description: desc, type: 'goal', team: g.side, player: g.player };
    if (g.assist) h.player2 = g.assist;
    highlights.push({ ...h, _k: g.key, _s: g.seq, _p: 0 });
  }
  for (const s of subs) {
    highlights.push({
      time: `${s.minute}'`,
      description: `${nameOf[s.side]}换人：${s.playerIn}替补登场，换下${s.playerOut}`,
      type: 'substitution', team: s.side, playerIn: s.playerIn, playerOut: s.playerOut,
      _k: s.key, _s: s.seq, _p: 1,
    });
  }
  for (const c of cards) {
    highlights.push({
      time: `${c.minute}'`,
      description: `${nameOf[c.side]}球员${c.player}领到${c.kind === 'yellow' ? '黄牌' : (c.secondYellow ? '红牌（两黄变一红）' : '红牌')}`,
      type: c.kind === 'yellow' ? 'yellow_card' : 'red_card', team: c.side, player: c.player,
      _k: c.key, _s: c.seq, _p: 2,
    });
  }
  highlights.sort((x, y) => x._k - y._k || x._p - y._p || x._s - y._s);
  for (const h of highlights) { delete h._k; delete h._s; delete h._p; }

  // ---- 6) match 元信息（城市/场地/教练/上座取 schedule_b; 裁判/天气取 DQD） ----
  const venue = portSide === 'home'
    ? PORT_HOME_VENUE
    : (schedule.venue && /场|馆|中心|基地/.test(schedule.venue) && schedule.venue !== schedule.city ? schedule.venue : '未知');
  const referee = !EMPTY(mf.referee) ? mf.referee
    : (!EMPTY(schedule.referee) && schedule.referee !== '未知' && schedule.referee !== '未提供' ? schedule.referee : '未知');
  const weatherParts = [mf.weather, mf.temperature].filter(v => !EMPTY(v));
  const weather = weatherParts.length ? weatherParts.join(' ') : '未知';

  const report = {
    match: {
      id: Number(schedule.id),
      round: schedule.round,
      competition: COMPETITION,
      date: schedule.date,
      time: schedule.time,
      homeTeam: homeName,
      awayTeam: awayName,
      venue,
      city: schedule.city,
      result: `${scoreOfSide.home}-${scoreOfSide.away}`,
      status: '已结束',
      attendance: schedule.attendance == null ? null : schedule.attendance,
      referee,
      weather,
    },
    summary: '',
    highlights,
    lineups: lineup,
    statistics,
    keyFactors: [],
  };

  // ---- 7) summary / keyFactors（只陈述 DQD 事实, 不做无据推断） ----
  const st = n => statistics.find(s => s.name === n);
  const goalText = goals.length
    ? goals.map(g => `第${g.time.replace("'", '')}分钟，${g.ownGoal
      ? `${nameOf[g.side === 'home' ? 'away' : 'home']}${g.player}乌龙球`
      : `${nameOf[g.side]}${g.player}${g.penalty ? '点球破门' : '破门'}${g.assist ? `（${g.assist}助攻）` : ''}`}`).join('；')
    : '双方全场均无进球';
  report.summary = `${schedule.date}，${COMPETITION}${schedule.round}，${homeName}主场对阵${awayName}。`
    + `半场比分 ${htOfSide.home}-${htOfSide.away}。${goalText}。`
    + `最终 ${homeName}${scoreOfSide.home}-${scoreOfSide.away}${awayName}，`
    + `控球率 ${st('控球率').home}/${st('控球率').away}，射正 ${st('射正').home}/${st('射正').away}，角球 ${st('角球').home}/${st('角球').away}。`;

  const resultWord = scoreOfSide.home > scoreOfSide.away ? `${homeName}取胜`
    : scoreOfSide.home < scoreOfSide.away ? `${awayName}取胜` : '双方战平';
  const kf = [];
  if (goals.length) {
    const g0 = goals[0];
    const who = g0.ownGoal ? `${nameOf[g0.side === 'home' ? 'away' : 'home']}${g0.player}乌龙球` : `${nameOf[g0.side]}${g0.player}${g0.penalty ? '点球破门' : '首开纪录'}${g0.assist ? `（${g0.assist}助攻）` : ''}`;
    kf.push(`第${g0.minute}分钟${who}`);
  } else kf.push('全场无进球，双方互交白卷');
  const shotH = Number(st('射正').home), shotA = Number(st('射正').away);
  const cmpParts = [];
  if (st('射正').home !== '未知') cmpParts.push(`射正 ${st('射正').home}/${st('射正').away}`);
  if (st('危险进攻').home !== '未知') cmpParts.push(`危险进攻 ${st('危险进攻').home}/${st('危险进攻').away}`);
  if (cmpParts.length) {
    const shotCmp = shotH === shotA ? '双方射正持平' : `${nameOf[shotH > shotA ? 'home' : 'away']}射正更多`;
    kf.push(`${cmpParts.join('、')}，${st('射正').home === '未知' ? '' : shotCmp}`.replace(/，$/, ''));
  }
  kf.push(`最终 ${homeName}${scoreOfSide.home}-${scoreOfSide.away}${awayName}，${resultWord}`);
  report.keyFactors = kf;

  // ---- 8) 自检（不进报告, 供 runner 汇总） ----
  const halfHome = goals.filter(g => g.side === 'home' && (g.minute < 45 || (g.minute === 45 && g.extra <= 15))).length;
  const halfAway = goals.filter(g => g.side === 'away' && (g.minute < 45 || (g.minute === 45 && g.extra <= 15))).length;
  if (halfHome !== htOfSide.home || halfAway !== htOfSide.away)
    warnings.push(`上半场进球 ${halfHome}-${halfAway} ≠ 半场比分 ${htOfSide.home}-${htOfSide.away}`);
  const statMissing = statistics.filter(s => s.home === '未知' || s.away === '未知').map(s => s.name);
  const audit = {
    dqdMatchId: String(ms.match_id || ''),
    result: report.match.result,
    goals: goals.length,
    subs: { home: subs.filter(s => s.side === 'home').length, away: subs.filter(s => s.side === 'away').length },
    cards: { home: cards.filter(c => c.side === 'home').length, away: cards.filter(c => c.side === 'away').length },
    starters: { home: lineup.home.players.length, away: lineup.away.players.length },
    bench: { home: lineup.home.substitutes.length, away: lineup.away.substitutes.length },
    statMissing,
    statCount: statistics.length,
    referee, weather, venue,
    unknownFields: [
      lineup.home.formation === '未知' ? 'formation' : null,
      lineup.home.captain === '未知' ? 'captain' : null,
      referee === '未知' ? 'referee' : null,
      weather === '未知' ? 'weather' : null,
      venue === '未知' ? 'venue' : null,
    ].filter(Boolean),
    warnings,
  };
  return { report, warnings, audit };
}

module.exports = { buildReportBFromDqd, STAT_ORDER, POS_CODE };

if (require.main === module) {
  console.log('用法: 由 run-b-dqd.cjs 调用（需要 schedule + detail + overview）');
}
