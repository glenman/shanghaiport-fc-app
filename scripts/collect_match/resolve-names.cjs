#!/usr/bin/env node
// resolve-names.cjs — 球员名解析器: Flashscore 英文/链接 → 中文名（不猜原则）
//
// 数据源: ../player-name-map.json（按赛季组织, 中文名与 players.json 对齐）
// 查找优先级: flashscore_id → slug → display_name → number(限队伍)
// 原则: 四级都查不到 => 返回『待确认：{原名}』, 禁止猜测（11-08 教训: Ma Y.→马宁、Kunimoto→国本裕基）
'use strict';
const fs = require('fs');
const path = require('path');

const MAP_FILE_A = 'player-name-map.json';
const MAP_FILE_B = 'player-name-map-b.json';

// 固定字典: 场馆/赛事/不猜项（值可人工补, key 必须来自 feed 原文）
const FIXED_DICT = {
  venues: {
    'Pudong Football Stadium': { cn: '上汽浦东足球场', city: '上海', note: '2026 冠名"上汽"来自原版报告词典, feed 只给英文名' },
    'Shenzhen Youth Football Training Base': { cn: '深圳青少年足球训练基地', city: '深圳', note: '2026-11-08 中乙第30轮经原版核对' },
    'Jinshan Sports Center': { cn: '金山体育中心', city: '上海', note: '2026-04-05/10 第2/3轮 feed 英文名直译, 但该两场为B队主场, 已统一按"乐动力临港足球综合运动中心"输出' },
    'Ledongli Lingang Football Complex': { cn: '乐动力临港足球综合运动中心', city: '上海', note: '2026-03-22 第1轮 feed 场馆名, 与B队主场同一场地' },
    'Beijing Institute of Technology Stadium': { cn: '北京理工大学体育场', city: '北京', note: '2026-04-14 第4轮, 与原版一致; 懂球帝 field 给"武汉塔子湖"系脏数据' },
    'Taiyuan University Football Stadium - Artificial grass': { cn: '太原学院足球场', city: '太原', note: '2026-04-25 第5轮, 与原版一致' },
    // feed 原文为 key, 逐场补
  },
  competitions: {
    'Chinese Super League': { cn: '中国足球协会超级联赛', short: '中超联赛' },
    'AFC Champions League Elite': { cn: '亚足联冠军精英联赛', short: '亚冠精英联赛' },
    'AFC Champions League Two': { cn: '亚足联冠军联赛二级赛', short: '亚冠二级联赛' },
    'China League Two': { cn: '中国足球协会乙级联赛', short: '中乙联赛' },
    'Chinese FA Cup': { cn: '中国足球协会杯', short: '足协杯' },
    'Chinese Super Cup': { cn: '中国足球协会超级杯', short: '超级杯' },
  },
  // 裁判表: feed 缩写(如 Ma Y.)在联赛内不唯一, 一律输出未知; 全拼音名(如 Ma Teng)或经核实的条目可加
  referees: {
    'Ma Teng': '马腾',  // 2026-11-08 中乙第30轮, feed 全拼音名+原版核对
  },
  no_guess: ['裁判', '场馆冠名', '天气', '温度', '草皮状况'],
};

// team: 'a'=上海海港(默认) | 'b'=上海海港B队
function loadMap(season, team = 'a') {
  const MAP_PATH = path.join(__dirname, '..', team === 'b' ? MAP_FILE_B : MAP_FILE_A);
  const m = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
  const s = m.seasons[season];
  if (!s) throw new Error(`映射表无 ${season} 赛季节点（先用新赛季名单重做海港侧映射: ${MAP_PATH}）`);
  const portTeam = s.port_team_name || '上海海港';
  const idx = { byId: {}, bySlug: {}, byDisplay: {}, byNumber: {} };
  for (const p of s.port_players) {
    const f = p.flashscore || {};
    if (f.id) idx.byId[f.id] = p;
    if (f.slug) idx.bySlug[f.slug] = p;
    for (const dn of f.display_names || []) idx.byDisplay[dn] = p;
    idx.byNumber[p.number] = p;
  }
  // 对手侧: 按队建索引, 避免与海港同号冲突
  const oppIdx = {};
  for (const [team2, list] of Object.entries(s.opponents || {})) {
    if (team2.startsWith('_')) continue;
    oppIdx[team2] = { byId: {}, bySlug: {}, byDisplay: {}, byNumber: {} };
    for (const p of list) {
      const f = p.flashscore || {};
      if (f.id) oppIdx[team2].byId[f.id] = p;
      if (f.slug) oppIdx[team2].bySlug[f.slug] = p;
      for (const dn of f.display_names || []) oppIdx[team2].byDisplay[dn] = p;
      oppIdx[team2].byNumber[p.number] = p;
    }
  }
  return { season, portTeam, headCoach: s.head_coach, port: idx, opponents: oppIdx, fixed: FIXED_DICT, mapPath: MAP_PATH };
}

