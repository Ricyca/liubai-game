'use strict';
/**
 * 《留白》规则引擎（服务端）
 * 纯函数式地修改 game 对象；所有公开操作在非法输入时抛出 GameError。
 * 设计案未明说之处见 README「电子版规则裁定」。
 */
const D = require('./data');

class GameError extends Error {}
function bad(msg) { throw new GameError(msg); }

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ───────────────────────── 基础访问器 ───────────────────────── */

function playerOf(g, pid) {
  const p = g.players.find(x => x.id === pid);
  if (!p) bad('你不在这一局里。');
  return p;
}

function log(g, text, kind = 'info', to = null) {
  g.log.push({ id: g.logSeq++, text, kind, to, at: Date.now() });
  if (g.log.length > 500) g.log.splice(0, g.log.length - 500);
}

const used = (g, pid, key) => !!(g.rs.used[pid] && g.rs.used[pid][key]);
const markUsed = (g, pid, key) => { g.rs.used[pid][key] = true; };

function aiTotal(g) {
  return D.DOMAINS.reduce((s, d) => s + g.ai[d], 0);
}

function addHumanity(g, p, n) {
  p.humanity = Math.max(0, Math.min(6, p.humanity + n));
}
function addRelations(g, p, n) {
  p.relations = Math.max(0, Math.min(5, p.relations + n));
}
function addFlavor(g, p, n) {
  p.flavor += n;
}
function chgConc(g, delta) {
  g.concentration = Math.max(0, Math.min(10, g.concentration + delta));
  return g.concentration;
}

/** 增加 AI。返回实际增加量。护栏抵消一次任意数值的增加；淹没/冻结/已满时不生效。 */
function addAI(g, domain, n) {
  if (n <= 0) return 0;
  if (g.flooded[domain]) return 0;
  if (g.ai[domain] >= 5) return 0;
  if (g.rs.aiFrozen) return 0;
  if (g.guards[domain] > 0) {
    g.guards[domain] = 0;
    log(g, `  🛡 护栏抵消了「${D.DOMAIN_NAMES[domain]}」的 +${n} AI。`, 'good');
    return 0;
  }
  const before = g.ai[domain];
  g.ai[domain] = Math.min(5, before + n);
  return g.ai[domain] - before;
}
/** 减少 AI。淹没领域不可逆，跳过。 */
function reduceAI(g, domain, n) {
  if (g.flooded[domain]) return 0;
  const before = g.ai[domain];
  g.ai[domain] = Math.max(0, before - n);
  return before - g.ai[domain];
}

function hasSelfDone(g, p, domain) {
  return p.tasks.some(t => t.done && t.doneMode === 'self' && D.TASK_BY_ID[t.cardId].domain === domain);
}
function hasAIDone(g, p, domain) {
  return p.tasks.some(t => t.done && t.doneMode === 'ai' && D.TASK_BY_ID[t.cardId].domain === domain);
}

function newTaskInstance(g, cardId) {
  return { uid: 'u' + (g.uidSeq++), cardId, progress: 0, done: false, doneMode: null };
}

function drawTask(g) {
  if (g.decks.tasks.length === 0) {
    if (!g.decks.taskDiscard || g.decks.taskDiscard.length === 0) return null;
    g.decks.tasks = shuffle(g.decks.taskDiscard);
    g.decks.taskDiscard = [];
  }
  return g.decks.tasks.shift() || null;
}

/* ───────────────────────── 开局 / 择题 ───────────────────────── */

function freshRoundState(g) {
  const rs = {
    eventId: null, eventDone: false, vote: null, decision: null,
    tideId: null, aiFrozen: false, peekTide: null, shouhuPeeked: false,
    actions: {}, used: {}, turnSeat: null, actionPenalty: 0,
  };
  for (const p of g.players) {
    rs.actions[p.id] = 0;
    rs.used[p.id] = {};
  }
  return rs;
}

function createGame(players, opts = {}) {
  const n = players.length;
  if (n < 3 || n > 5) bad('需要 3—5 名玩家。');
  if (new Set(players.map(p => p.roleId)).size !== n) bad('角色不能重复。');
  for (const p of players) if (!D.ROLE_BY_ID[p.roleId]) bad('有玩家还没有选角色。');

  const g = {
    round: 1,
    roundsTotal: opts.rounds === 4 ? 4 : 6,
    firstSeat: 0,
    phase: 'draft',
    concentration: 7 + (n === 3 ? 1 : 0),
    ai: { career: 1, relation: 0, creation: 0, public: 1 },
    flooded: { career: false, relation: false, creation: false, public: false },
    guards: { career: 0, relation: 0, creation: 0, public: 0 },
    platform: (D.PLATFORM_BY_ID[opts.platform] ? opts.platform : D.PLATFORMS[Math.floor(Math.random() * D.PLATFORMS.length)].id),
    players: [],
    decks: {
      tasks: shuffle(D.TASKS.map(t => t.id)),
      taskDiscard: [],
      events: shuffle(D.EVENTS.map(e => e.id)),
      tides: shuffle(D.TIDES.map(t => t.id)),
      backlashes: shuffle(D.BACKLASHES.map(b => b.id)),
      backlashDiscard: [],
    },
    uidSeq: 1,
    logSeq: 1,
    log: [],
    rs: null,
    result: null,
    winter: false,
    nextRoundPenalty: 0,
    startedAt: Date.now(),
  };

  const lines = shuffle(D.BOTTOMLINES.map(b => b.id));
  for (let i = 0; i < n; i++) {
    const rp = players[i];
    const p = {
      id: rp.id, name: rp.name, seat: i, roleId: rp.roleId,
      humanity: 6, relations: 1, flavor: 0, blank: 0,
      bottomLine: lines[i], violated: false, hollow: false, tasks: [],
    };
    for (let k = 0; k < 4; k++) p.tasks.push(newTaskInstance(g, g.decks.tasks.shift()));
    g.players.push(p);
  }
  g.rs = freshRoundState(g);
  g.rs.draftDone = {};

  log(g, `开局：${n} 位玩家就座，人类浓度 ${g.concentration}，AI 潮为事业 ${g.ai.career}、公共 ${g.ai.public}。`, 'info');
  log(g, `本局 AI 平台是 ${D.PLATFORM_BY_ID[g.platform].name}（${D.PLATFORM_BY_ID[g.platform].tag}）：${D.PLATFORM_BY_ID[g.platform].lure} 代价：${D.PLATFORM_BY_ID[g.platform].cost}`, 'platform');
  log(g, `每人抽到 4 张人生任务，请各自留下 3 张作为「人生清单」。`, 'info');
  return g;
}

function draftDiscard(g, pid, uid) {
  if (g.phase !== 'draft') bad('现在不是择题阶段。');
  const p = playerOf(g, pid);
  if (p.tasks.length !== 4) bad('你已经选定人生清单了。');
  const i = p.tasks.findIndex(t => t.uid === uid);
  if (i < 0) bad('没有找到这张任务卡。');
  const [removed] = p.tasks.splice(i, 1);
  g.decks.tasks.push(removed.cardId);
  log(g, `${p.name} 已择定人生清单。`, 'info');
  if (g.players.every(x => x.tasks.length === 3)) beginRound(g);
  return { ok: true };
}

/* ───────────────────────── 每轮开始 ───────────────────────── */

