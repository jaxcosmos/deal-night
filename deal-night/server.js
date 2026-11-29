'use strict';
// Deal Night server: rooms with join codes, live updates over Server-Sent Events.
// No dependencies - runs on plain Node 18+.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Game, GameError, RULES, COLORS, DEFAULT_SETTINGS, ACTION_INFO, TRACK_TOTALS, cleanSettings } = require('./game');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const rooms = new Map();
const META = { rules: RULES, colors: COLORS, defaults: DEFAULT_SETTINGS, actions: ACTION_INFO, trackTotals: TRACK_TOTALS };

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}
const newToken = () => crypto.randomBytes(16).toString('hex');
const newId = () => crypto.randomBytes(4).toString('hex');

function cleanName(n) {
  n = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
  if (!n) throw new GameError('Enter a nickname.');
  return n;
}

function roomView(room, pid) {
  return {
    you: pid,
    room: {
      code: room.code, hostId: room.hostId, settings: room.settings, state: room.game ? 'game' : 'lobby',
      players: room.players.map((p) => ({ id: p.id, name: p.name, connected: p.clients.size > 0 })),
    },
    game: room.game ? room.game.view(pid) : null,
    meta: META,
    serverTime: Date.now(),
  };
}

function broadcast(room) {
  room.lastActive = Date.now();
  for (const p of room.players) {
    if (!p.clients.size) continue;
    const msg = `data: ${JSON.stringify(roomView(room, p.id))}\n\n`;
    for (const res of p.clients) res.write(msg);
  }
}

function auth(body) {
  const room = rooms.get(String(body.code || '').toUpperCase());
  if (!room) throw new GameError('Room not found. Check the code.');
  const p = room.players.find((x) => x.token === body.token);
  if (!p) throw new GameError('You are not in this room.');
  return { room, p };
}

const api = {
  create(body) {
    const name = cleanName(body.name);
    const code = newCode();
    const p = { id: newId(), token: newToken(), name, clients: new Set() };
    const room = { code, hostId: p.id, players: [p], settings: cleanSettings(body.settings), game: null, lastActive: Date.now() };
    rooms.set(code, room);
    return { code, token: p.token };
  },
  join(body) {
    const room = rooms.get(String(body.code || '').trim().toUpperCase());
    if (!room) throw new GameError('Room not found. Check the code.');
    const name = cleanName(body.name);
    if (room.game) {
      // allow rejoining a running game by taking over a seat with the same name that is offline
      const seat = room.players.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (seat && !seat.clients.size) { seat.token = newToken(); broadcast(room); return { code: room.code, token: seat.token }; }
      throw new GameError('That game has already started. To rejoin, use the same nickname you had.');
    }
    if (room.players.length >= 5) throw new GameError('That room is full (5 players max).');
    if (room.players.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new GameError('Someone in that room already has that nickname.');
    const p = { id: newId(), token: newToken(), name, clients: new Set() };
    room.players.push(p);
    broadcast(room);
    return { code: room.code, token: p.token };
  },
  resume(body) { const { room } = auth(body); return { code: room.code }; },
  settings(body) {
    const { room, p } = auth(body);
    if (p.id !== room.hostId) throw new GameError('Only the host can change rules.');
    if (room.game) throw new GameError('The game has already started.');
    room.settings = cleanSettings(body.settings);
    broadcast(room);
    return {};
  },
  start(body) {
    const { room, p } = auth(body);
    if (p.id !== room.hostId) throw new GameError('Only the host can start.');
    if (room.game) throw new GameError('Already started.');
    if (room.players.length < 2) throw new GameError('You need at least 2 players.');
    room.game = new Game(room.players.map((x) => ({ id: x.id, name: x.name })), room.settings);
    broadcast(room);
    return {};
  },
  toLobby(body) {
    const { room, p } = auth(body);
    if (p.id !== room.hostId) throw new GameError('Only the host can do that.');
    room.game = null;
    broadcast(room);
    return {};
  },
  leave(body) {
    const { room, p } = auth(body);
    if (room.game) throw new GameError("You can't leave during a game. The host can end the game.");
    removePlayer(room, p);
    return {};
  },
  kick(body) {
    const { room, p } = auth(body);
    if (p.id !== room.hostId) throw new GameError('Only the host can remove players.');
    if (room.game) throw new GameError('End the game first.');
    const t = room.players.find((x) => x.id === body.playerId);
    if (t && t.id !== p.id) removePlayer(room, t);
    return {};
  },
  action(body) {
    const { room, p } = auth(body);
    if (!room.game) throw new GameError('The game has not started.');
    room.game.act(p.id, body.action);
    broadcast(room);
    return {};
  },
  ping(body) { auth(body); return {}; },
};

function removePlayer(room, p) {
  room.players = room.players.filter((x) => x !== p);
  for (const res of p.clients) { res.write('event: kicked\ndata: {}\n\n'); res.end(); }
  if (!room.players.length) { rooms.delete(room.code); return; }
  if (room.hostId === p.id) room.hostId = room.players[0].id;
  broadcast(room);
}

function sendJSON(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') return sendJSON(res, 200, { ok: true, rooms: rooms.size });
  if (url.pathname === '/api/events' && req.method === 'GET') {
    let ctx;
    try { ctx = auth({ code: url.searchParams.get('code'), token: url.searchParams.get('token') }); }
    catch (e) { return sendJSON(res, 404, { error: e.message }); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    ctx.p.clients.add(res);
    broadcast(ctx.room);
    req.on('close', () => {
      ctx.p.clients.delete(res);
      if (rooms.has(ctx.room.code)) broadcast(ctx.room);
    });
    return;
  }
  if (url.pathname.startsWith('/api/') && req.method === 'POST') {
    const fn = api[url.pathname.slice(5)];
    if (!fn) return sendJSON(res, 404, { error: 'Unknown endpoint' });
    let raw = '';
    req.on('data', (d) => { raw += d; if (raw.length > 65536) req.destroy(); });
    req.on('end', () => {
      try {
        const body = raw ? JSON.parse(raw) : {};
        sendJSON(res, 200, fn(body) || {});
      } catch (e) {
        if (e instanceof GameError || e instanceof SyntaxError) sendJSON(res, 400, { error: e.message });
        else { console.error(e); sendJSON(res, 500, { error: 'Server error: ' + e.message }); }
      }
    });
    return;
  }
  if (req.method === 'GET') return serveStatic(req, res, url.pathname);
  res.writeHead(405); res.end();
});

// No-prompt timers
setInterval(() => {
  for (const room of rooms.values()) {
    if (!room.game) continue;
    try { if (room.game.tick()) broadcast(room); }
    catch (e) { console.error('tick error', e); }
  }
}, 250);

// keep SSE connections alive through proxies
setInterval(() => {
  for (const room of rooms.values()) for (const p of room.players) for (const res of p.clients) res.write(': ping\n\n');
}, 20000);

// clean up idle rooms after 8 hours
setInterval(() => {
  const cutoff = Date.now() - 8 * 3600 * 1000;
  for (const [code, room] of rooms) if (room.lastActive < cutoff) {
    for (const p of room.players) for (const res of p.clients) res.end();
    rooms.delete(code);
  }
}, 10 * 60 * 1000);

server.listen(PORT, () => console.log(`Deal Night running on http://localhost:${PORT}`));
