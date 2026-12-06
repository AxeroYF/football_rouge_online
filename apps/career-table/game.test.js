import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { room, join, act, view } from './engine.js';
import { bank, matches, badgePath } from './bank.js';
import { poolMeta, filterBank, poolSummary, poolCatalog } from './pools.js';
import { enrichCard } from './card-catalog.js';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REAL_PLAYER_BY_ID } from '../../versus/player-pool.js';
import { profiles, DEFAULT_YFFM_ORIGIN } from './profiles.js';

test('published portraits and crops override archived A/B data on the shared server',()=>{
  for(const grade of ['A','B']){
    const q=bank.find(q=>q.grade===grade && !q.art && REAL_PLAYER_BY_ID[q.id]);
    assert(q);
    const player=REAL_PLAYER_BY_ID[q.id], original=Object.getOwnPropertyDescriptor(player,'cardProfile');
    try{
      const imageUrl='/versus/player_profiles/webp/new.webp?v=1234567890ab';
      player.cardProfile={imageUrl,xPercent:40,yPercent:52,widthPercent:154};
      const shown=enrichCard(q,true);
      assert.equal(shown.portrait,true);
      assert.equal(shown.portraitUrl,imageUrl);
      assert.deepEqual(shown.profile,{x:40,y:52,width:154});
      assert.equal(enrichCard(q).portraitUrl,undefined);
    }finally{
      if(original)Object.defineProperty(player,'cardProfile',original);
      else delete player.cardProfile;
    }
  }
  const q=bank.find(q=>q.id==='s4-retired-gennaro-gattuso');
  assert(enrichCard(q,true).portraitUrl.includes('/Gattuso.webp'));
});

function game() {
  const r = room('A');
  for (let i = 0; i < 2; i++) {
    join(r, 'test', i);
    act(r, i, { action: 'ready', game: 0 }, 1000);
  }
  return r;
}

const doIt = (r, i, action, text, t = 1500) =>
  act(r, i, { action, text, on: true, game: r.game, round: r.round }, t);

test('shuffle draws five distinct questions', () => {
  assert.equal(new Set(game().deck.map(q => q.id)).size, 5);
});

test('difficulty and birth-decade pools cover all 559 players and filter room decks accurately', () => {
  const cat = poolCatalog();
  assert.equal(cat.minSize, 5);
  assert.deepEqual(cat.defaultCreate, { fame: 'standard', decades: [] });

  // Exact counts across both dimensions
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

  // Cumulative fame presets and dual-dimension intersections
  assert.equal(filterBank({ fame: 'easy', decades: [] }).length, 137);
  assert.equal(filterBank({ fame: 'standard', decades: [] }).length, 285);
  assert.equal(filterBank({ fame: 'hard', decades: [] }).length, 429);
  assert.equal(filterBank({ fame: 'all', decades: [] }).length, 559);
  assert.equal(poolSummary({ fame: 'easy', decades: ['80s'] }).count, 44);
  assert.equal(poolSummary({ fame: 'standard', decades: ['90s', '00s'] }).count, 121);
  assert.equal(poolSummary({ fame: 'hard', decades: ['70s', '80s'] }).count, 164);

  // Room created with dual-dimension filter draws strictly from that subset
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
  const snap = view(r, 0, 1500);
  assert.deepEqual(snap.pool, {
    fame: 'easy',
    fameLabel: '简单',
    decades: ['80s'],
    decadeLabel: '80后',
    label: '简单 · 80后',
    count: 44
  });

  // Invalid inputs rejected cleanly
  assert.throws(() => room('BAD1', { fame: 'unknown', decades: [] }), /未知的难度档位/);
  assert.throws(() => room('BAD2', { fame: 'easy', decades: ['50s'] }), /未知的球员年代/);
});

test('80s each plus timed clues and reveal, stale submission rejected', () => {
  const r = game();
  const maldini = bank.find(q => q.id === 's4-retired-paolo-maldini');
  r.deck = [maldini, ...bank.filter(q => q !== maldini).slice(0, 4)];
  r.q = r.deck[0];
  assert.equal(view(r, 0, 1000).hint, '位置 CB · 1968 年生');
  assert.equal(bank.find(q => q.id === 's4-retired-franco-baresi').hint, '位置 CB · 1960 年生');
  // Before 50s remaining (e.g. 50001ms left): no timed clues leaked
  assert.equal(view(r, 0, 30999).clues, null);
  // At 50s remaining (30s elapsed): primary role unlocked, nationality still hidden
  const at50 = view(r, 0, 31000);
  assert.equal(at50.remaining, 50000);
  assert.equal(at50.clues?.role, r.q.role);
  assert.equal(at50.clues?.nationality, undefined);
  // Just above 20s remaining: nationality still hidden
  assert.equal(view(r, 0, 60999).clues?.nationality, undefined);
  // At 20s remaining (60s elapsed): both primary role and nationality unlocked
  const at20 = view(r, 0, 61000);
  assert.equal(at20.remaining, 20000);
  assert.equal(at20.clues?.role, r.q.role);
  assert.deepEqual(at20.clues, { role: 'CB', nationality: '意大利', flag: '/flag/it' });

  assert.equal(view(r, 0, 80999).remaining, 1);
  assert.throws(() => doIt(r, 0, 'guess', r.q.name, 81000));
  assert.equal(view(r, 0, 81000).phase, 'reveal');
  assert.equal(view(r, 0, 81000).answer.id, r.q.id);
  assert.equal(view(r, 0, 87000).remaining, 80000);
  assert.throws(() => act(r, 0, { action: 'pass', game: 1, round: 1 }, 87100));
  assert.equal(view(r, 0, 431000).phase, 'done');
  assert.equal(r.history.length, 5);
});

