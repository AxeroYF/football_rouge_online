import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startLocalServer} from '../test/helpers/local-server.js';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_PATH ?? import.meta.url);
const {chromium} = require('playwright');
const server = await startLocalServer({publicOnly:false});
let browser;
try {
  const post = async (path, body) => {
    const response = await fetch(server.url + '/api/versus/' + path, {
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
    });
    assert.ok(response.ok);
    return response.json();
  };
  const account = await post('register', {nickname:'浅色触屏测试', password:'isolated-ui-test'});
  const identity = {playerId:account.profile.id, accountToken:account.accountToken};
  await post('league/draft/start', {...identity,teamName:'触屏测试队'});
  await post('league/draft/auto', identity);
  await post('league/draft/finish', identity);
  const team = name => ({name,players:[],stats:{}});
  const frame = (time,x) => ({time,ball:{x,y:50},players:[]});
  const match = {
    id:'touch-history',playedAt:Date.now(),teams:[team('主队'),team('客队')],score:[1,0],
    events:[{id:'goal',type:'goal',minute:10,teamIndex:0,text:'主队进球',score:[1,0]}],
    keyPlays:[{eventId:'goal',type:'goal',frames:[frame(0,50),frame(1,70)]}],
  };
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(account => {
    localStorage.setItem('football_test1_versus_account_v1', JSON.stringify(account));
    sessionStorage.setItem('football_test1_versus_browser_session_v1','1');
    localStorage.setItem('yffm1_game_settings_v1',JSON.stringify({theme:'light',replayFormat:'2d'}));
  },account);
  await page.route('**/api/versus/profile', route => route.fulfill({json:{ok:true,profile:{
    ...account.profile,matches:[{id:match.id,hasDetails:true,playedAt:match.playedAt,
      opponentName:'客队',scoreFor:1,scoreAgainst:0,result:'win',goals:1,assists:0}],
  }}}));
  await page.route('**/api/versus/profile/match',route=>route.fulfill({json:{ok:true,match}}));
  await page.goto(server.url+'/versus/');
  const landing = page.locator('.landing-more > summary');
  await landing.waitFor();
  for (const dismiss of await page.locator('dialog[open] button:visible').all()) await dismiss.tap();
  assert.equal(await page.locator('.landing-ai-manager').evaluate(n=>getComputedStyle(n).color),'rgb(6, 95, 70)');
  await landing.tap();
  await page.locator('[data-history-match]').tap();
  await page.locator('[data-hrv2-tab="ratings"]').tap();
  assert.ok(await page.locator('[data-hrv2-pane="ratings"]').isVisible());
  await page.locator('[data-hrv2-tab="overview"]').tap();
  const row = page.locator('.timeline-event.has-replay');
  assert.ok(await row.evaluate(n=>getComputedStyle(n).backgroundColor.match(/\d+/g).every(v=>Number(v)>160)));
  // Tap the text side of the row, outside the small replay label.
  await row.tap({position:{x:12,y:15}});
  await page.locator('.history-key-clips[open] .key-play-stage').waitFor();
  await page.locator('[data-dismiss-replay]').tap();
  await page.locator('[data-close-history]').tap();
  await page.locator('#open-league').tap();
  await page.locator('.yffm-bottom-nav [data-league-tab="squad"]').tap();
  const preset = page.locator('[data-league-position-preset="position2"]');
  await preset.tap();
  assert.equal(await preset.getAttribute('aria-pressed'),'true');
  const magnet = page.locator('[data-league-magnet]').first();
  await magnet.tap();
  const sheet = page.locator('[data-league-duty-sheet]');
  const option = sheet.locator('[data-league-duty-pick][aria-pressed="false"]').first();
  const choice = await option.getAttribute('data-league-duty-pick');
  await option.tap();
  await sheet.waitFor({state:'detached'});
  await magnet.tap();
  assert.equal(await sheet.locator('[aria-pressed="true"]').getAttribute('data-league-duty-pick'),choice);
  await sheet.locator('[data-league-duty-close]').tap();
  // The same touch surface also handles drag. It must move without opening the sheet.
  await magnet.scrollIntoViewIfNeeded();
  const box = await magnet.boundingBox();
  const x=Math.round(box.x+box.width/2), y=Math.round(box.y+box.height/2);
  const before = await magnet.evaluate(n=>n.style.left);
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+16,y}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.notEqual(await magnet.evaluate(n=>n.style.left),before);
  assert.equal(await sheet.count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS mobile light history replay, preset selection, duty editing and touch drag.');
} finally {
  await browser?.close();
  await server.stop();
}