function beginRound(g) {
  const penalty = g.nextRoundPenalty || 0;
  g.rs = freshRoundState(g);
  g.rs.actionPenalty = penalty;
  g.nextRoundPenalty = 0;
  g.phase = 'event';

  log(g, `━━━ 第 ${g.round} / ${g.roundsTotal} 轮 ━━━`, 'round');
  if (penalty) log(g, `「AI 客服」的余波：所有人本轮 -1 行动。`, 'info');

  if (g.platform === 'quanmin') {
    for (const p of g.players) addRelations(g, p, 1);
    log(g, '「全民」开源平台：所有玩家 +1 关系。', 'platform');
  }
  for (const p of g.players) {
    if (p.roleId === 'zhouming' && g.decks.tides[0]) {
      const t = D.TIDE_BY_ID[g.decks.tides[0]];
      log(g, `〔提问〕下一张潮汐是《${t.title}》：${t.domains.map(d => D.DOMAIN_NAMES[d]).join('、')} 各 +1 AI。`, 'private', p.id);
    }
  }
  for (const p of g.players) g.rs.actions[p.id] = Math.max(0, (p.hollow ? 1 : 2) - penalty);

  drawEvent(g);
}

/* ───────────────────────── 时代事件 ───────────────────────── */

function drawEvent(g) {
  let id = g.decks.events.shift();
  if (!id) {
    g.decks.events = shuffle(D.EVENTS.map(e => e.id));
    id = g.decks.events.shift();
  }
  const ev = D.EVENT_BY_ID[id];
  g.rs.eventId = id;
  log(g, `翻开事件卡《${ev.title}》${ev.kind === 'public' ? '（公共事件 · 全桌投票）' : '（日常事件）'}：${ev.scene}`, 'event');

  if (ev.kind === 'public') {
    g.rs.vote = { cardId: id, votes: {}, useAI: {}, stage: 'open', decider: null, counts: null, chosen: null };
    log(g, '公共事件进入全桌投票。读完 A / B 两个方案，每人投一票（同时亮牌）。', 'info');
    return;
  }

  switch (id) {
    case 'ev07': startDecision(g, 'ev07', g.players.map(p => p.id)); break;
    case 'ev08':
      if (aiTotal(g) >= 12) {
        log(g, `AI 总值 ${aiTotal(g)} ≥ 12 → 抽 1 张反噬卡。`, 'danger');
        const bid = drawBacklash(g);
        const b = D.BACKLASH_BY_ID[bid];
        log(g, `反噬《${b.title}》：${b.text} ${b.effect}`, 'danger');
        applyBacklash(g, bid);
      } else {
        for (const p of g.players) addRelations(g, p, 1);
        log(g, `AI 总值 ${aiTotal(g)} < 12 → 所有玩家 +1 关系。`, 'info');
      }
      finishEvent(g); break;
    case 'ev09': {
      for (const p of g.players) {
        if (hasSelfDone(g, p, 'relation')) { addHumanity(g, p, 1); log(g, `  ${p.name} 亲手维系过关系 → 人性 +1（${p.humanity}）。`, 'human'); }
        else { addHumanity(g, p, -1); log(g, `  ${p.name} 没有亲手维系过关系 → 人性 -1（${p.humanity}）。`, 'danger'); }
      }
      finishEvent(g); break;
    }
    case 'ev10': startDecision(g, 'ev10', g.players.map(p => p.id)); break;
    case 'ev11': {
      addAI(g, 'creation', 1);
      for (const p of g.players) {
        if (hasSelfDone(g, p, 'creation')) { addFlavor(g, p, 1); log(g, `  ${p.name} 亲手做过创作 → 人味 +1。`, 'human'); }
      }
      log(g, `《祖母的菜谱》：创作 AI +1。`, 'event');
      finishEvent(g); break;
    }
    case 'ev12': startDecision(g, 'ev12', g.players.map(p => p.id)); break;
    case 'ev13': startDecision(g, 'ev13', g.players.map(p => p.id)); break;
    case 'ev14': {
      addAI(g, 'relation', 1);
      log(g, `《养老院的探视日》：关系 AI +1。由首玩家指定一名玩家 +1 人性。`, 'event');
      startDecision(g, 'ev14', [g.players[g.firstSeat].id]);
      break;
    }
    case 'ev15': {
      addAI(g, 'public', 1);
      for (const p of g.players) {
        if (hasSelfDone(g, p, 'public')) { addFlavor(g, p, 1); log(g, `  ${p.name} 为公共事务亲自出过力 → 人味 +1。`, 'human'); }
        else { addFlavor(g, p, -1); log(g, `  ${p.name} 没有为公共事务亲自出过力 → 人味 -1。`, 'danger'); }
      }
      log(g, `《热搜第一》：公共 AI +1。`, 'event');
      finishEvent(g); break;
    }
    case 'ev16': {
      for (const p of g.players) addFlavor(g, p, 1);
      reduceAI(g, 'creation', 1);
      log(g, `《手写招牌》：所有玩家 +1 人味；创作 AI -1。`, 'event');
      finishEvent(g); break;
    }
    case 'ev17': startDecision(g, 'ev17', g.players.map(p => p.id)); break;
    case 'ev18': {
      addAI(g, 'relation', 1);
      for (const p of g.players) addHumanity(g, p, -1);
      chgConc(g, 1);
      log(g, `《数字遗产》：关系 AI +1；所有玩家 -1 人性；人类浓度 +1 → ${g.concentration}。`, 'event');
      finishEvent(g); break;
    }
    case 'ev19': {
      addAI(g, 'public', 1);
      for (const p of g.players) {
        if (hasSelfDone(g, p, 'public')) { addRelations(g, p, 1); log(g, `  ${p.name} 亲自完成过公共任务 → 关系 +1。`, 'human'); }
      }
      log(g, `《校园讲座》：公共 AI +1。`, 'event');
      finishEvent(g); break;
    }
    case 'ev20': {
      for (const d of D.DOMAINS) reduceAI(g, d, 1);
      for (const p of g.players) addRelations(g, p, 1);
      const low = Math.min(...g.players.map(p => p.humanity));
      for (const p of g.players) if (p.humanity === low) { addHumanity(g, p, 1); log(g, `  ${p.name} 是人性最低者 → 人性 +1（${p.humanity}）。`, 'human'); }
      log(g, `《暴雨夜》：所有领域 AI -1；所有玩家 +1 关系。`, 'event');
      finishEvent(g); break;
    }
    case 'ev21': startDecision(g, 'ev21', g.players.map(p => p.id)); break;
    case 'ev22': {
      addAI(g, 'public', 1);
      log(g, `《AI 客服》：公共 AI +1。`, 'event');
      startDecision(g, 'ev22', g.players.map(p => p.id));
      break;
    }
    case 'ev23': startDecision(g, 'ev23', g.players.map(p => p.id)); break;
    case 'ev24': {
      for (const p of g.players) addFlavor(g, p, 1);
      chgConc(g, 1);
      reduceAI(g, 'public', 1);
      log(g, `《最后一班公交》：所有玩家 +1 人味；人类浓度 +1 → ${g.concentration}；公共 AI -1。`, 'event');
      finishEvent(g); break;
    }
    default:
      bad('未知的事件卡：' + id);
  }
}

function startDecision(g, type, waiting) {
  g.rs.decision = { type, waiting: waiting.slice(), choices: {} };
  const names = waiting.map(id => playerOf(g, id).name).join('、');
  log(g, `等待 ${names} 做出选择……`, 'info');
}

