import assert from 'node:assert/strict';
import {cp, mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import sharp from 'sharp';
import {startLocalServer} from '../test/helpers/local-server.js';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_PATH ?? import.meta.url);
const {chromium} = require('playwright');
const temp = await mkdtemp(path.join(os.tmpdir(), 'yffm-art-'));
const previousRoot = process.env.YDL_PLAYER_PROFILE_ROOT;
let server, browser;
try {
  const profileRoot = path.join(temp, 'player_profiles');
  await cp(new URL('../player_profiles/webp/', import.meta.url), path.join(profileRoot,'webp'), {recursive:true});
  const sample = path.join(profileRoot, 'webp', 'art-download-test.webp');
  const draw = background => sharp({create:{width:25,height:17,channels:3,background}}).webp().toFile(sample);
  await draw('#123456');
  process.env.YDL_PLAYER_PROFILE_ROOT = profileRoot;
  server = await startLocalServer();
  browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_PATH});
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const downloads = [];
  page.on('request', request => {
    const sha = new URL(request.url()).searchParams.get('art');
    if (sha) downloads.push(sha);
  });
  const openSettings = () => page.locator('#game-settings').click();
  const panel = page.locator('[data-card-art-download]');
  const button = name => panel.getByRole('button', {name, exact:true});
  await page.goto(server.url + '/versus');
  await openSettings();
  await button('下载全部卡画').click();
  await page.waitForFunction(() => document.querySelector('[data-card-art-download] progress').value > 0);
  await button('暂停下载').click();
  await button('继续下载').waitFor();
  const saved = await page.evaluate(async () => [...await (await import('/versus/card-art-store.js')).installedImageHashes()]);
  assert.ok(saved.length > 0);
  await page.reload();
  await openSettings();
  await button('继续下载').waitFor();
  downloads.length = 0;
  await button('继续下载').click();
  await page.waitForFunction(count => {
    const progress = document.querySelector('[data-art-size]').textContent;
    return Number(progress.split('·')[1]?.split('/')[0]) > count;
  }, saved.length);
  // Reload during a live transfer as well as during a manual pause.
  await page.reload();
  await openSettings();
  await button('检查更新').waitFor({timeout:180_000});
  assert.ok(downloads.length > 0);
  assert.ok(downloads.every(sha => !saved.includes(sha)), 'committed images were downloaded again');
  console.log('Resume:', saved.length, 'saved images,', downloads.length, 'remaining.');
  downloads.length = 0;
  await button('检查更新').click();
  await page.waitForFunction(() => document.querySelector('[data-card-art-download] [role=status]').textContent === '卡画已保存到本机');
  assert.equal(downloads.length, 0);
  const manifest = async () => (await fetch(server.url + '/versus/card-art-manifest.json')).json();
  const before = await manifest();
  const fixture = before.files.find(file => file.url.endsWith('/art-download-test.webp'));
  const badge = before.files.find(file => file.alias);
  await context.setOffline(true);
  for (const url of [fixture.url + '?v=' + fixture.sha.slice(0,12), badge.url + '?v=' + badge.alias]) {
    const received = page.waitForResponse(response => response.url() === server.url + url);
    const width = await page.evaluate(async src => {
      const image = new Image(); image.src = src; await image.decode(); return image.naturalWidth;
    }, url);
    assert.ok(width > 0);
    assert.ok((await received).fromServiceWorker());
  }
  await context.setOffline(false);
  await draw('#654321');
  let after = await manifest();
  for (let i=0; i<15 && after.revision === before.revision; i++) {
    await new Promise(resolve => setTimeout(resolve,1000));
    after = await manifest();
  }
  assert.notEqual(after.revision, before.revision);
  const changed = after.files.find(file => file.url === fixture.url);
  await button('检查更新').click();
  await page.waitForFunction(() => document.querySelector('[data-card-art-download] [role=status]').textContent === '卡画已保存到本机');
  assert.deepEqual(downloads, [changed.sha]);
  await context.setOffline(true);
  const served = page.waitForResponse(response => response.url().endsWith('?v=' + changed.sha.slice(0,12)));
  await page.evaluate(async src => { const img = new Image(); img.src = src; await img.decode(); }, changed.url + '?v=' + changed.sha.slice(0,12));
  const response = await served;
  assert.ok(response.fromServiceWorker());
  console.log('Verified unchanged pack, offline images, badge alias, and single-file update.', await panel.locator('[data-art-size]').textContent());
} finally {
  await browser?.close();
  await server?.stop();
  if (previousRoot === undefined) delete process.env.YDL_PLAYER_PROFILE_ROOT;
  else process.env.YDL_PLAYER_PROFILE_ROOT = previousRoot;
  if (path.dirname(temp) === path.resolve(os.tmpdir())) await rm(temp, {recursive:true,force:true});
}
