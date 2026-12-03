import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {startV5Lab} from './serve-v5-lab.mjs';
import {createMatch,advanceMatch,exportCheckpoint} from '../versus/v5/core/engine.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {createScenario} from '../versus/v5/lab/scenarios.js';
import {sampleLeague} from '../versus/v5/lab/friendly.js';
import {compileRealMatch} from '../versus/v4-adapter/compile-match.js';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_PATH || import.meta.url);
const {chromium} = require('playwright');
const output = path.resolve('outputs/v5/lab');
await mkdir(output,{recursive:true});
const lab = await startV5Lab({port:0});
let browser;
try {
  browser = await chromium.launch({headless:true,...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
  const page = await browser.newPage({viewport:{width:1360,height:900},deviceScaleFactor:1});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url());});
  await page.goto(lab.url);
  const ready = () => page.waitForSelector('body[data-ready="true"]');
  await ready();
  assert.match(await page.locator('#status').innerText(),/V5 开发版/);
  const {snapshot,fixtures}=await sampleLeague();
  const realFixtures=[0,3].map((index,i)=>{
    const seed='v5-runtime-roster-'+index;
    const {input}=compileRealMatch(snapshot,{...fixtures[index],fixtureId:seed,seed,duration:5400,competition:'friendly',
      environment:{weather:i?'superStorm':'rain',referee:i?'strict':'standard'}});
    return {scenario:'match',duration:5400,input};
  });
  for (const spec of [{scenario:'aerialCross',duration:24},{scenario:'match',duration:5400},
    {scenario:'match',duration:5400,home:'counter',away:'balanced'},
    {scenario:'match',duration:5400,home:'press',away:'counter'},...realFixtures]) {
    const options={seed:'v5-node-chrome-'+(spec.home??spec.scenario),duration:spec.duration,home:spec.home??'left',away:spec.away??'press'};
    const m=spec.scenario==='match'?createMatch(spec.input??demoInput(options),{recording:false}):createScenario(spec.scenario,options);
    while (m.state.phase!=='finished') advanceMatch(m,103);
    const expected=createHash('sha256').update(exportCheckpoint(m)).digest('hex');
    const browserHash=await page.evaluate(async ({scenario,options,input})=>{
      const engine=await import('/versus/v5/core/engine.js');
      const {demoInput}=await import('/versus/v4/fixtures.js');
      const {createScenario}=await import('/versus/v5/lab/scenarios.js');
      let m=scenario==='match'?engine.createMatch(input??demoInput(options),{recording:false}):createScenario(scenario,options);
      engine.advanceMatch(m,7);m=engine.restoreCheckpoint(engine.exportCheckpoint(m));
      while (m.state.phase!=='finished') engine.advanceMatch(m,139);
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(engine.exportCheckpoint(m)));
      return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    },{scenario:spec.scenario,options,input:spec.input});
    assert.equal(browserHash,expected,'Node / Chromium checkpoint differs in '+(spec.input?.seed??options.seed));
  }
  assert.ok(await page.locator('#seek-play').isEnabled());
  await page.locator('#seek-play').click();
  assert.match(await page.locator('#plays').innerText(),/号/);
  await page.locator('#next').click();
  assert.ok((await page.locator('#candidates li').count())>=1);
  assert.match(await page.locator('#cell').innerText(),/本方控场/);
  if (await page.locator('#previous').isEnabled()) await page.locator('#previous').click();
  await page.locator('#play').click();
  await page.waitForFunction(()=>Number(document.querySelector('#time').value)>.5);
  await page.locator('#play').click();
  const time = await page.locator('#time').inputValue();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('#time').inputValue(),time);
  const pixels = () => page.locator('#pitch').evaluate(canvas=>canvas.toDataURL());
  const control = await pixels();
  await page.locator('#layer').selectOption('openness');
  assert.notEqual(await pixels(),control);
  await page.locator('#side').selectOption('1');
  await page.locator('#time').fill('41');
  await page.locator('#layer').selectOption('threat');
  await page.screenshot({path:path.join(output,'v5-desktop.png'),fullPage:true});
  await page.locator('[name=engine]').selectOption('v4');
  await page.locator('[name=scenario]').selectOption('weakSide');
  await page.locator('button[type=submit]').click();
  await ready();
  assert.match(await page.locator('#status').innerText(),/V4 Patch 35/);
  assert.ok(await page.locator('#play-search').isHidden());
  await page.locator('#layer').selectOption('control');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:path.join(output,'patch35-mobile.png'),fullPage:true});
  const archiveDirectory=process.argv.find(arg=>arg.startsWith('--archive='))?.slice(10);
  if(archiveDirectory) {
    const manifest=JSON.parse(await readFile(path.join(archiveDirectory,'manifest.json'),'utf8'));
    const archive=await startV5Lab({port:0,archiveDirectory});
    try {
      await page.goto(archive.url);
      await ready();
      assert.equal(await page.locator('#home').innerText(),manifest.teams[0].name);
      const end=manifest.segments.at(-1).through;
      const seek=async t=>{
        await page.locator('#time').evaluate((element,value)=>{element.value=value;element.dispatchEvent(new Event('input'));},t);
        await ready();
      };
      await seek(end);
      assert.equal(await page.locator('#score').innerText(),manifest.score.join(' – '));
      assert.ok(await page.locator('#coaching').isHidden());
      for(const [view,owner] of [['home','0'],['away','1'],['spectator','null']]) {
        await page.locator('#view').selectOption(view);
        await ready();
        assert.equal(await page.locator('body').getAttribute('data-owner'),owner);
        assert.equal(await page.locator('#time').inputValue(),String(end));
        assert.equal(await page.locator('#coaching').isHidden(),owner==='null');
      }
      await page.locator('#play').click();
      await page.waitForFunction(()=>Number(document.querySelector('#time').value)>0 && Number(document.querySelector('#time').value)<20);
      await page.locator('#play').click();
      await seek(end/2);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:path.join(output,'reserve-archive-mobile.png'),fullPage:true});
      assert.equal((await fetch(archive.url+'/manifest.json')).status,404);
      console.log('Recorded V5 fixture: Chromium decoded the final score, switched three views, replayed, and sought halfway on mobile.');
    } finally {await archive.stop();}
  }
  assert.deepEqual(errors,[]);
  console.log('Node / Chromium checkpoint hashes agree for an aerial clip, three full synthetic fixtures and two league-roster fixtures. V5/V4 replay, worker, transport, heatmaps and mobile layout OK');
} finally {
  await browser?.close();
  await lab.stop();
}
