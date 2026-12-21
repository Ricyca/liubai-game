'use strict';
/**
 * 《留白》联机服务器
 * 纯 Node.js，无第三方依赖。  启动：node server.js   （默认 0.0.0.0:8787）
 * 环境变量：PORT / HOST / DATA_DIR
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const Engine = require('./engine');
const Data = require('./data');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUBLIC_DIR = ROOT;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const ROOM_FILE = path.join(DATA_DIR, 'rooms.json');

const rooms = new Map(); // code -> room
const subs = new Map();  // code -> Map(pid -> Set<res>)

/* ───────────── 工具 ───────────── */

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() {
  for (let attempt = 0; attempt < 100; attempt++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
  throw new Error('无法生成房间码');
}

function cleanName(name) {
  return String(name == null ? '' : name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 10);
}

function newPid() { return crypto.randomUUID(); }

function getSubs(code) {
  if (!subs.has(code)) subs.set(code, new Map());
  return subs.get(code);
}

function isOnline(code, pid) {
  const m = subs.get(code);
  if (!m) return false;
  const set = m.get(pid);
  return !!(set && set.size > 0);
}

function onlinePids(code) {
  const m = subs.get(code);
  if (!m) return new Set();
  const out = new Set();
  for (const [pid, set] of m) if (set.size > 0) out.add(pid);
  return out;
}

/* ───────────── 持久化 ───────────── */

let persistTimer = null;
function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const arr = [...rooms.values()].map(r => ({ ...r }));
      fs.writeFileSync(ROOM_FILE, JSON.stringify(arr), 'utf8');
    } catch (e) {
      console.error('[persist] 写入失败：', e.message);
    }
  }, 400);
}

function loadRooms() {
  try {
    if (!fs.existsSync(ROOM_FILE)) return;
    const arr = JSON.parse(fs.readFileSync(ROOM_FILE, 'utf8'));
    const cutoff = Date.now() - 24 * 3600 * 1000;
    for (const r of arr) {
      if (!r || !r.code || !r.updatedAt || r.updatedAt < cutoff) continue;
      rooms.set(r.code, r);
    }
    console.log(`[load] 恢复了 ${rooms.size} 个房间`);
  } catch (e) {
    console.error('[load] 读取失败：', e.message);
  }
}

function cleanupRooms() {
  const cutoff = Date.now() - 24 * 3600 * 1000;
  let n = 0;
  for (const [code, r] of rooms) {
    if (r.updatedAt < cutoff) { rooms.delete(code); subs.delete(code); n++; }
  }
  if (n) { console.log(`[cleanup] 清理 ${n} 个过期房间`); schedulePersist(); }
}

/* ───────────── 视图 ───────────── */

function lobbyView(room, pid) {
  const online = onlinePids(room.code);
  return {
    code: room.code,
    rounds: room.rounds,
    players: room.players.map(p => {
      const role = p.roleId ? Data.ROLE_BY_ID[p.roleId] : null;
      return {
        id: p.id, name: p.name, isMe: p.id === pid, isHost: p.id === room.hostId,
        online: online.has(p.id),
        roleId: p.roleId || null,
        roleName: role ? role.name : null,
        roleTitle: role ? role.title : null,
        roleAbility: role ? role.ability : null,
      };
    }),
    roles: Data.ROLES.map(r => {
      const holder = room.players.find(p => p.roleId === r.id);
      return { id: r.id, name: r.name, title: r.title, ability: r.ability, play: r.play, takenBy: holder ? holder.name : null, takenByMe: !!(holder && holder.id === pid) };
    }),
    canStart: room.hostId === pid && room.players.length >= 3 && room.players.length <= 5,
    canSetRounds: room.hostId === pid,
  };
}

function snapshotFor(room, pid) {
  const online = onlinePids(room.code);
  if (!room.game) {
    return { type: 'snapshot', status: 'lobby', code: room.code, you: pid, isHost: room.hostId === pid, lobby: lobbyView(room, pid), time: Date.now() };
  }
  const v = Engine.viewFor(room.game, pid);
  v.players.forEach(p => { p.online = online.has(p.id); });
  v.onlineCount = v.players.filter(p => p.online).length;
  return { type: 'snapshot', status: 'playing', code: room.code, you: pid, isHost: room.hostId === pid, game: v, time: Date.now() };
}

/* ───────────── 广播 ───────────── */

function broadcast(room) {
  const m = subs.get(room.code);
  if (!m) { schedulePersist(); return; }
  const pids = new Set(room.players.map(p => p.id));
  for (const [pid, set] of m) {
    if (!pids.has(pid)) continue;
    let payload;
    try {
      payload = 'data: ' + JSON.stringify(snapshotFor(room, pid)) + '\n\n';
    } catch (e) {
      console.error('[broadcast] 视图生成失败：', e.message);
      continue;
    }
    for (const res of set) {
      try { res.write(payload); } catch (_) { /* 客户端已断开，稍后清理 */ }
    }
  }
  schedulePersist();
}