const catalog = JSON.parse(fs.readFileSync(new URL('./research/primary-roles.json', import.meta.url)));
const contentDir = process.env.YFFM_ROLE_SOURCE_DIR || fileURLToPath(new URL('../../data/production/worlds/season-01/', import.meta.url));
test('verify exported primary roles independently with the main YFFM content loader', {
  skip: !process.env.YFFM_ROLE_SOURCE_DIR && !fs.existsSync(contentDir) && 'provide YFFM_ROLE_SOURCE_DIR to compare against production content'
}, () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('./research/export-primary-roles.mjs', import.meta.url)), contentDir, '--check']);
});

test('effective catalog covers all research IDs, including withheld IDs and edited roles', () => {
  const cards = JSON.parse(fs.readFileSync(new URL('./research/cards.json', import.meta.url)));
  assert.deepEqual(Object.keys(catalog.roles).sort(), cards.map(q=>q.cardId).sort());
  for(const [id,role] of [['s4-retired-paolo-maldini','CB'],['s4-fc26-209331','RW'],['s4-fc26-231443','RW']]) {
    assert.equal(catalog.roles[id],role);
    assert.equal(enrichCard({id,role:REAL_PLAYER_BY_ID[id].role}).role,role);
  }
});

test('all saved and live roles agree with the effective pool through both clue thresholds and reveal', () => {
  const saved = new Map(JSON.parse(fs.readFileSync(new URL('./released.json', import.meta.url))).map(q => [q.id, q]));
  for (const q of bank) {
    const role = catalog.roles[q.id];
    const {nationality} = REAL_PLAYER_BY_ID[q.id];
    assert(role && nationality, q.id);
    assert.equal(saved.get(q.id).role, role, q.id);
    assert.equal(q.role, role, q.id);
    assert.equal(saved.get(q.id).hint, q.hint, q.id);
    if (q.hint) assert.equal(q.hint.split(' · ')[0], '位置 ' + role, q.id);
    const r = {...room('test'), q, phase: 'play', end: 80000};
    for (const t of [0, 29999, 30000, 59999, 60000, 79999]) {
      const snap = view(r, 0, t);
      assert.equal(snap.answer, null, q.id);
      assert.equal(snap.hint, q.hint, q.id);
      if (t < 30000) assert.equal(snap.clues, null, q.id);
      else if (t < 60000) assert.deepEqual(snap.clues, {role}, q.id);
      else {
        assert.equal(snap.clues.role, role, q.id);
        assert.equal(snap.clues.nationality, nationality, q.id);
      }
    }
    const snap = view(r, 0, 80000);
    assert.equal(snap.phase, 'reveal');
    assert.equal(snap.clues, null);
    assert.equal(snap.answer.role, role, q.id);
    assert.equal(enrichCard(snap.answer).role, role, q.id);
  }
});

test('typing expires, drafts omitted, wrong attempts continue and first correct guess reveals immediately', () => {
  const r = game();
  doIt(r, 0, 'typing', 'private');
  let v = view(r, 1, 1600);
  assert(v.players[0].typing);
  assert(!JSON.stringify(v).includes('private'));
  assert(!view(r, 1, 3100).players[0].typing);

  doIt(r, 0, 'guess', 'wrong', 3300);
  assert.equal(r.phase, 'play');
  doIt(r, 0, 'guess', r.q.name, 4000);
  v = view(r, 1, 4100);
  assert.equal(v.phase, 'reveal');
  assert.equal(v.answer.id, r.q.id);
  assert.equal(v.log[1].text, r.q.name);
  assert.deepEqual(r.players.map((x) => x.score), [1, 0]);
  assert.throws(() => doIt(r, 1, 'guess', r.q.name, 4500));
});

test('single pass keeps round open; both passing reveals answer with zero points', () => {
  const r = game();
  doIt(r, 0, 'pass', null, 1500);
  assert.equal(view(r, 1, 1600).phase, 'play');
  assert.equal(view(r, 1, 1600).answer, null);
  doIt(r, 1, 'pass', null, 1800);
  const v = view(r, 1, 1801);
  assert.equal(v.phase, 'reveal');
  assert.equal(v.answer.id, r.q.id);
  assert.deepEqual(r.players.map((x) => x.score), [0, 0]);
});