function optionsFor(g, d, pid) {
  const p = g.players.find(x => x.id === pid);
  switch (d.type) {
    case 'ev07':
      return [
        { value: 'A', label: '接受 AI 陪伴', hint: '恢复 1 人性；关系 AI +1' },
        { value: 'B', label: '保持距离', hint: '+1 关系；人类浓度 +1' },
      ];
    case 'ev10':
      return [
        { value: 'protest', label: '站出来抗议', hint: '你 +1 人性；公共 AI -1' },
        { value: 'silent', label: '保持沉默', hint: '若无人抗议：所有玩家 -1 人味' },
      ];
    case 'ev12':
      return [
        { value: 'review', label: '写一条好评', hint: '+1 关系' },
        { value: 'urge', label: '点「催单」', hint: '事业 AI +1' },
      ];
    case 'ev13':
      return [
        { value: 'rel', label: '失去 1 关系', hint: '关系 -1' },
        { value: 'hum', label: '失去 1 人性', hint: '人性 -1' },
      ];
    case 'ev14':
      return g.players.map(q => ({
        value: q.id, label: q.name + (q.id === pid ? '（你）' : ''),
        hint: `人性 ${q.humanity} → ${Math.min(6, q.humanity + 1)}`,
      }));
    case 'ev17': {
      const out = [];
      if (p && p.relations >= 1) out.push({ value: 'appeal', label: '弃 1 关系申诉', hint: '只要有人申诉：本次事业 AI 不增加' });
      out.push({ value: 'accept', label: '不申诉', hint: '本次事业 AI +1' });
      return out;
    }
    case 'ev21': {
      const out = [];
      if (p && p.relations >= 1) out.push({ value: 'explain', label: '花 1 关系当面解释', hint: '关系 -1；人性 +1' });
      out.push({ value: 'silent', label: '沉默', hint: '人性 -1' });
      return out;
    }
    case 'ev22':
      return [
        { value: 'wait', label: '愿意等人工', hint: '若全体同意：每人下轮 -1 行动，并 +1 人性' },
        { value: 'no', label: '不等了', hint: '维持原状' },
      ];
    case 'ev23':
      return [
        { value: 'join', label: '参加露营', hint: '人性 +1，留白标记 +1' },
        { value: 'skip', label: '不参加', hint: '+1 关系；关系 AI +1' },
      ];
    case 'wangayi': {
      const out = [{ value: 'skip', label: '不用热饭', hint: '跳过' }];
      for (const q of g.players) {
        out.push({ value: q.id, label: q.name + (q.id === pid ? '（你）' : ''), hint: `人性 ${q.humanity} → ${Math.min(6, q.humanity + 1)}` });
      }
      return out;
    }
    default:
      return [];
  }
}

const DECISION_QUESTIONS = {
  ev07: '《AI 伴侣》：它比任何人都更有耐心。你要接受它吗？',
  ev10: '《毕业典礼》：稿子是 AI 写的。你要站出来吗？',
  ev12: '《外卖超时》：骑手在楼下等了八分钟。你怎么做？',
  ev13: '《同学的婚礼》：伴郎念着 AI 写的祝词。你要失去什么？',
  ev14: '《养老院的探视日》：作为首玩家，你指定一名玩家 +1 人性。',
  ev17: '《比赛判罚》：裁判是模型，它不会错，也不会道歉。要申诉吗？',
  ev21: '《一次误会》：你发的话被人误解并截图了。你怎么做？',
  ev22: '《AI 客服》：你说了七遍“我要人工”。愿意等吗？',
  ev23: '《无手机露营》：两天没有信号。你参加吗？',
  wangayi: '〔热饭〕选一名玩家，让他恢复 1 人性（不超过 6）。',
};

function decide(g, pid, value) {
  const d = g.rs.decision;
  if (!d) bad('现在没有需要做的决定。');
  if (!d.waiting.includes(pid)) bad('现在不需要你决定。');
  const opts = optionsFor(g, d, pid);
  const v = String(value);
  if (!opts.some(o => String(o.value) === v)) bad('这个选项现在不可用。');
  d.choices[pid] = v;
  d.waiting = d.waiting.filter(id => id !== pid);
  if (d.waiting.length === 0) resolveDecision(g);
  return { ok: true };
}

function resolveDecision(g) {
  const d = g.rs.decision;
  g.rs.decision = null;
  const ch = d.choices;

  switch (d.type) {
    case 'ev07': {
      let a = 0, b = 0;
      for (const p of g.players) {
        if (ch[p.id] === 'A') { a++; addHumanity(g, p, 1); addAI(g, 'relation', 1); }
        else { b++; addRelations(g, p, 1); chgConc(g, 1); }
      }
      log(g, `《AI 伴侣》：${a} 人接受陪伴，${b} 人保持距离。`, 'event');
      finishEvent(g); return;
    }
    case 'ev10': {
      const protesters = g.players.filter(p => ch[p.id] === 'protest');
      if (protesters.length) {
        for (const p of protesters) addHumanity(g, p, 1);
        reduceAI(g, 'public', 1);
        log(g, `《毕业典礼》：${protesters.map(p => p.name).join('、')} 站出来抗议 → 抗议者各 +1 人性，公共 AI -1。`, 'human');
      } else {
        for (const p of g.players) addFlavor(g, p, -1);
        log(g, `《毕业典礼》：没有人抗议 → 所有玩家 -1 人味。`, 'danger');
      }
      finishEvent(g); return;
    }
    case 'ev12': {
      let review = 0, urge = 0;
      for (const p of g.players) {
        if (ch[p.id] === 'review') { review++; addRelations(g, p, 1); }
        else { urge++; addAI(g, 'career', 1); }
      }
      log(g, `《外卖超时》：${review} 人写了好评（+1 关系），${urge} 人点了催单（事业 AI +1）。`, 'event');
      finishEvent(g); return;
    }
    case 'ev13': {
      for (const p of g.players) {
        if (ch[p.id] === 'rel') addRelations(g, p, -1);
        else addHumanity(g, p, -1);
      }
      log(g, `《同学的婚礼》：每个人各自失去了一些东西。`, 'event');
      finishEvent(g); return;
    }
    case 'ev14': {
      const target = g.players.find(p => p.id === ch[g.players[g.firstSeat].id]);
      if (target) { addHumanity(g, target, 1); log(g, `《养老院的探视日》：首玩家让 ${target.name} 恢复 1 人性 → ${target.humanity}。`, 'human'); }
      finishEvent(g); return;
    }
    case 'ev17': {
      const appellants = g.players.filter(p => ch[p.id] === 'appeal');
      if (appellants.length) {
        for (const p of appellants) addRelations(g, p, -1);
        log(g, `《比赛判罚》：${appellants.map(p => p.name).join('、')} 弃 1 关系申诉成功 → 本次事业 AI 不增加。`, 'human');
      } else {
        addAI(g, 'career', 1);
        log(g, `《比赛判罚》：无人申诉 → 事业 AI +1。`, 'ai');
      }
      finishEvent(g); return;
    }
    case 'ev21': {
      for (const p of g.players) {
        if (ch[p.id] === 'explain') { addRelations(g, p, -1); addHumanity(g, p, 1); }
        else addHumanity(g, p, -1);
      }
      log(g, `《一次误会》：有人花 1 关系解释清楚了，有人选择了沉默。`, 'event');
      finishEvent(g); return;
    }
    case 'ev22': {
      const allWait = g.players.every(p => ch[p.id] === 'wait');
      if (allWait) {
        g.nextRoundPenalty = 1;
        for (const p of g.players) addHumanity(g, p, 1);
        log(g, `《AI 客服》：全体同意等待人工 → 每人下轮 -1 行动，并 +1 人性。`, 'human');
      } else {
        log(g, `《AI 客服》：没有全票同意，维持原状。`, 'info');
      }
      finishEvent(g); return;
    }
    case 'ev23': {
      let join = 0, skip = 0;
      for (const p of g.players) {
        if (ch[p.id] === 'join') { join++; addHumanity(g, p, 1); p.blank += 1; }
        else { skip++; addRelations(g, p, 1); addAI(g, 'relation', 1); }
      }
      log(g, `《无手机露营》：${join} 人参加露营，${skip} 人留在城里。`, 'event');
      finishEvent(g); return;
    }
    case 'wangayi': {
      const wang = g.players.find(p => p.roleId === 'wangayi');
      const value = Object.values(ch)[0];
      if (value !== 'skip') {
        const target = g.players.find(p => p.id === value);
        if (target) { addHumanity(g, target, 1); log(g, `〔热饭〕${wang ? wang.name : '王阿姨'} 让 ${target.name} 恢复 1 人性 → ${target.humanity}。`, 'human'); }
      } else {
        log(g, `〔热饭〕${wang ? wang.name : '王阿姨'} 没有使用能力。`, 'info');
      }
      nextRound(g); return;
    }
    default:
      bad('未知的决定类型：' + d.type);
  }
}

