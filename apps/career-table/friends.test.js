import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeServer } from './server.js';

const listen = (s) =>
  new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));

test('YFFM friends API filters human league players, maps club/country/LLM avatars, and preserves invite hook', async () => {
  const mockYffm = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const x = JSON.parse(raw || '{}');

    if (req.url === '/api/versus/login') {
      const ok = x.password === 'ok';
      const idMap = { Axero: 'u-axero', 罗哥: 'u-luoge' };
      const pid = idMap[x.nickname] || 'u-other';
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          ok
            ? { ok: true, accountToken: 'tok-' + pid, profile: { id: pid, nickname: x.nickname } }
            : { ok: false, error: '密码错误' }
        )
      );
      return;
    }

    if (req.url === '/api/versus/league/standings') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          standings: {
            ownTeamId: x.playerId === 'u-axero' ? 't-axero' : 't-luoge',
            teams: [
              {
                id: 't-axero',
                name: '亚伯拉罕SL·茶百戏',
                equippedClubBadge: null,
                equippedBadge: { imageUrl: '/versus/assets/llm-badges/grok.svg' }
              },
              {
                id: 't-luoge',
                name: '武汉理工大学',
                equippedClubBadge: null,
                equippedBadge: { imageUrl: '/versus/assets/llm-badges/deepseek.svg' }
              }
            ]
          }
        })
      );
      return;
    }

    if (req.url === '/api/versus/league') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          league: {
            teams: [
              {
                id: 't-axero',
                name: '亚伯拉罕SL·茶百戏',
                division: 'A',
                isAi: false,
                ownerId: 'u-axero',
                ownerName: 'Axero',
                equippedBadge: { imageUrl: '/versus/assets/llm-badges/grok.svg' }
              },
              {
                id: 't-luoge',
                name: '武汉理工大学',
                division: 'A',
                isAi: false,
                ownerId: 'u-luoge',
                ownerName: '罗哥',
                equippedBadge: { imageUrl: '/versus/assets/llm-badges/deepseek.svg' }
              },
              {
                id: 't-madrid',
                name: '银河战舰',
                division: 'B',
                isAi: false,
                ownerId: 'u-madrid',
                ownerName: '皇马经理',
                equippedClubBadge: { imageUrl: '/versus/assets/club-badges/real-madrid.webp?v=1' }
              },
              {
                id: 't-cn',
                name: '国足之光',
                division: 'B',
                isAi: false,
                ownerId: 'u-cn',
                ownerName: '龙之队',
                equippedBadge: { imageUrl: '/versus/assets/country-badges/china.webp?v=1' }
              },
              {
                id: 't-ai-1',
                name: 'AI 机器人俱乐部',
                division: 'B',
                isAi: true,
                ownerId: null,
                ownerName: null
              }
            ]
          }
        })
      );
      return;
    }

    res.writeHead(404);
    res.end('{}');
  });

  const capturedInvites = [];
  const origin = await listen(mockYffm);
  const srv = makeServer(null, origin, {
    onInvite: async (payload) => {
      capturedInvites.push(payload);
      return {
        ok: true,
        implemented: false,
        status: 'stub',
        code: payload.room.code,
        targetId: payload.target.id,
        targetName: payload.target.name,
        message: `已触发对 ${payload.target.name} 的邀请接口（待接入推送）`
      };
    }
  });
  const base = await listen(srv);

  const post = async (body) => {
    const res = await fetch(base + '/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: res.status, data: await res.json() };
  };

  try {
    const ax = (await post({ action: 'login', name: 'Axero', password: 'ok' })).data;
    const lg = (await post({ action: 'login', name: '罗哥', password: 'ok' })).data;

    // Account token must never leak to client profile
    assert.equal('accountToken' in ax, false);
    assert.equal(ax.badge, '/cosmetic/llm/grok');

    // Fetch YFFM friends for Axero: AI clubs & self excluded; 罗哥 marked online; badges mapped accurately
    const fRes = await post({ action: 'friends', session: ax.session });
    assert.equal(fRes.status, 200);
    assert.equal(fRes.data.source, 'yffm');
    assert.equal(fRes.data.friends.length, 3);
    assert.deepEqual(
      fRes.data.friends.map((f) => [f.id, f.name, f.badge, f.division, f.online]),
      [
        ['u-luoge', '罗哥', '/cosmetic/llm/deepseek', 'A', true],
        ['u-madrid', '皇马经理', '/cosmetic/club/real-madrid', 'B', false],
        ['u-cn', '龙之队', '/cosmetic/country/china', 'B', false]
      ]
    );

    // Create room and trigger direct invite interface
    const created = (await post({ action: 'create', session: ax.session })).data;
    const inv = await post({
      action: 'invite',
      session: ax.session,
      code: created.code,
      targetId: 'u-luoge',
      targetName: '罗哥',
      targetTeamId: 't-luoge'
    });
    assert.equal(inv.status, 200);
    assert.equal(inv.data.ok, true);
    assert.equal(inv.data.code, created.code);
    assert.equal(inv.data.targetId, 'u-luoge');
    assert.equal(capturedInvites.length, 1);
    assert.equal(capturedInvites[0].from.name, 'Axero');
    assert.equal(capturedInvites[0].from.badge, '/cosmetic/llm/grok');
    assert.equal(capturedInvites[0].target.teamId, 't-luoge');

    // Once opponent joins (room full 2/2), inviting again must return 400
    await post({ action: 'join', session: lg.session, code: created.code });
    const fullInv = await post({
      action: 'invite',
      session: ax.session,
      code: created.code,
      targetId: 'u-madrid',
      targetName: '皇马经理'
    });
    assert.equal(fullInv.status, 400);
    assert.match(fullInv.data.error, /已满/);
  } finally {
    srv.close();
    mockYffm.close();
  }
});

test('demo mode exposes preview YFFM friends with registered avatars and reports unavailable direct invites outside the main game', async () => {
  const srv = makeServer(null, '');
  const base = await listen(srv);
  const post = async (body) => {
    const res = await fetch(base + '/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: res.status, data: await res.json() };
  };
  try {
    const u = (await post({ action: 'login', name: '测试经理' })).data;
    const fRes = await post({ action: 'friends', session: u.session });
    assert.equal(fRes.status, 200);
    assert.equal(fRes.data.source, 'demo');
    assert(fRes.data.friends.length >= 4);
    assert(fRes.data.friends.every((f) => f.badge && f.badge.startsWith('/cosmetic/')));

    const r = (await post({ action: 'create', session: u.session })).data;
    const inv = await post({
      action: 'invite',
      session: u.session,
      code: r.code,
      targetId: fRes.data.friends[0].id,
      targetName: fRes.data.friends[0].name
    });
    assert.equal(inv.status, 400);
    assert.match(inv.data.error, /mini-game/);
  } finally {
    srv.close();
  }
});