test('aliases, stages, art and badge assets', () => {
  const cr = bank.find((q) => q.name === 'C罗');
  for (const s of ['Ｃ 罗', '克里斯蒂亚诺·罗纳尔多', 'cristiano RONALDO']) assert(matches(cr, s));
  assert(!matches(cr, '罗纳尔多'));
  assert(!matches(cr, '罗'));
  assert(bank[0].steps.some((s) => s.id === 'cast' && s.type === 'reserve'));
  assert(bank[0].steps.some((s) => s.type === 'loan'));
  for (const q of bank) {
    assert(q.scope === 'highlights' || q.steps[0].type === 'youth');
    if (q.art) assert(fs.existsSync(new URL('../../' + q.art, import.meta.url)));
    for (const s of q.steps) {
      if (s.badge) assert(fs.existsSync(new URL(badgePath(s.badge), import.meta.url)));
    }
  }
});

const listen = (s) =>
  new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));

test('YFFM default production origin, mock login error forwarding, and stable manager identity', async () => {
  const def = profiles();
  assert.equal(def.mode, 'account');
  assert.equal(def.origin, DEFAULT_YFFM_ORIGIN);
  def.close();

  const prevEnv = process.env.YFFM_ORIGIN;
  process.env.YFFM_ORIGIN = '   ';
  const blankEnv = profiles();
  assert.equal(blankEnv.mode, 'account');
  assert.equal(blankEnv.origin, DEFAULT_YFFM_ORIGIN);
  blankEnv.close();
  if (prevEnv === undefined) delete process.env.YFFM_ORIGIN;
  else process.env.YFFM_ORIGIN = prevEnv;

  const mock = http.createServer(async (req, res) => {
    let b = '';
    for await (const c of req) b += c;
    const x = JSON.parse(b);
    if (req.url === '/api/versus/league/standings' && x.accountToken === 'tok-axero') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          standings: {
            ownTeamId: 'team-axero',
            teams: [
              {
                id: 'team-other',
                name: '其他俱乐部',
                equippedClubBadge: { imageUrl: '/versus/assets/club-badges/arsenal.webp?v=1' }
              },
              {
                id: 'team-axero',
                name: '银河战舰',
                equippedClubBadge: { imageUrl: '/versus/assets/club-badges/real-madrid.webp?v=20260822c002' },
                equippedBadge: { imageUrl: '/versus/assets/country-badges/china.webp?v=20260822c001' }
              }
            ]
          }
        })
      );
      return;
    }
    if (req.url === '/api/versus/league/standings' && x.accountToken === 'tok-country') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          standings: {
            ownTeamId: 'team-cn',
            teams: [
              {
                id: 'team-cn',
                name: '国足梦想',
                equippedClubBadge: null,
                equippedBadge: { imageUrl: '/versus/assets/country-badges/china.webp?v=20260822c001' }
              }
            ]
          }
        })
      );
      return;
    }
    const ok = x.password === 'fixture' && req.url === '/api/versus/login';
    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify(
        ok
          ? {
              ok: true,
              ...(x.nickname === 'Axero'
                ? { accountToken: 'tok-axero' }
                : x.nickname === 'CountryOnly'
                  ? { accountToken: 'tok-country' }
                  : {}),
              profile: {
                id: x.nickname === 'Axero' ? 'p2' : x.nickname === 'CountryOnly' ? 'p3' : 'p1',
                nickname: x.nickname
              }
            }
          : { ok: false, error: '昵称或密码错误' }
      )
    );
  });
  const origin = await listen(mock);
  const p = profiles(null, origin);
  try {
    await assert.rejects(() => p.login({ name: 'first' }), /请输入账号和密码/);
    await assert.rejects(() => p.login({ name: 'first', password: 'wrong' }), /昵称或密码错误/);
    const a = await p.login({ name: '皇家马德里冠军经理名123', password: 'fixture' });
    const b = await p.login({ name: 'renamed', password: 'fixture' });
    assert.equal(a.name, '皇家马德里冠军经理名123');
    assert.equal(p.user(a).id, p.user(b).id);
    assert.deepEqual(p.read(p.user(b)), { name: 'renamed' });

    const c = await p.login({ name: 'Axero', password: 'fixture' });
    assert.equal(c.badge, '/cosmetic/club/real-madrid');
    assert.equal(c.clubName, '银河战舰');
    assert.deepEqual(p.read(p.user(c)), {
      name: 'Axero',
      badge: '/cosmetic/club/real-madrid',
      clubName: '银河战舰'
    });

    const d = await p.login({ name: 'CountryOnly', password: 'fixture' });
    assert.equal(d.badge, '/cosmetic/country/china');
    assert.equal(d.clubName, '国足梦想');

    const r = room('B');
    join(r, c.name, { badge: c.badge, clubName: c.clubName });
    join(r, b.name);
    const v = view(r, 0, 1000);
    assert.equal(v.players[0].badge, '/cosmetic/club/real-madrid');
    assert.equal(v.players[0].clubName, '银河战舰');
    assert.equal('badge' in v.players[1], false);
    assert.equal('clubName' in v.players[1], false);
  } finally {
    p.close();
    mock.close();
  }
});