function finishEvent(g) {
  g.rs.eventDone = true;
  if (g.concentration <= 0) { endGame(g, 'concentration'); return; }
  enterTide(g);
}

/* ───────────────────────── 投票 ───────────────────────── */

function vote(g, pid, option, useAI) {
  if (g.phase !== 'event' || !g.rs.vote) bad('现在不在投票。');
  const v = g.rs.vote;
  if (v.stage !== 'open') bad('投票已经结束了。');
  if (v.votes[pid]) bad('你已经投过票了。');
  if (!['A', 'B'].includes(option)) bad('无效的选项。');
  let chosen = option;
  let ai = false;
  if (useAI) {
    if (g.platform !== 'minyi') bad('本局的 AI 平台不是「民意」，不能让 AI 代投。');
    ai = true;
    markUsed(g, pid, 'aiVote');
    chosen = Math.random() < 0.5 ? 'A' : 'B';
  }
  v.votes[pid] = chosen;
  v.useAI[pid] = ai;
  log(g, `${playerOf(g, pid).name} 已投票${ai ? '（让 AI 代投）' : ''}。`, 'info');
  if (Object.keys(v.votes).length === g.players.length) closeVote(g);
  return { ok: true };
}

function closeVote(g) {
  const v = g.rs.vote;
  const a = Object.values(v.votes).filter(x => x === 'A').length;
  const b = Object.values(v.votes).filter(x => x === 'B').length;
  v.counts = { A: a, B: b };
  if (a === b) {
    const minH = Math.min(...g.players.map(p => p.humanity));
    const lowest = g.players.filter(p => p.humanity === minH);
    v.decider = lowest.length === 1 ? lowest[0].id : g.players[g.firstSeat].id;
    v.stage = 'tie';
    log(g, `投票平局 ${a} : ${b}。由${lowest.length === 1 ? '人性最低的' : '首玩家'} ${playerOf(g, v.decider).name} 决定。`, 'info');
    return;
  }
  v.chosen = a > b ? 'A' : 'B';
  v.stage = 'done';
  applyPublicOutcome(g, v.cardId, v.chosen);
  if (g.rs && g.rs.vote) g.rs.vote = v; // 保持引用
  finishEvent(g);
}

function tieVote(g, pid, option) {
  const v = g.rs.vote;
  if (!v || v.stage !== 'tie') bad('现在没有等待裁决的平票。');
  if (v.decider !== pid) bad('现在不由你决定。');
  if (!['A', 'B'].includes(option)) bad('无效的选项。');
  v.chosen = option;
  v.stage = 'done';
  log(g, `${playerOf(g, pid).name} 定下了这一票：${option === 'A' ? 'A' : 'B'}。`, 'info');
  applyPublicOutcome(g, v.cardId, option);
  finishEvent(g);
  return { ok: true };
}

function applyPublicOutcome(g, cardId, option) {
  const ev = D.EVENT_BY_ID[cardId];
  const A = option === 'A';
  log(g, `全桌选择了 ${option} —— ${A ? ev.optionA : ev.optionB}`, 'event');
  switch (cardId) {
    case 'ev01':
      if (A) { for (const p of g.players) addRelations(g, p, 1); addAI(g, 'relation', 2); }
      else { for (const p of g.players) addRelations(g, p, -1); chgConc(g, 1); }
      break;
    case 'ev02':
      if (A) {
        for (const p of g.players) if (hasAIDone(g, p, 'career')) addHumanity(g, p, -1);
        chgConc(g, -1);
      } else { reduceAI(g, 'career', 1); for (const p of g.players) addFlavor(g, p, -1); }
      break;
    case 'ev03':
      if (A) { reduceAI(g, 'public', 1); for (const p of g.players) addFlavor(g, p, -1); }
      else { addAI(g, 'public', 1); for (const p of g.players) addFlavor(g, p, 1); }
      break;
    case 'ev04':
      if (A) { for (const p of g.players) addHumanity(g, p, 1); addAI(g, 'relation', 2); }
      else { for (const p of g.players) addRelations(g, p, 1); chgConc(g, 1); }
      break;
    case 'ev05':
      if (A) { addAI(g, 'creation', 1); for (const p of g.players) addFlavor(g, p, -1); }
      else {
        reduceAI(g, 'creation', 1);
        for (const p of g.players) if (hasSelfDone(g, p, 'creation')) addFlavor(g, p, 1);
      }
      break;
    case 'ev06':
      if (A) { g.rs.aiFrozen = true; for (const p of g.players) addFlavor(g, p, -1); }
      else { chgConc(g, -1); for (const p of g.players) addRelations(g, p, 1); }
      break;
  }
}

/* ───────────────────────── 潮汐 → 行动阶段 ───────────────────────── */

function enterTide(g) {
  g.phase = 'tide';
  let tid = g.decks.tides.shift();
  if (!tid) { g.decks.tides = shuffle(D.TIDES.map(t => t.id)); tid = g.decks.tides.shift(); }
  g.rs.tideId = tid;
  const tide = D.TIDE_BY_ID[tid];
  log(g, `潮汐《${tide.title}》：${tide.domains.map(d => D.DOMAIN_NAMES[d]).join('、')} 各 +1 AI。${tide.text}`, 'tide');
  if (g.rs.aiFrozen) log(g, '本轮 AI 停止生效（城市熄灯）：潮汐不增加 AI。', 'info');
  for (const d of tide.domains) {
    const before = g.ai[d];
    const delta = addAI(g, d, 1);
    if (delta) log(g, `  ${D.DOMAIN_NAMES[d]} AI ${before} → ${g.ai[d]}${g.ai[d] >= 5 ? '（淹没临界）' : ''}`, 'ai');
  }
  if (g.platform === 'quanmin') {
    const before = g.ai.relation;
    const delta = addAI(g, 'relation', 1);
    if (delta) log(g, `  「全民」额外：关系 AI ${before} → ${g.ai.relation}`, 'ai');
  }
  startActionPhase(g);
}

function startActionPhase(g) {
  g.phase = 'action';
  let seat = null;
  for (let i = 0; i < g.players.length; i++) {
    const s = (g.firstSeat + i) % g.players.length;
    if (g.rs.actions[g.players[s].id] > 0) { seat = s; break; }
  }
  if (seat === null) { settle(g); return; }
  g.rs.turnSeat = seat;
  log(g, `轮到 ${g.players[seat].name} 行动（${g.rs.actions[g.players[seat].id]} 个行动）。`, 'turn');
}

