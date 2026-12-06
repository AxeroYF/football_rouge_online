import http from 'node:http';
import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { bank, badgePath } from './bank.js';
import { room, join, leave, act, view, ROLE_CLUE_AT_MS, NATIONALITY_CLUE_AT_MS } from './engine.js';
import { profiles } from './profiles.js';
import { enrichCard, registerCardIdentityRoutes } from './card-catalog.js';
import { poolCatalog, poolSummary } from './pools.js';
import { dispatchFriendInvite } from './friends.js';

const files = new Map([
  ['/', 'index.html'],
  ['/style.css', 'style.css'],
  ['/client.js', 'client.js'],
  ['/sfx.js', 'sfx.js'],
  ['/invite-ui.js', 'invite-ui.js']
]);

const bankById = new Map(bank.map((q) => [q.id, q]));

for (const q of bank) {
  if (q.art) files.set('/art/' + q.id, '../../' + q.art);
  for (const s of q.steps) files.set('/badge/' + s.badge, badgePath(s.badge));
}
for (const g of ['a', 'b', 's', 'c']) {
  for (const part of ['frame', 'background', 'plate']) {
    files.set(
      '/frame/' + g + '-' + part,
      '../../versus/public/assets/card-frames/shield-v1/' + g + '-' + part + '.svg'
    );
  }
}
registerCardIdentityRoutes(files);

// Public promotional card wall items (full YFFM1 shield card visuals, no career steps or aliases)
const sArt = bank.filter((q) => q.art && q.grade === 'S').slice(0, 12);
const aArt = bank.filter((q) => q.art && q.grade === 'A').slice(0, 12);
const showcase = [];
for (let idx = 0; idx < Math.max(sArt.length, aArt.length); idx++) {
  if (sArt[idx]) showcase.push(sArt[idx]);
  if (aArt[idx]) showcase.push(aArt[idx]);
}


const MIME = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  png: 'image/png'
};

