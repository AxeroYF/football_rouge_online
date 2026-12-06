import { makeServer } from './server.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { bank } from './bank.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const server = makeServer(null, '');
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port;
let browser;
const errors = [];
const out = '../../outputs/career-quiz/web/';

try {
  browser = await chromium.launch({ channel: 'msedge' });
  await fs.mkdir(out, { recursive: true });

  async function player(name, mobile) {
    const p = await browser.newPage({
      viewport: mobile ? { width: 360, height: 780 } : { width: 1100, height: 780 }
    });
    p.setDefaultTimeout(12000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('request', (r) => {
      if (/three\.|cast\/|table\.js|portrait\//.test(r.url())) errors.push(r.url());
    });
    await p.goto(url);
    await p.waitForSelector('.marquee-track .yffm-shield-card');
    if (!mobile) await p.screenshot({ path: out + 'login.png' });
    await p.fill('#nick', name);
    await p.fill('#pw', 'demo-pass');
    assert.equal(await p.locator('canvas').count(), 0);
    await p.click('#enter');
    await p.waitForSelector('#create');
    return p;
  }

  const a = await player('主队');
  const b = await player('客队', true);
  await a.screenshot({ path: out + 'lobby.png' });
  await a.click('#create');
  await a.waitForSelector('#ready');
  const code = await a.evaluate(() => sessionStorage.ctRoom);
  await b.fill('#invite', code.toLowerCase());
  await b.click('#join button');
  await a.click('#ready');
  await b.click('#ready');
  await a.fill('#answer', '试猜');
  await b.waitForFunction(() => document.querySelector('#caption').innerText.includes('打字中'));
  await a.click('#submit');
  await b.waitForFunction(() => document.querySelector('#log').innerText.includes('试猜'));
  await b.reload();
  await b.waitForSelector('#answer');

  for (let i = 0; i < 5; i++) {
    await a.waitForSelector('#pass');
    await b.waitForSelector('#pass');
    const s = await b.evaluate(async () =>
      (
        await fetch('/api', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'poll',
            session: sessionStorage.ctSession,
            code: sessionStorage.ctRoom
          })
        })
      ).json()
    );
    const q = bank.find(
      (q) => JSON.stringify(q.steps) === JSON.stringify(s.steps) && q.hint === s.hint
    );
    assert(q);
    assert.equal(s.answer, null);
    assert.equal(
      (await b.locator('#kind').textContent()).includes('精选'),
      q.scope === 'highlights'
    );
    await b.waitForFunction(() =>
      [...document.querySelectorAll('.step img')].every((x) => x.naturalWidth > 0)
    );
    assert(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (!i || s.scope === 'highlights') {
      await a.screenshot({ path: out + 'match.png' });
      await b.screenshot({ path: out + 'mobile.png' });
    }
    if (i === 1) {
      await a.click('#pass');
      await b.click('#pass');
    } else {
      const winner = i % 2 === 0 ? a : b;
      await winner.fill('#answer', q.name);
      await winner.click('#submit');
    }
    await a.waitForSelector('#card');
    await b.waitForSelector('#card');
    if (!i) await a.screenshot({ path: out + 'reveal.png' });
    assert((await b.locator('#card .shield-nameplate').textContent()).includes(q.name));
  }

  await a.waitForSelector('#ready');
  assert.match(await a.locator('#title').innerText(), /终场/);
  assert.equal(await a.locator('#panel li').count(), 5);
  await a.click('#ready');
  await b.click('#ready');
  await a.waitForSelector('#answer');
  await b.click('#back');
  await b.fill('#invite', code);
  await b.click('#join button');
  await b.waitForSelector('#answer');
  assert.deepEqual(errors, []);
  console.log('entry wall, single reveal shield card, reload, rematch, return passed');
} finally {
  await browser?.close();
  server.close();
}