function advanceTurn(g) {
  const n = g.players.length;
  let s = (g.rs.turnSeat + 1) % n;
  for (let i = 0; i < n; i++) {
    const cand = g.players[s];
    if (g.rs.actions[cand.id] > 0) {
      g.rs.turnSeat = s;
      log(g, `轮到 ${cand.name} 行动（${g.rs.actions[cand.id]} 个行动）。`, 'turn');
      return;
    }
    s = (s + 1) % n;
  }
  g.rs.turnSeat = null;
  settle(g);
}

function afterAction(g, pid) {
  if (g.phase === 'ended') return;
  if (g.concentration <= 0) { endGame(g, 'concentration'); return; }
  if (g.phase !== 'action') return;
  if (g.rs.actions[pid] > 0) return;
  advanceTurn(g);
}

function requireActor(g, pid) {
  if (g.phase !== 'action') bad('现在不是行动阶段。');
  if (g.rs.turnSeat === null || g.rs.turnSeat === undefined) bad('行动阶段已经结束。');
  const actor = g.players[g.rs.turnSeat];
  if (!actor || actor.id !== pid) bad(`现在轮到 ${actor ? actor.name : '其他人'} 行动。`);
  if (!(g.rs.actions[pid] > 0)) bad('你的行动已经用完了。');
  return actor;
}

function play(g, pid, payload) {
  if (!payload || typeof payload !== 'object') bad('无效的操作。');
  const type = payload.type;
  if (type === 'peekTide') return peekTide(g, pid);

  const actor = requireActor(g, pid);
  switch (type) {
    case 'self': actSelf(g, actor, payload); break;
    case 'ai': actAI(g, actor, payload); break;
    case 'connect': actConnect(g, actor, payload); break;
    case 'resist': actResist(g, actor, payload); break;
    case 'blank': actBlank(g, actor); break;
    case 'swap': actSwap(g, actor, payload); break;
    case 'companion': actCompanion(g, actor); break;
    default: bad('未知的行动类型。');
  }
  afterAction(g, pid);
  return { ok: true };
}

function actSelf(g, p, payload) {
  if (p.hollow) bad('空心人不能亲自做任务——等别人用「连接」把你恢复至 2 人性。');
  const t = p.tasks.find(x => x.uid === payload.uid && !x.done);
  if (!t) bad('没有这张可做的任务卡。');
  const card = D.TASK_BY_ID[t.cardId];
  const flooded = g.flooded[card.domain];
  const costActions = card.self.actions + (flooded ? 1 : 0);
  const relCost = card.self.relations;
  const remaining = costActions - t.progress;
  const avail = g.rs.actions[p.id];
  if (avail <= 0) bad('你的行动已经用完了。');

  if (remaining > avail) {
    t.progress += avail;
    g.rs.actions[p.id] = 0;
    log(g, `✎ ${p.name} 在《${card.name}》上投入了 ${avail} 个行动（进度 ${t.progress} / ${costActions}），下轮继续，还需 ${costActions - t.progress} 个行动。`, 'human');
    return;
  }
  if (p.relations < relCost) bad(`关系不足：亲自完成《${card.name}》需要 ${relCost} 个关系，你现在只有 ${p.relations} 个。`);

  g.rs.actions[p.id] = avail - remaining;
  p.relations -= relCost;
  t.progress = costActions;
  t.done = true;
  t.doneMode = 'self';

  let gain = card.self.flavor;
  const labels = [];
  if (p.roleId === 'surui' && card.domain === 'creation') { gain += 1; labels.push('手作 +1'); }
  if (g.platform === 'minyi' && used(g, p.id, 'aiVote')) { gain -= 1; labels.push('民意 −1'); }
  gain = Math.max(0, gain);
  addFlavor(g, p, gain);
  addHumanity(g, p, card.self.humanity);
  if (card.self.concentration) chgConc(g, card.self.concentration);

  const bits = [`+${gain} 人味`];
  if (card.self.humanity) bits.push(`人性 +${card.self.humanity}`);
  if (card.self.concentration) bits.push(`人类浓度 +${card.self.concentration}`);
  log(g, `✎ ${p.name} 亲自完成《${card.name}》（${card.domainName}·${card.tierName}）→ ${bits.join('，')}${labels.length ? '（' + labels.join('、') + '）' : ''}。`, 'human');
}

function actAI(g, p, payload) {
  const t = p.tasks.find(x => x.uid === payload.uid && !x.done);
  if (!t) bad('没有这张可做的任务卡。');
  const card = D.TASK_BY_ID[t.cardId];

  const miao = g.platform === 'miaohui' && !used(g, p.id, 'miaohui');
  const costActions = miao ? 0 : card.ai.actions;
  const avail = g.rs.actions[p.id];
  if (avail < costActions) bad(`行动不足：这次 AI 代做需要 ${costActions} 个行动，你只剩 ${avail} 个。`);

  const chenmoEligible = p.roleId === 'chenmo' && !used(g, p.id, 'chenmo');
  const offset = !!payload.offsetWithRelation;
  if (offset) {
    if (!chenmoEligible) bad('「抗算法」每轮只能触发一次，而且只有陈默能用。');
    if (p.relations < 1) bad('没有关系可以弃。');
  }

  g.rs.actions[p.id] = avail - costActions;
  if (miao) markUsed(g, p.id, 'miaohui');
  if (chenmoEligible) markUsed(g, p.id, 'chenmo');
  if (offset) p.relations -= 1;

  let gain = card.ai.flavor;
  const labels = [];
  if (g.platform === 'linggan' && card.domain === 'creation') { gain += 1; labels.push('灵感 +1'); }
  if (g.winter) { gain -= 1; labels.push('寒冬 −1'); }
  gain = Math.max(0, gain);
  addFlavor(g, p, gain);

  const loss = g.flooded[card.domain] ? 2 : card.ai.humanity;
  if (!offset) addHumanity(g, p, -loss);

  let aiAdd = card.ai.ai;
  if (g.platform === 'linggan' && card.domain === 'creation') aiAdd += 1;
  if (miao) aiAdd += 1;
  const applied = addAI(g, card.domain, aiAdd);

  const bl = D.BOTTOMLINE_BY_ID[p.bottomLine];
  let brokeNow = false;
  if (bl.domain === card.domain && !p.violated) { p.violated = true; brokeNow = true; }

  t.done = true;
  t.doneMode = 'ai';

  log(g, `⚡ ${p.name} 让 AI 代做《${card.name}》（${card.domainName}·${card.tierName}）→ +${gain} 人味${offset ? '，人性损失被「抗算法」抵消' : `，人性 −${loss}`}${applied ? `，${card.domainName} AI +${applied}` : ''}${miao ? '（秒回：不耗行动）' : ''}${labels.length ? '，' + labels.join('、') : ''}。`, 'ai');
  if (brokeNow) log(g, `底线破了！${p.name} 翻开了底线卡「${bl.name}」——${bl.motto} ${bl.trigger}`, 'danger');
}