export function makeServer(file, origin, options = {}) {
  const rooms = options.rooms ?? new Map();
  const accounts = options.accounts ?? profiles(file, origin);
  const inviteHandler =
    typeof options?.onInvite === 'function' ? options.onInvite : dispatchFriendInvite;
  const streams = new Map();
  const roomTimers = new Map();

  const nowMs = () => options.now?.() ?? Date.now();

  const cardFor = card => enrichCard(card, options.mainArt);
  const buildSnapshot = (r, i, u, t) => {
    options.finalize?.(r, t);
    const snapshot = view(r, i, t);
    snapshot.sequence = r.sequence = (r.sequence ?? 0) + 1;
    options.annotate?.(r, u, snapshot);
    if (snapshot.answer) snapshot.answer = cardFor(snapshot.answer);
    if (snapshot.phase === 'done' && Array.isArray(snapshot.history)) {
      snapshot.history = snapshot.history.map((item) => {
        const q = bankById.get(item.id);
        return q
          ? {
              ...item,
              card: cardFor({
                id: q.id,
                name: q.name,
                grade: q.grade,
                role: q.role,
                portrait: !!q.art
              })
            }
          : item;
      });
    }
    return snapshot;
  };

  const clearRoomTimer = (roomCode) => {
    const timer = roomTimers.get(roomCode);
    if (timer) {
      clearTimeout(timer);
      roomTimers.delete(roomCode);
    }
  };

  const removeSubscriber = (roomCode, sub) => {
    const subs = streams.get(roomCode);
    if (!subs) return;
    subs.delete(sub);
    if (subs.size === 0) {
      streams.delete(roomCode);
      clearRoomTimer(roomCode);
    }
  };

  const writeSse = (res, event, payload) => {
    if (res.writableEnded || res.destroyed) return false;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      return true;
    } catch {
      return false;
    }
  };

  const scheduleRoom = (roomCode) => {
    clearRoomTimer(roomCode);
    const subs = streams.get(roomCode);
    if (!subs || subs.size === 0) return;
    const r = rooms.get(roomCode);
    if (!r) return;
    const t = nowMs();
    let nextAt = Infinity;
    if (r.phase === 'play') {
      const candidates = [r.end - ROLE_CLUE_AT_MS, r.end - NATIONALITY_CLUE_AT_MS, r.end];
      for (const p of r.players) {
        if (p.typing > t) candidates.push(p.typing);
      }
      for (const at of candidates) {
        if (at > t && at < nextAt) nextAt = at;
      }
    } else if (r.phase === 'reveal') {
      if (r.end > t) nextAt = r.end;
    }
    if (!Number.isFinite(nextAt)) return;
    const delay = Math.min(60000, Math.max(15, nextAt - t + 20));
    const timer = setTimeout(() => {
      roomTimers.delete(roomCode);
      broadcastRoom(roomCode);
    }, delay);
    timer.unref?.();
    roomTimers.set(roomCode, timer);
  };

  const broadcastRoom = (roomCode) => {
    const subs = streams.get(roomCode);
    if (!subs || subs.size === 0) {
      clearRoomTimer(roomCode);
      return;
    }
    const t = nowMs();
    const r = rooms.get(roomCode);
    if (!r || t - r.active > 1800000) {
      if (r && !options.finalize) rooms.delete(roomCode);
      for (const sub of [...subs]) {
        writeSse(sub.res, 'closed', { error: '房间已过期' });
        try {
          sub.res.end();
        } catch {}
        removeSubscriber(roomCode, sub);
      }
      return;
    }
    options.finalize?.(r, t);
    for (const sub of [...subs]) {
      const idx = r.players.findIndex((p) => p.owner === sub.u.id);
      if (idx < 0) {
        writeSse(sub.res, 'closed', { error: '请先加入房间' });
        try {
          sub.res.end();
        } catch {}
        removeSubscriber(roomCode, sub);
        continue;
      }
      const snap = buildSnapshot(r, idx, sub.u, t);
      if (!writeSse(sub.res, 'state', snap)) {
        removeSubscriber(roomCode, sub);
      }
    }
    scheduleRoom(roomCode);
  };

  const heartbeat = setInterval(() => {
    for (const [roomCode, subs] of [...streams]) {
      for (const sub of [...subs]) {
        if (sub.res.writableEnded || sub.res.destroyed) {
          removeSubscriber(roomCode, sub);
          continue;
        }
        try {
          if (!accounts.user({ session: sub.session })) {
            writeSse(sub.res, 'auth', { error: '请重新登录' });
            sub.res.end();
            removeSubscriber(roomCode, sub);
            continue;
          }
          sub.res.write(': keepalive\n\n');
        } catch {
          removeSubscriber(roomCode, sub);
        }
      }
    }
  }, 15000);
  heartbeat.unref?.();

  const closeStreams = () => {
    clearInterval(heartbeat);
    for (const timer of roomTimers.values()) clearTimeout(timer);
    roomTimers.clear();
    for (const subs of streams.values()) {
      for (const sub of subs) {
        try {
          sub.res.end();
        } catch {}
      }
    }
    streams.clear();
  };

  const server = http.createServer(async (req, res) => {
    const json = (x, status = 200) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end(JSON.stringify(x));
    };

    try {
      const parsed = new URL(req.url, 'http://localhost');
      const url = parsed.pathname;
      if (req.method === 'GET' && files.has(url)) {
        const f = files.get(url);
        const data = await fs.readFile(new URL(f, import.meta.url));
        const ext = f.split('.').pop();
        const isAppShell = ext === 'html' || ext === 'css' || ext === 'js';
        res.writeHead(200, {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Cache-Control': isAppShell ? 'no-cache' : 'public, max-age=86400'
        });
        return res.end(data);
      }

      if (req.method === 'GET' && url === '/events') {
        const sessionParam = parsed.searchParams.get('session') || '';
        const roomCode = (parsed.searchParams.get('code') || '').trim().toUpperCase();
        const u = accounts.user({ session: sessionParam });
        if (!u) return json({ error: '请重新登录' }, 401);
        const t = nowMs();
        const r = rooms.get(roomCode);
        if (!r || t - r.active > 1800000) {
          if (r && !options.finalize) rooms.delete(roomCode);
          return json({ error: '房间不存在或已过期' }, 404);
        }
        const i = r.players.findIndex((p) => p.owner === u.id);
        if (i < 0) return json({ error: '请先加入房间' }, 403);
        r.active = t;

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.flushHeaders?.();
        res.write('retry: 1500\n\n');

        const sub = { res, u, session: sessionParam };
        let subs = streams.get(roomCode);
        if (!subs) {
          subs = new Set();
          streams.set(roomCode, subs);
        }
        subs.add(sub);

        const cleanup = () => removeSubscriber(roomCode, sub);
        req.on('close', cleanup);
        res.on('close', cleanup);

        const snap = buildSnapshot(r, i, u, t);
        if (writeSse(res, 'state', snap)) {
          scheduleRoom(roomCode);
        } else {
          cleanup();
        }
        return;
      }

      if (
        url !== '/api' ||
        req.method !== 'POST' ||
        !req.headers['content-type']?.startsWith('application/json')
      ) {
        return json({}, 404);
      }

      let raw = '';
      req.setEncoding('utf8');
      for await (const c of req) {
        raw += c;
        if (raw.length > 2048) throw Error('请求过长');
      }

      const b = JSON.parse(raw);
      const t = options.now?.() ?? Date.now();
      for (const [k, r] of rooms) {
        if (t - r.active > 1800000 && !options.finalize) rooms.delete(k);
      }

      if (b.action === 'mode') {
        return json({
          mode: accounts.mode,
          activity: !!options.messages,
          questions: bank.length,
          showcase: showcase.map(q => cardFor({ ...q, portrait: true })),
          pools: poolCatalog()
        });
      }
      if (b.action === 'login') return json(await accounts.login(b));

      const u = accounts.user(b);
      if (!u) return json({ error: '请重新登录' }, 401);
      if (options.messages && ['activity','acceptInvite','declineInvite'].includes(b.action)) return json(options.messages(u,b));
      if (b.action === 'profile') return json(accounts.read(u));
      if (b.action === 'friends') return json(await accounts.friends(u, { force: b.force === true }));

      if (!['leave', 'invite', 'create', 'join', 'poll', 'ready', 'typing', 'pass', 'guess'].includes(b.action)) {
        throw Error('未知操作');
      }

      let r = rooms.get(b.code);
      if (b.action === 'create') {
        if (rooms.size >= 100) throw Error('房间数量已达上限');
        let c;
        do {
          c = randomBytes(3).toString('hex').toUpperCase();
        } while (rooms.has(c));
        r = room(c, b.pool);
        r.active=t; rooms.set(c, r);
      }
      if (!r) return json({ error: '房间不存在或已过期' }, 404);

      let i = r.players.findIndex((p) => p.owner === u.id);
      if (['join', 'create'].includes(b.action) && i < 0) {
        join(r, u.name, { badge: u.badge, clubName: u.clubName });
        i = r.players.length - 1;
        r.players[i].owner = u.id;
      }
      if (i < 0) return json({ error: '请先加入房间' }, 403);

      if(options.finalize && t-r.active>1800000) return json({error:'房间已过期'},404);
      options.finalize?.(r,t);
      r.active = t;
      if (b.action === 'leave') {
        leave(r, i);
        if (!r.players.length) rooms.delete(r.code);
        options.prune?.();
        for (const sub of [...(streams.get(r.code) ?? [])]) {
          if (sub.u.id !== u.id) continue;
          writeSse(sub.res, 'closed', { left: true });
          sub.res.end();
          removeSubscriber(r.code, sub);
        }
        broadcastRoom(r.code);
        return json({ ok: true });
      }
      if (b.action === 'invite') {
        if (r.players.length >= 2) throw Error('房间已满');
        const targetId = typeof b.targetId === 'string' ? b.targetId.trim().slice(0, 80) : '';
        if (!targetId) throw Error('请选择要邀请的好友');
        const targetName =
          typeof b.targetName === 'string' && b.targetName.trim()
            ? b.targetName.trim().slice(0, 30)
            : targetId;
        const targetTeamId =
          typeof b.targetTeamId === 'string' ? b.targetTeamId.trim().slice(0, 80) : '';
        const receipt = await inviteHandler({
          from: {
            id: u.id,
            playerId: u.playerId || u.id,
            name: u.name,
            ...(u.clubName ? { clubName: u.clubName } : {}),
            ...(u.badge ? { badge: u.badge } : {})
          },
          target: {
            id: targetId,
            teamId: targetTeamId,
            name: targetName
          },
          room: {
            code: r.code,
            pool: poolSummary(r.pool)
          }
        });
        broadcastRoom(r.code);
        return json(receipt);
      }
      if (!['join', 'create', 'poll'].includes(b.action)) act(r, i, b, t);
      const snapshot = buildSnapshot(r, i, u, t);
      if (b.action !== 'poll') broadcastRoom(r.code);
      json(snapshot);
    } catch (e) {
      json({ error: e.code ? '资源读取失败' : e.message }, 400);
    }
  });

  server.notifyRoom = (roomCode) => broadcastRoom(roomCode);
  server.closeStreams = closeStreams;
  server.on('close', () => {
    closeStreams();
    accounts.close();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  makeServer().listen(Number(process.env.PORT || 49397), '127.0.0.1', () => {
    console.log('Career Table ready');
  });
}
