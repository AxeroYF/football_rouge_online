import test from 'node:test';
import assert from 'node:assert/strict';
import { makeServer } from './server.js';
import { room, join, act, view } from './engine.js';
import { bank, matches, norm } from './bank.js';
import { poolMeta, filterBank, poolSummary, poolCatalog } from './pools.js';

test('pools cover all 559 released players and support dual-dimension filtering', () => {
  const cat = poolCatalog();
  assert.equal(cat.minSize, 5);
  assert.deepEqual(cat.defaultCreate, { fame: 'standard', decades: [] });

  const fameCounts = { T1: 0, T2: 0, T3: 0, T4: 0 };
  const decCounts = { pre60: 0, '60s': 0, '70s': 0, '80s': 0, '90s': 0, '00s': 0 };
  for (const q of bank) {
    const m = poolMeta(q.id);
    assert(m, 'missing pool meta for ' + q.id);
    fameCounts[m.fame]++;
    decCounts[m.decade]++;
  }
  assert.deepEqual(fameCounts, { T1: 137, T2: 148, T3: 144, T4: 130 });
  assert.deepEqual(decCounts, { pre60: 39, '60s': 26, '70s': 81, '80s': 89, '90s': 234, '00s': 90 });

  assert.equal(filterBank({ fame: 'easy', decades: [] }).length, 137);
  assert.equal(filterBank({ fame: 'standard', decades: [] }).length, 285);
  assert.equal(filterBank({ fame: 'hard', decades: [] }).length, 429);
  assert.equal(filterBank({ fame: 'all', decades: [] }).length, 559);
  assert.equal(poolSummary({ fame: 'easy', decades: ['80s'] }).count, 44);
  assert.equal(poolSummary({ fame: 'standard', decades: ['90s', '00s'] }).count, 121);
  assert.equal(poolSummary({ fame: 'hard', decades: ['70s', '80s'] }).count, 164);

  // All 6 decades selected normalizes back to [] (all decades)
  const allDec = poolSummary({ fame: 'standard', decades: ['pre60', '60s', '70s', '80s', '90s', '00s'] });
  assert.deepEqual(allDec.decades, []);
  assert.equal(allDec.decadeLabel, '全年代');
  assert.equal(allDec.count, 285);

  const r = room('POOL1', { fame: 'easy', decades: ['80s'] });
  join(r, '甲');
  join(r, '乙');
  act(r, 0, { action: 'ready', game: 0 }, 1000);
  act(r, 1, { action: 'ready', game: 0 }, 1000);
  assert.equal(r.deck.length, 5);
  assert.equal(new Set(r.deck.map((q) => q.id)).size, 5);
  for (const q of r.deck) {
    const m = poolMeta(q.id);
    assert.equal(m.fame, 'T1', q.id);
    assert.equal(m.decade, '80s', q.id);
  }
  assert.deepEqual(view(r, 0, 1500).pool, {
    fame: 'easy',
    fameLabel: '简单',
    decades: ['80s'],
    decadeLabel: '80后',
    label: '简单 · 80后',
    count: 44
  });

  assert.throws(() => room('BAD1', { fame: 'unknown', decades: [] }), /未知的难度档位/);
  assert.throws(() => room('BAD2', { fame: 'easy', decades: ['50s'] }), /未知的球员年代/);
});