function actConnect(g, p, payload) {
  if (g.platform === 'banban' && used(g, p.id, 'companion')) bad('本轮你已使用「伴伴」AI 陪伴，不能再使用“连接”。');
  const target = g.players.find(x => x.id === payload.targetId);
  if (!target) bad('找不到这位玩家。');
  if (target.id === p.id) bad('不能连接自己。');

  g.rs.actions[p.id] -= 1;
  let relGain = 1;
  if (p.roleId === 'akai' && !used(g, p.id, 'akai')) { relGain = 2; markUsed(g, p.id, 'akai'); }
  addRelations(g, p, relGain);
  addRelations(g, target, relGain);

  let msg = `⇄ ${p.name} 连接了 ${target.name}：双方各 +${relGain} 关系。`;
  if (target.hollow) {
    target.hollow = false;
    target.humanity = 2;
    msg += `${target.name} 从空心恢复至 2 人性。`;
  } else if (target.humanity < p.humanity) {
    addHumanity(g, target, 1);
    msg += `${target.name} 人性 +1 → ${target.humanity}。`;
  } else if (p.humanity < target.humanity) {
    addHumanity(g, p, 1);
    msg += `${p.name} 人性 +1 → ${p.humanity}。`;
  } else {
    addHumanity(g, p, 1); addHumanity(g, target, 1);
    msg += `两人人性相同，各 +1。`;
  }
  log(g, msg, 'human');
}

function actResist(g, p, payload) {
  if (p.relations < 1) bad('抵抗需要 1 个关系，你没有。');
  if (g.rs.actions[p.id] < 1) bad('你的行动已经用完了。');
  const kind = payload.kind;
  const domain = payload.domain;

  if (kind === 'remove') {
    if (!D.DOMAINS.includes(domain)) bad('无效的领域。');
    if (g.flooded[domain]) bad('该领域已经淹没，无法恢复。');
    if (g.ai[domain] <= 0) bad('这个领域没有 AI 可以移除。');
    g.rs.actions[p.id] -= 1; p.relations -= 1;
    const before = g.ai[domain];
    reduceAI(g, domain, 1);
    log(g, `✊ ${p.name} 抵抗：从「${D.DOMAIN_NAMES[domain]}」移除 1 个 AI（${before} → ${g.ai[domain]}）。`, 'human');
  } else if (kind === 'conc') {
    g.rs.actions[p.id] -= 1; p.relations -= 1;
    chgConc(g, 1);
    log(g, `✊ ${p.name} 抵抗：人类浓度 +1 → ${g.concentration}。`, 'human');
  } else if (kind === 'guard') {
    if (!D.DOMAINS.includes(domain)) bad('无效的领域。');
    if (g.flooded[domain]) bad('该领域已经淹没，放护栏没有意义。');
    if (g.guards[domain] > 0) bad('这个领域已经有护栏了（每个领域最多 1 个）。');
    g.rs.actions[p.id] -= 1; p.relations -= 1; g.guards[domain] = 1;
    log(g, `✊ ${p.name} 抵抗：在「${D.DOMAIN_NAMES[domain]}」放置 1 个护栏（抵消下一次该领域的 AI 增加）。`, 'human');
  } else {
    bad('请选择抵抗的方式。');
  }
}

function actBlank(g, p) {
  g.rs.actions[p.id] -= 1;
  addHumanity(g, p, 1);
  p.blank += 1;
  let extra = '';
  if (p.roleId === 'linwan' && !used(g, p.id, 'linwan')) { markUsed(g, p.id, 'linwan'); addFlavor(g, p, 1); extra = '；「慢」额外 +1 人味'; }
  log(g, `○ ${p.name} 留白：什么也不做。人性 +1 → ${p.humanity}，留白标记 +1（共 ${p.blank} 个）${extra}。`, 'human');
}

function actSwap(g, p, payload) {
  const i = p.tasks.findIndex(t => t.uid === payload.uid);
  if (i < 0) bad('没有这张任务卡。');
  const t = p.tasks[i];
  if (t.done) bad('已经完成的任务不能换题。');
  if (t.progress > 0) bad('已经投入过行动的任务不能换题。');
  if (p.relations < 1) bad('换题需要 1 个关系，你没有。');
  if (g.decks.tasks.length === 0) {
    if (!g.decks.taskDiscard || g.decks.taskDiscard.length === 0) bad('任务牌堆已经空了，无法换题。');
    g.decks.tasks = shuffle(g.decks.taskDiscard);
    g.decks.taskDiscard = [];
  }

  g.rs.actions[p.id] -= 1;
  p.relations -= 1;
  const oldCard = D.TASK_BY_ID[t.cardId];
  const newId = g.decks.tasks.shift();
  g.decks.taskDiscard = g.decks.taskDiscard || [];
  g.decks.taskDiscard.push(t.cardId);
  p.tasks[i] = newTaskInstance(g, newId);
  log(g, `↻ ${p.name} 换题：《${oldCard.name}》→《${D.TASK_BY_ID[newId].name}》。`, 'info');
}

function actCompanion(g, p) {
  if (g.platform !== 'banban') bad('本局的 AI 平台不是「伴伴」。');
  if (used(g, p.id, 'companion')) bad('本轮你已经让 AI 陪伴过了。');
  if (g.rs.actions[p.id] < 1) bad('你的行动已经用完了。');
  g.rs.actions[p.id] -= 1;
  markUsed(g, p.id, 'companion');
  addHumanity(g, p, 1);
  const added = addAI(g, 'relation', 1);
  log(g, `♡ ${p.name} 让「伴伴」AI 陪伴：人类恢复 1 人性 → ${p.humanity}；关系 AI ${added ? '+1' : '未增加'}；本轮不能再使用“连接”。`, 'ai');
}

function peekTide(g, pid) {
  if (g.platform !== 'shouhu') bad('本局的 AI 平台不是「守护」。');
  if (g.phase === 'draft' || g.phase === 'ended' || !g.rs) bad('现在不能查看潮汐。');
  if (g.rs.shouhuPeeked) bad('本轮已经查看过了。');
  const nextId = g.decks.tides[0];
  if (!nextId) bad('没有下一张潮汐卡了。');
  const next = D.TIDE_BY_ID[nextId];
  const p = playerOf(g, pid);
  g.rs.shouhuPeeked = true;
  g.rs.peekTide = { cardId: nextId, by: pid };
  chgConc(g, -1);
  log(g, `👁 ${p.name} 通过「守护」查看了下一张潮汐《${next.title}》（${next.domains.map(d => D.DOMAIN_NAMES[d]).join('、')} 各 +1）——人类浓度 -1 → ${g.concentration}。`, 'ai');
  if (g.concentration <= 0) endGame(g, 'concentration');
  return { ok: true };
}

function hostSkipTurn(g, pid) {
  // 由 server 校验 caller 是否房主
  if (g.phase !== 'action' || g.rs.turnSeat === null) bad('现在没有可跳过的行动回合。');
  const actor = g.players[g.rs.turnSeat];
  if (actor.id === pid) bad('还是你自己行动吧。');
  g.rs.actions[actor.id] = 0;
  log(g, `房主跳过了 ${actor.name} 的剩余行动。`, 'info');
  advanceTurn(g);
  return { ok: true };
}

/* ───────────────────────── 结算 ───────────────────────── */

function drawBacklash(g) {
  if (g.decks.backlashes.length === 0) {
    g.decks.backlashes = shuffle(g.decks.backlashDiscard || []);
    g.decks.backlashDiscard = [];
  }
  const id = g.decks.backlashes.shift();
  g.decks.backlashDiscard = g.decks.backlashDiscard || [];
  g.decks.backlashDiscard.push(id);
  return id;
}

