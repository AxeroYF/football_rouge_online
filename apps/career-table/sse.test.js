import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeServer } from './server.js';
import { bank } from './bank.js';
import { createActivity } from './activity.js';

function openSse(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const events = [];
      const waiters = [];
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        while (buf.includes('\n\n')) {
          const idx = buf.indexOf('\n\n');
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (!raw.trim() || raw.startsWith(':') || raw.startsWith('retry:')) continue;
          let event = 'message';
          const dataLines = [];
          for (const line of raw.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (!dataLines.length) continue;
          let data;
          try {
            data = JSON.parse(dataLines.join('\n'));
          } catch {
            data = dataLines.join('\n');
          }
          const item = { event, data };
          if (waiters.length) {
            for (let k = 0; k < waiters.length; k++) {
              if (waiters[k].pred(item)) {
                const w = waiters.splice(k, 1)[0];
                clearTimeout(w.timer);
                w.resolve(item);
                return;
              }
            }
          }
          events.push(item);
        }
      });

      const next = (pred = () => true, timeoutMs = 4000) => {
        const hit = events.findIndex(pred);
        if (hit >= 0) return Promise.resolve(events.splice(hit, 1)[0]);
        return new Promise((resNext, rejNext) => {
          const timer = setTimeout(() => {
            const idx = waiters.findIndex((w) => w.resolve === resNext);
            if (idx >= 0) waiters.splice(idx, 1);
            rejNext(Error('SSE wait timeout'));
          }, timeoutMs);
          waiters.push({ pred, resolve: resNext, timer });
        });
      };

      resolve({
        status: res.statusCode,
        headers: res.headers,
        next,
        close: () => {
          req.destroy();
          res.destroy();
        }
      });
    });
    req.on('error', reject);
  });
}

async function postJson(base, body) {
  const res = await fetch(base + '/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: res.status, data: await res.json() };
}

test('SSE /events enforces auth/membership and pushes instant room transitions without polling', async () => {
  const srv = makeServer(null, 'demo');
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;

  try {
    const a = (await postJson(base, { action: 'login', name: 'SSE主队' })).data;
    const b = (await postJson(base, { action: 'login', name: 'SSE客队' })).data;
    const c = (await postJson(base, { action: 'login', name: 'SSE旁观' })).data;
    const { code } = (await postJson(base, { action: 'create', session: a.session })).data;

    // 401 bad session, 404 bad room, 403 non-member
    assert.equal((await fetch(`${base}/events?code=${code}&session=bad`)).status, 401);
    assert.equal((await fetch(`${base}/events?code=FFFFFF&session=${a.session}`)).status, 404);
    assert.equal((await fetch(`${base}/events?code=${code}&session=${c.session}`)).status, 403);

    const streamA = await openSse(`${base}/events?code=${code}&session=${a.session}`);
    try {
      assert.equal(streamA.status, 200);
      assert.equal(streamA.headers['content-type'], 'text/event-stream; charset=utf-8');
      assert.equal(streamA.headers['x-accel-buffering'], 'no');

      const init = await streamA.next((e) => e.event === 'state');
      assert.equal(init.data.phase, 'waiting');
      assert.equal(init.data.players.length, 1);

      // B joins -> A gets instant SSE push
      await postJson(base, { action: 'join', session: b.session, code });
      const joined = await streamA.next((e) => e.data.players?.length === 2);
      assert.equal(joined.data.players[1].name, 'SSE客队');

      // Both ready -> A gets instant play phase push
      await postJson(base, { action: 'ready', session: a.session, code, game: 0 });
      await postJson(base, { action: 'ready', session: b.session, code, game: 0 });
      const started = await streamA.next((e) => e.data.phase === 'play' && e.data.round === 1);
      assert.equal(started.data.me, 0);

      // B types -> A receives typing indicator via SSE
      await postJson(base, { action: 'typing', session: b.session, code, game: 1, round: 1, on: true });
      const typingEvt = await streamA.next((e) => e.data.players?.[1]?.typing === true);
      assert.equal(typingEvt.data.players[1].typing, true);

      // B guesses wrong -> A receives log entry via SSE
      await postJson(base, { action: 'guess', session: b.session, code, game: 1, round: 1, text: '不存在球员XYZ' });
      const wrongEvt = await streamA.next((e) => e.data.log?.some((x) => x.text === '不存在球员XYZ'));
      assert.equal(wrongEvt.data.phase, 'play');

      // A guesses right -> A receives immediate reveal + enriched answer card via SSE
      const q = bank.find(
        (x) => JSON.stringify(x.steps) === JSON.stringify(started.data.steps) && x.hint === started.data.hint
      );
      assert(q);
      const winRes = await postJson(base, { action: 'guess', session: a.session, code, game: 1, round: 1, text: q.name });
      assert.equal(winRes.status, 200);
      const revEvt = await streamA.next((e) => e.data.phase === 'reveal');
      assert.equal(revEvt.data.answer.name, q.name);
      assert.equal(revEvt.data.players[0].score, 1);
    } finally {
      streamA.close();
    }
  } finally {
    srv.close();
  }
});

test('SSE pushes host waiting-room updates immediately when guest accepts invite in activity mode', async () => {
  const state = {
    teams: ['a', 'b'].map((ownerId) => ({ ownerId, name: ownerId + ' FC' })),
    wallets: {},
    ledger: [],
    s4Packs: { inventory: {}, nextSequence: 1 }
  };
  const league = {
    state,
    save() {},
    wallet: (id) => (state.wallets[id] ??= { balance: 0 }),
    grantS4Pack() {},
    accountTeam: (id) => state.teams.find((t) => t.ownerId === id),
    equippedTeamBadge() {},
    equippedClubBadge() {}
  };
  const activity = createActivity({ account: (id) => ({ id, nickname: id }) }, league);
  const srv = http.createServer(activity.handle);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port + '/mini-game';

  try {
    const host = activity.bridge({ action: 'open', playerId: 'a' });
    const createRes = await fetch(base + '/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', session: host.session })
    });
    const { code } = await createRes.json();

    const streamA = await openSse(`${base}/events?code=${code}&session=${host.session}`);
    try {
      await streamA.next((e) => e.data.phase === 'waiting' && e.data.players.length === 1);

      await fetch(base + '/api', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'invite', session: host.session, code, targetId: 'b' })
      });
      const invEvt = await streamA.next((e) => Array.isArray(e.data.invited) && e.data.invited.includes('b'));
      assert(invEvt.data.invited.includes('b'));

      const pending = activity.bridge({ action: 'activity', playerId: 'b' });
      assert.equal(pending.invites.length, 1);
      activity.bridge({ action: 'acceptInvite', playerId: 'b', inviteId: pending.invites[0].id });

      const joinedEvt = await streamA.next((e) => e.data.players?.length === 2);
      assert.equal(joinedEvt.data.players[1].name, 'b');
    } finally {
      streamA.close();
    }
  } finally {
    activity.close();
    srv.close();
  }
});
