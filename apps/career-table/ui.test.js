import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { makeServer } from './server.js';

test('YFFM1 frontend static shell, showcase wall, single reveal mode, and shield card contract', async () => {
  const s = makeServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + s.address().port;
  try {
    const cases = [
      ['/', 'text/html; charset=utf-8', 'no-cache'],
      ['/style.css', 'text/css; charset=utf-8', 'no-cache'],
      ['/client.js', 'text/javascript; charset=utf-8', 'no-cache'],
      ['/sfx.js', 'text/javascript; charset=utf-8', 'no-cache'],
      ['/badge/parma', 'image/webp', 'public, max-age=86400']
    ];
    for (const [path, ct, cc] of cases) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get('content-type'), ct, path + ' content-type');
      assert.equal(res.headers.get('cache-control'), cc, path + ' cache-control');
    }

    const modeRes = await fetch(base + '/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'mode' })
    });
    const modeData = await modeRes.json();
    assert.equal(modeData.mode, 'account', 'default server mode must be YFFM account login');
    assert(Array.isArray(modeData.showcase) && modeData.showcase.length >= 10, 'showcase cards present');
    assert(modeData.pools && modeData.pools.famePresets?.length === 4, 'pools catalog must expose 4 fame presets');
    assert.equal(modeData.pools.decades?.length, 6, 'pools catalog must expose 6 birth decades');
    assert(!('players' in modeData.pools), 'pools catalog must never leak player IDs');
    const matrixSum = Object.values(modeData.pools.matrix).reduce(
      (sum, row) => sum + Object.values(row).reduce((a, b) => a + b, 0),
      0
    );
    assert.equal(matrixSum, modeData.questions, 'pools matrix must sum to total questions');
    for (const c of modeData.showcase) {
      assert(!('steps' in c) && !('aliases' in c), 'showcase must never expose steps or aliases');
      assert.deepEqual(Object.keys(c).sort(), [
        'cardSeries',
        'club',
        'clubBadge',
        'flag',
        'grade',
        'id',
        'name',
        'nationality',
        'overall',
        'portrait',
        'profile',
        'role',
        'sourceName'
      ]);
      assert.equal(c.portrait, true);
    }

    const html = await (await fetch(base + '/')).text();
    assert(!html.includes('<canvas'), 'no 3D/WebGL canvas');
    assert(html.includes('猜球员'), 'title/topbar must use 猜球员');
    assert(!html.includes('轨迹俱乐部'), 'legacy name 轨迹俱乐部 must be removed from index.html');
    assert(html.includes('src="./logo"'), 'topbar must use official YFFM1 logo');
    assert(html.includes('href="./favicon.png"'), 'page must include official YFFM1 favicon');
    for (const id of [
      'entry-backdrop',
      'arena-backdrop',
      'kickoff-banner',
      'mode',
      'sound-toggle',
      'theme-toggle',
      'chapter',
      'title',
      'desc',
      'match',
      'caption',
      'clue',
      'kind',
      'timed-clues',
      'route',
      'panel',
      'status-bar'
    ]) {
      assert(html.includes(`id="${id}"`), `missing #${id} in index.html`);
    }

    const css = await fs.readFile(new URL('./style.css', import.meta.url), 'utf8');
    assert(!css.includes('repeating-linear-gradient'), 'arena backdrop must not render alternating vertical stripes');
    assert(!css.includes("url('/"), 'style.css must use relative asset URLs for /mini-game/ subpath mounting');
    assert(css.includes('background: transparent;'), 'club crest tray must be transparent');
    for (const token of [
      '.stadium-photo',
      '.pitch-pattern',
      '.avatar-crest',
      '.kickoff-banner',
      'shieldRevealFlip',
      '.lobby-profile-bar',
      '.faceoff-grid',
      '.radar-crest',
      '.code-tile',
      'body.page-login .arena-stack',
      '.step-tip',
      '.done-podium',
      '.podium-grid',
      '.size-recap',
      '.timed-clues',
      'clueUnlock',
      '.pool-picker',
      '.pool-pill',
      '.pool-chip',
      '.hub-pool',
      '.waiting-layout',
      '.friends-dock',
      '.friend-row',
      '.friend-avatar',
      '.friend-invite-btn'
    ]) {
      assert(css.includes(token), `missing ${token} in style.css`);
    }

    const js = await fs.readFile(new URL('./client.js', import.meta.url), 'utf8');
    assert(!js.includes('released.json'), 'client must not reference released.json');
    assert(!js.includes('research/'), 'client must not reference research/');
    assert(!js.includes('轨迹俱乐部'), 'legacy name 轨迹俱乐部 must be removed from client.js');
    assert(js.includes('<h1>猜球员</h1>'), 'login portal heading must be 猜球员');
    assert(js.includes('src="./logo"'), 'login portal must use official YFFM1 logo');
    assert(!js.includes('id="rules"'), 'single reveal mode must not expose #rules dropdown');
    assert(!js.includes('看队徽，猜球员'), 'login screen must not show legacy tagline');
    assert(!js.includes('输入经理名'), 'login screen must ask for account + password, not manager name');
    assert(js.includes('<label for="nick">账号</label>'), 'login form must label account');
    assert(js.includes('id="pw"'), 'login form must always render password field');
    assert(js.includes('-plate'), 'shield reveal card uses shield-v1 plate layer');
    for (const fn of [
      'renderPlayerAvatar',
      'renderRoundPips',
      'renderWaitingStage',
      'renderWaitingSeat',
      'copyTextWithFeedback',
      'pendingRoomCode',
      'copy-link',
      'flashKickoff',
      'renderDoneStage',
      'renderTimedClues',
      'pool-picker',
      'pool-count-pill',
      'data-fame',
      'data-decade',
      'renderFriendsDock',
      'renderFriendsList',
      'renderFriendAvatar',
      'friends-dock',
      'friend-search',
      '80000',
      'is-tip-open',
      'is-wrong',
      'is-urgent-arena',
      'openRoomStream',
      'EventSource',
      'syncSoundButton',
      'sfx.wrong',
      'sfx.winRound',
      'sfx.tick'
    ]) {
      assert(js.includes(fn), `missing ${fn} in client.js`);
    }
    for (const action of ['mode', 'login', 'profile', 'friends', 'invite', 'create', 'join', 'poll', 'ready', 'typing', 'guess', 'pass']) {
      assert(js.includes(`'${action}'`), `missing action ${action} in client.js`);
    }
    assert(js.includes("idAttr: 'card'"), 'missing #card shield id in client.js');
    for (const sel of ['#nick', '#enter', '#create', '#invite', '#join', '#ready', '#answer', '#submit', '#pass', '#log', '#back']) {
      assert(js.includes(sel) || js.includes(`id="${sel.slice(1)}"`), `missing ${sel} in client.js`);
    }
  } finally {
    s.close();
  }
});