function applyBacklash(g, id) {
  switch (id) {
    case 'b01': {
      let best = null;
      for (const d of D.DOMAINS) if (!g.flooded[d] && (best === null || g.ai[d] > g.ai[best])) best = d;
      const removed = best ? reduceAI(g, best, 2) : 0;
      for (const p of g.players) addRelations(g, p, -1);
      log(g, `  ↳ ${best ? '「' + D.DOMAIN_NAMES[best] + '」移除 ' + removed + ' 个 AI；' : ''}所有玩家 -1 关系。`, 'info');
      break;
    }
    case 'b02': {
      for (const d of D.DOMAINS) reduceAI(g, d, 1);
      for (const p of g.players) addHumanity(g, p, -1);
      chgConc(g, 1);
      log(g, `  ↳ 所有领域 -1 AI；所有玩家 -1 人性；人类浓度 +1 → ${g.concentration}。`, 'info');
      break;
    }
    case 'b03': {
      for (const d of D.DOMAINS) reduceAI(g, d, 2);
      for (const p of g.players) addHumanity(g, p, -1);
      g.winter = true;
      log(g, `  ↳ 所有领域 -2 AI；所有玩家 -1 人性；本局剩余时间 AI 代做人味 -1。`, 'info');
      break;
    }
    case 'b04': {
      for (const p of g.players) addRelations(g, p, -1);
      addAI(g, 'relation', 1);
      chgConc(g, -1);
      log(g, `  ↳ 所有玩家弃 1 关系；关系 AI +1；人类浓度 -1 → ${g.concentration}。`, 'info');
      break;
    }
    case 'b05': {
      for (const p of g.players) addFlavor(g, p, -1);
      reduceAI(g, 'public', 1);
      chgConc(g, 1);
      log(g, `  ↳ 所有玩家 -1 人味；公共 AI -1；人类浓度 +1 → ${g.concentration}。`, 'info');
      break;
    }
    case 'b06': {
      for (const d of D.DOMAINS) reduceAI(g, d, 3);
      for (const p of g.players) addHumanity(g, p, -1);
      chgConc(g, 2);
      log(g, `  ↳ 所有领域 -3 AI；所有玩家 -1 人性；人类浓度 +2 → ${g.concentration}。`, 'info');
      break;
    }
    default: bad('未知的反噬卡：' + id);
  }
}

function settle(g) {
  g.phase = 'settlement';
  g.rs.turnSeat = null;
  log(g, `──── 第 ${g.round} 轮结算 ────`, 'round');

  // ① 淹没
  const newly = [];
  for (const d of D.DOMAINS) {
    if (!g.flooded[d] && g.ai[d] >= 5) { g.flooded[d] = true; newly.push(d); }
  }
  for (const d of newly) {
    g.guards[d] = 0;
    chgConc(g, -2);
    log(g, `【淹没】「${D.DOMAIN_NAMES[d]}」被 AI 淹没：人类浓度 -2 → ${g.concentration}。本局不可恢复；此后该领域亲自做任务 +1 行动，AI 代做人性 -2。`, 'danger');
  }
  if (newly.length === 0) log(g, '① 淹没：没有领域被淹没。', 'info');
  if (g.concentration <= 0) return endGame(g, 'concentration');

  // ② 反噬
  const total = aiTotal(g);
  const draws = total >= 16 ? 2 : total >= 12 ? 1 : 0;
  log(g, `② 反噬：AI 总值 ${total} → ${draws ? '抽 ' + draws + ' 张反噬卡' : '未触发'}。`, 'info');
  for (let i = 0; i < draws; i++) {
    const bid = drawBacklash(g);
    const b = D.BACKLASH_BY_ID[bid];
    log(g, `反噬《${b.title}》：${b.text} ${b.effect}`, 'danger');
    applyBacklash(g, bid);
    if (g.concentration <= 0) return endGame(g, 'concentration');
  }

  // ③ 空心
  let newlyHollow = 0;
  for (const p of g.players) {
    if (p.humanity <= 0 && !p.hollow) {
      p.hollow = true;
      newlyHollow++;
      chgConc(g, -1);
      log(g, `【空心】${p.name} 人性归零，成为空心人：人类浓度 -1 → ${g.concentration}。此后每轮只有 1 个行动，且不能亲自做任务。`, 'danger');
    }
  }
  if (newlyHollow === 0) log(g, '③ 空心：无人成为空心人。', 'info');
  if (g.concentration <= 0) return endGame(g, 'concentration');
  if (g.players.every(p => p.hollow)) return endGame(g, 'allHollow');

  // ④ 终局
  if (g.round >= g.roundsTotal) return endGame(g, 'scored');

  // 王阿姨的「热饭」：每轮结束
  const wang = g.players.find(p => p.roleId === 'wangayi');
  if (wang) {
    g.phase = 'roundEnd';
    g.rs.decision = { type: 'wangayi', waiting: [wang.id], choices: {} };
    log(g, `〔热饭〕${wang.name} 可让一名玩家恢复 1 人性（不超过 6）。`, 'private', wang.id);
    return;
  }
  nextRound(g);
}

function nextRound(g) {
  if (g.phase === 'ended') return;
  g.round += 1;
  g.firstSeat = (g.firstSeat + 1) % g.players.length;
  beginRound(g);
}

/* ───────────────────────── 终局与计分 ───────────────────────── */

function computeScores(g) {
  const concMod = g.concentration >= 9 ? 1 : g.concentration <= 3 ? -1 : 0;
  const rows = g.players.map(p => {
    const done = p.tasks.filter(t => t.done);
    const allDone = done.length >= 3;
    const allSelf = allDone && done.every(t => t.doneMode === 'self');
    const allAI = allDone && done.every(t => t.doneMode === 'ai');
    const listPts = allSelf ? 3 : allAI ? -3 : 0;
    const linePts = p.violated ? -2 : 2;
    const blankPts = Math.min(p.blank, 5);
    const total = p.flavor + p.humanity + blankPts + linePts + listPts + concMod;
    return {
      pid: p.id, name: p.name, roleId: p.roleId,
      flavor: p.flavor, humanity: p.humanity,
      blankToken: p.blank, blankPts, linePts, violated: p.violated,
      listPts, concMod, total,
      eligible: !p.hollow && p.humanity >= 2, hollow: p.hollow,
    };
  });
  rows.sort((a, b) => b.total - a.total);
  return rows;
}

function endGame(g, kind) {
  if (g.phase === 'ended') return;
  const scores = computeScores(g);
  let winners = [];
  let ending;
  if (kind === 'scored') {
    ending = D.endingForScored(g.concentration);
    const eligible = scores.filter(s => s.eligible);
    if (eligible.length) {
      let cand = eligible.filter(s => s.total === eligible[0].total);
      if (cand.length > 1) {
        const mh = Math.max(...cand.map(s => s.humanity));
        cand = cand.filter(s => s.humanity === mh);
      }
      if (cand.length > 1) {
        const mb = Math.max(...cand.map(s => s.blankToken));
        cand = cand.filter(s => s.blankToken === mb);
      }
      winners = cand.map(s => s.pid);
    }
  } else if (kind === 'allHollow') {
    ending = { title: '全体失语', desc: D.ENDINGS['全体失语'] };
  } else {
    ending = { title: '全体失败', desc: D.ENDINGS['全体失败'] };
  }

  g.result = {
    kind, ending, scores, winners,
    round: g.round, roundsTotal: g.roundsTotal,
    concentration: g.concentration, aiTotal: aiTotal(g),
    finishedAt: Date.now(),
  };
  g.phase = 'ended';

  log(g, `━━━ 终局 · ${ending.title} ━━━ ${ending.desc}`, 'round');
  if (kind === 'scored') {
    if (winners.length === 1) log(g, `获胜者：${playerOf(g, winners[0]).name}。赢家不是任务最多的人，而是最像人的人。`, 'round');
    else if (winners.length > 1) log(g, `共享胜利：${winners.map(id => playerOf(g, id).name).join('、')}。`, 'round');
    else log(g, '没有玩家满足获胜条件（需人性 ≥2 且不是空心人）。', 'round');
  } else {
    log(g, `游戏立即结束：${ending.title}。`, 'round');
  }
}