// ---- 单球员解析 ----
// en: 显示名; slug/id: feed 球员链接; team: '上海海港' 或对手队名; number: 球衣号(可选)
function resolvePlayer(map, { en, slug, id, team, number }) {
  // 1) flashscore id
  if (id) {
    const hit = map.port.byId[id];
    if (hit) return { cn: hit.cn, number: hit.number, source: 'id', side: 'home' };
    for (const [t, idx] of Object.entries(map.opponents)) {
      if (team && t !== team) continue;
      const h = idx.byId[id];
      if (h) return { cn: h.cn, number: h.number, source: 'id', side: 'away', team: t };
    }
  }
  // 2) slug
  if (slug) {
    const hit = map.port.bySlug[slug];
    if (hit) return { cn: hit.cn, number: hit.number, source: 'slug', side: 'home' };
    for (const [t, idx] of Object.entries(map.opponents)) {
      if (team && t !== team) continue;
      const h = idx.bySlug[slug];
      if (h) return { cn: h.cn, number: h.number, source: 'slug', side: 'away', team: t };
    }
  }
  // 3) display name
  if (en) {
    const hit = map.port.byDisplay[en];
    if (hit) return { cn: hit.cn, number: hit.number, source: 'display', side: 'home' };
    for (const [t, idx] of Object.entries(map.opponents)) {
      if (team && t !== team) continue;
      if (idx.byDisplay[en]) return { cn: idx.byDisplay[en].cn, number: idx.byDisplay[en].number, source: 'display', side: 'away', team: t };
    }
  }
  // 4) number 兜底（必须带 team 才用）
  if (number !== undefined && number !== null && team) {
    if (team === map.portTeam && map.port.byNumber[number]) {
      const h = map.port.byNumber[number];
      return { cn: h.cn, number, source: 'number', side: 'home' };
    }
    if (map.opponents[team] && map.opponents[team].byNumber[number]) {
      const h = map.opponents[team].byNumber[number];
      return { cn: h.cn, number, source: 'number', side: 'away', team };
    }
  }
  // 不猜: 待确认
  return { cn: `待确认：${en || slug || id || ('#' + number)}`, number: number ?? null, source: 'none', side: team === map.portTeam ? 'home' : 'away' };
}

// ---- 教练/场馆/赛事/裁判 ----
function resolveCoach(map, en, team) {
  if (team === map.portTeam && map.headCoach) {
    for (const dn of map.headCoach.flashscore.display_names) if (dn === en) return map.headCoach.cn;
    return { unknown: en };
  }
  return { unknown: en }; // 对手教练不在表内, 不猜（由 config 提供人工核实值）
}
function resolveVenue(en) { return FIXED_DICT.venues[en] || { cn: '未知', note: '场馆未在字典, 待补充' }; }
function resolveCompetition(en) { return FIXED_DICT.competitions[en] || { cn: '未知' }; }
// 裁判: 一律不猜
function resolveReferee(refAbbr) {
  if (!refAbbr) return '未知';
  return FIXED_DICT.referees[refAbbr] || '未知';
}

module.exports = { loadMap, resolvePlayer, resolveCoach, resolveVenue, resolveCompetition, resolveReferee, FIXED_DICT };