/* ───────────── HTTP 响应 ───────────── */

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try { rel = decodeURIComponent(rel); } catch (_) { /* 保持原样 */ }
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // SPA 回退：无扩展名路径交给 index.html
      if (!path.extname(rel)) {
        const index = path.join(PUBLIC_DIR, 'index.html');
        fs.readFile(index, (e2, data) => {
          if (e2) { res.writeHead(404); res.end('not found'); return; }
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
          res.end(data);
        });
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('not found');
      }
      return;
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 64 * 1024) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (_) { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

/* ───────────── 房间逻辑 ───────────── */

function createRoom(name) {
  const nm = cleanName(name);
  if (!nm) return { error: '请先给自己起个名字。' };
  const code = newCode();
  const pid = newPid();
  const now = Date.now();
  const room = {
    code, hostId: pid, createdAt: now, updatedAt: now,
    rounds: 6,
    players: [{ id: pid, name: nm, roleId: null }],
    game: null,
  };
  rooms.set(code, room);
  schedulePersist();
  return { ok: true, code, playerId: pid };
}

function joinRoom(rawCode, name) {
  const code = String(rawCode || '').trim().toUpperCase();
  const nm = cleanName(name);
  if (!code) return { error: '请输入房间码。' };
  if (!nm) return { error: '请先给自己起个名字。' };
  const room = rooms.get(code);
  if (!room) return { error: '没有找到这个房间，检查一下房间码。' };

  // 同名 = 重连（本地存储被清掉时也能回到原座位）
  const existing = room.players.find(p => p.name === nm);
  if (existing) return { ok: true, code, playerId: existing.id, rejoined: true };

  if (room.game) return { error: '这局已经开始了，等下一局吧。' };
  if (room.players.length >= 5) return { error: '房间已满（最多 5 人）。' };

  const pid = newPid();
  room.players.push({ id: pid, name: nm, roleId: null });
  room.updatedAt = Date.now();
  schedulePersist();
  return { ok: true, code, playerId: pid };
}

function handleAction(body) {
  const code = String(body.code || '').trim().toUpperCase();
  const pid = body.pid;
  const op = body.op;
  const room = rooms.get(code);
  if (!room) return { error: '房间不存在（可能已过期）。' };
  const member = room.players.find(p => p.id === pid);
  if (!member) return { error: '你不是这个房间的成员。' };
  const isHost = room.hostId === pid;
  const g = room.game;

  try {
    switch (op) {
      /* ── 大厅 ── */
      case 'chooseRole': {
        if (g) return { error: '游戏已经开始了。' };
        const rid = body.roleId;
        if (rid == null) { member.roleId = null; break; }
        if (!Data.ROLE_BY_ID[rid]) return { error: '没有这个角色。' };
        const holder = room.players.find(p => p.roleId === rid && p.id !== pid);
        if (holder) return { error: `「${Data.ROLE_BY_ID[rid].name}」已被 ${holder.name} 选了。` };
        member.roleId = rid;
        break;
      }
      case 'randomRole': {
        if (g) return { error: '游戏已经开始了。' };
        const taken = new Set(room.players.filter(p => p.id !== pid && p.roleId).map(p => p.roleId));
        const free = Data.ROLES.filter(r => !taken.has(r.id));
        if (!free.length) return { error: '没有空余的角色了。' };
        member.roleId = free[crypto.randomInt(free.length)].id;
        break;
      }
      case 'setRounds': {
        if (!isHost) return { error: '只有房主可以改轮次。' };
        if (g) return { error: '游戏开始后不能改轮次。' };
        room.rounds = body.rounds === 4 ? 4 : 6;
        break;
      }
      case 'kick': {
        if (!isHost) return { error: '只有房主可以移出玩家。' };
        if (g) return { error: '游戏开始后不能移出玩家。' };
        if (body.pid === pid) return { error: '不能移出自己。' };
        const idx = room.players.findIndex(p => p.id === body.targetId);
        if (idx < 0) return { error: '找不到这名玩家。' };
        room.players.splice(idx, 1);
        break;
      }
      case 'start': {
        if (!isHost) return { error: '只有房主可以开始游戏。' };
        if (g) return { error: '游戏已经开始了。' };
        if (room.players.length < 3) return { error: '至少需要 3 名玩家才能开始。' };
        if (room.players.length > 5) return { error: '最多 5 名玩家。' };
        // 未选角色的自动分配
        const taken = new Set(room.players.filter(p => p.roleId).map(p => p.roleId));
        const free = Data.ROLES.filter(r => !taken.has(r.id));
        for (const p of room.players) {
          if (!p.roleId) {
            const r = free.shift();
            if (!r) return { error: '角色不够分。' };
            p.roleId = r.id;
          }
        }
        if (new Set(room.players.map(p => p.roleId)).size !== room.players.length) return { error: '有重复的角色，请重新选择。' };
        room.game = Engine.createGame(
          room.players.map(p => ({ id: p.id, name: p.name, roleId: p.roleId })),
          { rounds: room.rounds }
        );
        break;
      }
      case 'rematch': {
        if (!isHost) return { error: '只有房主可以再开一局。' };
        if (!g || g.phase !== 'ended') return { error: '当前对局还没有结束。' };
        room.game = null;
        room.players.forEach(p => { p.roleId = null; });
        break;
      }

      /* ── 对局 ── */
      case 'draft': Engine.draftDiscard(g, pid, body.uid); break;
      case 'vote': Engine.vote(g, pid, body.option, !!body.useAI); break;
      case 'tie': Engine.tieVote(g, pid, body.option); break;
      case 'decide': Engine.decide(g, pid, body.value); break;
      case 'play': Engine.play(g, pid, body.payload || {}); break;
      case 'peek': Engine.peekTide(g, pid); break;
      case 'hostSkip': {
        if (!isHost) return { error: '只有房主可以跳过。' };
        Engine.hostSkipTurn(g, pid);
        break;
      }
      default: return { error: '未知的操作：' + op };
    }
  } catch (e) {
    if (e instanceof Engine.GameError || e.name === 'GameError') return { error: e.message };
    console.error('[action] 内部错误：', op, e);
    return { error: '服务器内部错误：' + e.message };
  }

  room.updatedAt = Date.now();
  broadcast(room);
  return { ok: true };
}

/* ───────────── SSE ───────────── */

function handleSSE(req, res, query) {
  const code = String(query.get('code') || '').trim().toUpperCase();
  const pid = query.get('pid');
  const room = rooms.get(code);
  if (!room || !room.players.some(p => p.id === pid)) {
    json(res, 404, { error: '房间或玩家不存在。' });
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 1500\n\n');
  res.write(': connected\n\n');

  const m = getSubs(code);
  if (!m.has(pid)) m.set(pid, new Set());
  m.get(pid).add(res);

  const send = () => {
    try { res.write('data: ' + JSON.stringify(snapshotFor(room, pid)) + '\n\n'); }
    catch (e) { console.error('[sse] 发送失败：', e.message); }
  };
  send();
  // 新连接会改变「在线」状态，通知全房间
  broadcast(room);

  const timer = setInterval(() => {
    try { res.write(': ping ' + Date.now() + '\n\n'); } catch (_) {}
  }, 20000);

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    const set = m.get(pid);
    if (set) set.delete(res);
    if (rooms.has(code)) broadcast(room);
  };
  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('error', cleanup);
}

/* ───────────── 路由 ───────────── */

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (_) { res.writeHead(400); res.end('bad request'); return; }
  const pathname = url.pathname;

  if (req.method === 'GET' && pathname === '/api/health') {
    json(res, 200, { ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    handleSSE(req, res, url.searchParams);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/room') {
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const pid = url.searchParams.get('pid');
    const room = rooms.get(code);
    if (!room || !room.players.some(p => p.id === pid)) { json(res, 404, { error: '房间或玩家不存在。' }); return; }
    json(res, 200, snapshotFor(room, pid));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/create') {
    try {
      const body = await readBody(req);
      const r = createRoom(body.name);
      if (r.error) { json(res, 400, r); return; }
      json(res, 200, r);
    } catch (e) { json(res, 400, { error: e.message }); }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/join') {
    try {
      const body = await readBody(req);
      const r = joinRoom(body.code, body.name);
      if (r.error) { json(res, 400, r); return; }
      if (r.code) {
        const room = rooms.get(r.code);
        if (room) { room.updatedAt = Date.now(); broadcast(room); }
      }
      json(res, 200, r);
    } catch (e) { json(res, 400, { error: e.message }); }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/action') {
    try {
      const body = await readBody(req);
      const r = handleAction(body);
      if (r.error) { json(res, 400, r); return; }
      json(res, 200, r);
    } catch (e) {
      console.error('[action] 读取请求失败：', e.message);
      json(res, 400, { error: e.message });
    }
    return;
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    serveStatic(req, res, pathname);
    return;
  }

  json(res, 405, { error: 'method not allowed' });
});

/* ───────────── 心跳 / 启动 ───────────── */

setInterval(() => {
  for (const m of subs.values()) {
    for (const set of m.values()) {
      for (const res of set) {
        try { res.write(': ping\n\n'); } catch (_) {}
      }
    }
  }
}, 20000);

setInterval(cleanupRooms, 30 * 60 * 1000);

function localAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

loadRooms();

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  ┌────────────────────────────────────────────┐');
  console.log('  │  留白 · AI 时代的人生存游戏 · 联机服务器      │');
  console.log('  └────────────────────────────────────────────┘');
  console.log(`  本机访问 : http://localhost:${PORT}`);
  const lan = localAddresses();
  if (lan.length) {
    console.log('  同一 Wi-Fi 下手机访问（把链接发给同学）：');
    for (const ip of lan) console.log(`             http://${ip}:${PORT}`);
  }
  console.log(`  已载入房间：${rooms.size} 个 ｜ 数据目录：${DATA_DIR}`);
  console.log('');
});