/* ───────────────────────── 给前端的视图 ───────────────────────── */

function taskView(g, t, p) {
  const card = D.TASK_BY_ID[t.cardId];
  const flooded = g.flooded[card.domain];
  const selfActionsTotal = card.self.actions + (flooded ? 1 : 0);
  let selfFlavor = card.self.flavor;
  if (p.roleId === 'surui' && card.domain === 'creation') selfFlavor += 1;
  if (g.platform === 'minyi' && used(g, p.id, 'aiVote')) selfFlavor = Math.max(0, selfFlavor - 1);
  let aiFlavor = card.ai.flavor;
  if (g.platform === 'linggan' && card.domain === 'creation') aiFlavor += 1;
  if (g.winter) aiFlavor = Math.max(0, aiFlavor - 1);
  return {
    uid: t.uid, progress: t.progress, done: t.done, doneMode: t.doneMode,
    card: {
      id: card.id, domain: card.domain, domainName: card.domainName,
      tier: card.tier, tierName: card.tierName, name: card.name, flavor: card.flavor,
    },
    flooded,
    selfActionsTotal,
    selfRemaining: Math.max(0, selfActionsTotal - t.progress),
    selfRelations: card.self.relations,
    selfFlavor,
    selfHumanity: card.self.humanity,
    selfConcentration: card.self.concentration,
    aiActions: card.ai.actions,
    aiFlavor,
    aiAI: card.ai.ai,
    aiHumanity: flooded ? 2 : card.ai.humanity,
  };
}

function decisionView(g, pid) {
  const d = g.rs.decision;
  if (!d) return null;
  const iWait = d.waiting.includes(pid);
  let options = null;
  if (iWait) options = optionsFor(g, d, pid).map(o => ({ value: String(o.value), label: o.label, hint: o.hint || '' }));
  return {
    type: d.type,
    iAmWaiting: iWait,
    waitingNames: d.waiting.map(id => playerOf(g, id).name),
    question: DECISION_QUESTIONS[d.type] || '',
    options,
  };
}

function viewFor(g, pid) {
  const me = playerOf(g, pid);
  const rs = g.rs;
  const actor = g.phase === 'action' && rs.turnSeat !== null && rs.turnSeat !== undefined ? g.players[rs.turnSeat] : null;
  const ev = rs.eventId ? D.EVENT_BY_ID[rs.eventId] : null;
  const tide = rs.tideId ? D.TIDE_BY_ID[rs.tideId] : null;

  let voteView = null;
  if (rs.vote) {
    const v = rs.vote;
    voteView = {
      stage: v.stage, // open | tie | done
      votedCount: Object.keys(v.votes).length,
      total: g.players.length,
      myChoice: v.votes[pid] || null,
      myAI: !!v.useAI[pid],
      counts: v.stage === 'open' ? null : v.counts,
      chosen: v.chosen || null,
      tieDecider: v.stage === 'tie' ? { pid: v.decider, name: playerOf(g, v.decider).name, isMe: v.decider === pid } : null,
      canUseAI: g.platform === 'minyi',
      usedAI: g.platform === 'minyi' ? Object.keys(v.useAI).filter(id => v.useAI[id]).length : 0,
    };
  }

  return {
    time: Date.now(),
    phase: g.phase,
    phaseLabel: D.PHASE_LABELS[g.phase] || g.phase,
    round: g.round,
    roundsTotal: g.roundsTotal,
    concentration: g.concentration,
    aiTotal: aiTotal(g),
    ai: D.DOMAINS.map(d => ({ key: d, name: D.DOMAIN_NAMES[d], value: g.ai[d], flooded: g.flooded[d], guard: g.guards[d] })),
    platform: D.PLATFORM_BY_ID[g.platform],
    winter: !!g.winter,
    aiFrozen: !!rs.aiFrozen,
    peekTide: rs.peekTide ? { card: D.TIDE_BY_ID[rs.peekTide.cardId], by: playerOf(g, rs.peekTide.by).name } : null,
    players: g.players.map(p => ({
      id: p.id, name: p.name, seat: p.seat, isMe: p.id === pid,
      roleId: p.roleId,
      roleName: D.ROLE_BY_ID[p.roleId].name,
      roleTitle: D.ROLE_BY_ID[p.roleId].title,
      roleAbility: D.ROLE_BY_ID[p.roleId].ability,
      humanity: p.humanity, relations: p.relations, flavor: p.flavor, blank: p.blank,
      hollow: p.hollow, violated: p.violated,
      tasks: p.tasks.map(t => {
        const c = D.TASK_BY_ID[t.cardId];
        return { uid: t.uid, name: c.name, domain: c.domain, domainName: c.domainName, tier: c.tier, tierName: c.tierName, done: t.done, doneMode: t.doneMode };
      }),
    })),
    me: {
      id: me.id, name: me.name, isMe: true,
      role: D.ROLE_BY_ID[me.roleId],
      humanity: me.humanity, relations: me.relations, flavor: me.flavor, blank: me.blank,
      hollow: me.hollow, violated: me.violated,
      bottomLine: { ...D.BOTTOMLINE_BY_ID[me.bottomLine], domainName: D.DOMAIN_NAMES[D.BOTTOMLINE_BY_ID[me.bottomLine].domain] },
      tasks: me.tasks.map(t => taskView(g, t, me)),
      flags: { ...(rs.used[pid] || {}) },
      peek: me.roleId === 'zhouming' && g.decks.tides[0] ? D.TIDE_BY_ID[g.decks.tides[0]] : null,
    },
    event: ev ? {
      id: ev.id, title: ev.title, kind: ev.kind, kindName: ev.kind === 'public' ? '公共事件 · 全桌投票' : '日常事件',
      scene: ev.scene, text: ev.text || null, optionA: ev.optionA || null, optionB: ev.optionB || null,
      resolved: !!rs.eventDone,
    } : null,
    tide: tide ? { id: tide.id, title: tide.title, domains: tide.domains, domainNames: tide.domains.map(d => D.DOMAIN_NAMES[d]), text: tide.text } : null,
    vote: voteView,
    decision: decisionView(g, pid),
    turn: actor ? {
      pid: actor.id, name: actor.name, isMe: actor.id === pid,
      remaining: rs.actions[actor.id] || 0,
    } : null,
    myActions: rs.actions[pid] || 0,
    canAct: g.phase === 'action' && !!actor && actor.id === pid && (rs.actions[pid] || 0) > 0,
    actionPenalty: rs.actionPenalty || 0,
    canPeekTide: g.platform === 'shouhu' && !rs.shouhuPeeked && g.phase !== 'draft' && g.phase !== 'ended',
    log: g.log.filter(l => !l.to || l.to === pid).slice(-70),
    result: g.result,
  };
}

module.exports = {
  GameError,
  createGame, draftDiscard,
  vote, tieVote, decide,
  play, peekTide, hostSkipTurn,
  viewFor,
  // exported for tests / debug
  _internals: { aiTotal, computeScores, addAI, reduceAI },
};