test('HTTP create room with dual-dimension pool propagates pool tag and filters drawn questions', async () => {
  const s = makeServer(null, '');
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + s.address().port;
  const post = async (body) => {
    const res = await fetch(base + '/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: res.status, data: await res.json() };
  };
  try {
    const u1 = (await post({ action: 'login', name: '房主' })).data;
    const u2 = (await post({ action: 'login', name: '客队' })).data;

    const bad = await post({ action: 'create', session: u1.session, pool: { fame: 'nope', decades: [] } });
    assert.equal(bad.status, 400);

    const created = await post({
      action: 'create',
      session: u1.session,
      pool: { fame: 'standard', decades: ['70s', '80s'] }
    });
    assert.equal(created.status, 200);
    assert.deepEqual(created.data.pool, {
      fame: 'standard',
      fameLabel: '标准',
      decades: ['70s', '80s'],
      decadeLabel: '70后/80后',
      label: '标准 · 70后/80后',
      count: 132
    });

    const code = created.data.code;
    const joined = await post({ action: 'join', session: u2.session, code });
    assert.equal(joined.status, 200);
    assert.equal(joined.data.pool.label, '标准 · 70后/80后');

    await post({ action: 'ready', session: u1.session, code, game: 0 });
    const started = await post({ action: 'ready', session: u2.session, code, game: 0 });
    assert.equal(started.data.phase, 'play');
    assert.equal(started.data.pool.count, 132);
    const matched = bank.filter(
      (q) => JSON.stringify(q.steps) === JSON.stringify(started.data.steps) && q.hint === started.data.hint
    );
    assert(matched.length >= 1);
    assert(
      matched.some((q) => {
        const m = poolMeta(q.id);
        return ['T1', 'T2'].includes(m.fame) && ['70s', '80s'].includes(m.decade);
      }),
      'drawn question must belong to standard 70s/80s pool'
    );
  } finally {
    s.close();
  }
});

test('common names, transliteration fixes, and nicknames pass via engine without near-name collisions', () => {
  // 1. All 9 T1 players tested by the user pass immediately through engine guess()
  const nineT1 = [
    ['罗本', 's4-dlc2-20260803-022'],
    ['托蒂', 's4-dlc-20260731-021'],
    ['范佩西', 's4-dlc-20260731-039'],
    ['巴乔', 's4-dlc2-20260803-064'],
    ['菲戈', 's4-retired-luis-figo'],
    ['贝尔', 's4-dlc-20260731-002'],
    ['皮耶罗', 's4-dlc2-20260803-071'],
    ['比利亚', 's4-dlc-20260731-026'],
    ['劳尔', 's4-dlc-20260731-054']
  ];
  for (const [guessText, expectedId] of nineT1) {
    const q = bank.find((x) => x.id === expectedId);
    assert(q, 'missing ' + expectedId);
    const r = room('T1CHK', { fame: 'easy', decades: [] });
    join(r, '甲');
    join(r, '乙');
    act(r, 0, { action: 'ready', game: 0 }, 1000);
    act(r, 1, { action: 'ready', game: 0 }, 1000);
    r.deck[0] = q;
    r.q = q;
    act(r, 0, { action: 'guess', text: guessText, game: 1, round: 1 }, 2000);
    const snap = view(r, 0, 2100);
    assert.equal(snap.phase, 'reveal', `${guessText} must reveal ${q.name}`);
    assert.equal(snap.answer.id, expectedId, `${guessText} must match ${expectedId}`);
    assert.equal(snap.players[0].score, 1);
  }

  // 2. Spot-check transliteration fixes, English surnames, and Chinese fan nicknames
  const spotChecks = [
    ['德利赫特', 's4-fc26-235243'],
    ['德里赫特', 's4-fc26-235243'],
    ['施魏因施泰格', 's4-dlc3-20260808-037'],
    ['小猪', 's4-dlc3-20260808-037'],
    ['施洛特贝克', 's4-fc26-247819'],
    ['科纳特', 's4-fc26-237678'],
    ['坎塞洛', 's4-fc26-210514'],
    ['奥利塞', 's4-fc26-247827'],
    ['法比安鲁伊斯', 's4-fc26-226271'],
    ['奥蓬达', 's4-fc26-243580'],
    ['范德文', 's4-fc26-264453'],
    ['热苏斯', 's4-fc26-230666'],
    ['利扎拉祖', 's4-dlc3-20260808-003'],
    ['梅雷特', 's4-fc26-225116'],
    ['鲍文', 's4-fc26-224371'],
    ['洛博特卡', 's4-fc26-216435'],
    ['克莱因丁斯特', 's4-fc26-214096'],
    ['米伦科维奇', 's4-fc26-238095'],
    ['莱万', 's4-fc26-188545'],
    ['皮克', 's4-dlc-20260731-004'],
    ['阿尔维斯', 's4-dlc-20260731-005'],
    ['弟媳', 's4-dlc-20260731-015'],
    ['B席', 's4-fc26-218667'],
    ['D席', 's4-dlc3-20260808-043'],
    ['阿隆索', 's4-dlc-20260731-034'],
    ['二娃', 's4-dlc-20260731-035'],
    ['老穆勒', 's4-dlc-20260731-029'],
    ['斯内德', 's4-dlc2-20260803-026'],
    ['小马哥', 's4-dlc-20260731-037'],
    ['卡洛斯', 's4-retired-roberto-carlos'],
    ['维阿', 's4-dlc3-20260808-020'],
    ['贝斯特', 's4-retired-george-best'],
    ['拉亚', 's4-fc26-220901'],
    ['范大将军', 'cn-003'],
    ['武球王', 'cn-037'],
    ['埃尔克森', 'cn-042'],
    ['李玮峰', 'cn-011'],
    ['Robben', 's4-dlc2-20260803-022'],
    ['Totti', 's4-dlc-20260731-021'],
    ['van Persie', 's4-dlc-20260731-039'],
    ['Baggio', 's4-dlc2-20260803-064'],
    ['Figo', 's4-retired-luis-figo'],
    ['Bale', 's4-dlc-20260731-002'],
    ['Del Piero', 's4-dlc2-20260803-071'],
    ['Villa', 's4-dlc-20260731-026'],
    ['Raul', 's4-dlc-20260731-054'],
    ['VVD', 's4-fc26-203376']
  ];
  for (const [text, expectedId] of spotChecks) {
    const hits = bank.filter((q) => matches(q, text));
    assert.deepEqual(hits.map((q) => q.id), [expectedId], `expected "${text}" to uniquely match ${expectedId}`);
  }

  // 3. Global zero-new-collision invariant across all 559 players
  const allowedHomonyms = new Set(['埃德松', 'ederson', '米林科维奇', 'savio']);
  const owners = new Map();
  for (const q of bank) {
    for (const a of q.aliases) {
      const k = norm(a);
      assert(k, 'empty normalized alias on ' + q.id);
      if (!owners.has(k)) owners.set(k, new Set());
      owners.get(k).add(q.id);
    }
  }
  const unexpectedCollisions = [...owners.entries()]
    .filter(([k, ids]) => ids.size > 1 && !allowedHomonyms.has(k))
    .map(([k, ids]) => `${k}: ${[...ids].join(',')}`);
  assert.deepEqual(unexpectedCollisions, [], 'unexpected alias collisions');

  // 4. Explicit near-name anti-confusion checks
  const mustMatchNone = [
    '穆勒', '席尔瓦', '马丁内斯', '图拉姆', '费尔南德斯', '科斯塔',
    '迪亚斯', '内维斯', '威廉姆斯', '基恩', '戴维斯', '纳瓦斯', '桑切斯', '戈麦斯'
  ];
  for (const amb of mustMatchNone) {
    assert.deepEqual(bank.filter((q) => matches(q, amb)).map((q) => q.id), [], `"${amb}" must remain ambiguous (0 matches)`);
  }
  const uniqueOwners = [
    ['罗纳尔多', 'legend-ronaldo-nazario'],
    ['托雷斯', 's4-retired-fernando-torres'],
    ['拉莫斯', 's4-dlc-20260731-001'],
    ['科曼', 's4-fc26-213345'],
    ['怀特', 's4-fc26-236015'],
    ['托尼', 's4-dlc3-20260808-031'],
    ['佩德罗', 's4-dlc-20260731-007'],
    ['加西亚', 's4-fc26-228813'],
    ['莫雷诺', 's4-fc26-208093']
  ];
  for (const [text, ownerId] of uniqueOwners) {
    assert.deepEqual(bank.filter((q) => matches(q, text)).map((q) => q.id), [ownerId], `"${text}" must only match ${ownerId}`);
  }
});
