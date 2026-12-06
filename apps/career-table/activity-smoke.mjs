import {bank} from './bank.js';
import {fixture} from './activity-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const catalog=process.env.YFFM_ART_SOURCE_DIR;
const previous=process.env.YDL_PLAYER_PROFILE_ROOT;
if(catalog)process.env.YDL_PLAYER_PROFILE_ROOT=path.resolve(catalog,'player_profiles');
const s=await fixture(undefined,catalog?{prepare:async dir=>{
  for(const [source,target] of [['ydl-player-card-studio.json','studio.json'],['ydl-content-overrides.json','content.json']])
    await fs.copyFile(path.join(catalog,source),path.join(dir,target));
}}:{}).finally(()=>{
  if(previous===undefined)delete process.env.YDL_PLAYER_PROFILE_ROOT;
  else process.env.YDL_PLAYER_PROFILE_ROOT=previous;
});
async function portraits(page,selector,count){
 const images=page.locator(selector+' .s4-player-card-profile');
 await images.first().waitFor({state:'attached',timeout:3000});
 const urls=await images.evaluateAll(async imgs=>Promise.all(imgs.map(async img=>{
   await img.decode();return img.naturalWidth?img.getAttribute('src'):'';
 })));
 assert.equal(urls.length,count);
 assert(urls.every(url=>url.startsWith('/versus/')));
 return urls;
}
let browser;
const out=process.env.B29_OUTPUT||process.env.B28_OUTPUT||process.env.B27_OUTPUT||'../../outputs/career-quiz/b28';
try{
 await fs.mkdir(out,{recursive:true});
 browser=await chromium.launch({channel:'msedge'});
 const a=await browser.newPage({viewport:{width:390,height:850}}),g=await browser.newPage({viewport:{width:1280,height:860}});
 const [host,guest]=s.users;
 const failures=[]; for(const p of [g,a])p.on('pageerror',e=>{failures.push(e.message);console.log('pageerror',e.message)});
 for(const p of [a,g]){p.setDefaultTimeout(7500);p.on('response',r=>{if(r.url().includes('/mini-game/')&&r.status()>=400)failures.push(r.url().split('?')[0])})}
 await a.goto(s.url+'/mini-game/');await a.fill('#nick',host.name);await a.fill('#pw',host.password);await a.click('#enter');
 await a.waitForSelector('#mini-daily');await a.click('#create');const invite=a.locator('[data-invite-id]').first();await invite.waitFor();
 await g.goto(s.url+'/versus/');await g.fill('#auth-nickname',guest.name);await g.fill('#auth-password',guest.password);await g.locator('#auth-form button[type=submit]').click();
 await g.waitForSelector('#auth-form',{state:'detached'});
 console.log('landing',await g.locator('button:visible').allTextContents().then(xs=>xs.slice(0,12).map(x=>x.trim().slice(0,14))));
 const toast=g.locator('[aria-label="猜球员邀请"]');
 await invite.click();await toast.waitFor();const box=await toast.boundingBox();assert(Math.abs(box.x+box.width-1264)<2&&Math.abs(box.y+box.height-844)<2);const check=await toast.evaluate(node=>{
  const notice=document.querySelector('#release-notice'),ref=notice.querySelector('li,dd')||notice.querySelector('.release-history-body');
  const styles=e=>{const s=getComputedStyle(e);return [s.fontFamily,s.fontSize,s.fontWeight,s.lineHeight,s.color]};
  return {bg:getComputedStyle(node).backgroundColor,expected:getComputedStyle(notice).backgroundColor,body:styles(node.querySelector('p')),ref:styles(ref)};
 });
 console.log(check);assert.equal(check.bg,check.expected);assert.deepEqual(check.body,check.ref);
 const crest=toast.locator('.inviter-profile img');
 await crest.waitFor();assert.match(await crest.getAttribute('src'),/\/mini-game\/cosmetic\/club\/real-madrid$/);
 const name=toast.locator('.inviter-profile span');assert.equal(await name.textContent(),host.name);
 const logo=await crest.boundingBox(),caption=await name.boundingBox();
 assert(logo.x>box.x+box.width/2 && caption.y>logo.y+logo.height);
 await toast.screenshot({path:path.join(out,'invitation-detail.png')});await g.screenshot({path:path.join(out,'invitation.png')});
 await toast.getByText('拒绝').click();await toast.waitFor({state:'detached'});
 await s.post('/api/versus/league/cosmetics/equip',{...host.identity,slot:'clubBadge',itemId:null});
 await s.post('/api/versus/league/cosmetics/equip',{...host.identity,slot:'teamBadge',itemId:null});
 await invite.click();await toast.waitFor();
 assert.equal(await toast.locator('.inviter-profile [aria-hidden=true]').textContent(),'北看');
 assert.equal(await toast.locator('.inviter-profile span').textContent(),host.name);
 await toast.getByText('接受').click();
 const frame=g.locator('.league-page-content yffm-guess-player');await frame.locator('#ready').waitFor();
 assert.equal(await frame.locator('#login').count(),0);
 assert.deepEqual(await frame.locator('.code-tile').allTextContents(),await a.locator('.code-tile').allTextContents());
 await g.screenshot({path:path.join(out,'room.png')});
 console.log('accepted');
 const nav=g.locator('.league-nav [data-mini-game]');
 assert.equal(await nav.getAttribute('aria-current'),'page');
 assert.equal(await g.locator('dialog[open],iframe[title*="猜球员"]').count(),0);
 assert.equal(await frame.locator('#theme-toggle').count(),0);
 assert.ok(await a.locator('#theme-toggle').isVisible());
 const ready=await frame.locator('#ready').elementHandle();
 const before=await g.evaluate(()=>document.documentElement.dataset.leagueTheme);
 for(const theme of [before==='dark'?'light':'dark',before]){
   await g.locator('[data-league-theme-toggle]').first().click();
   await g.waitForFunction(t=>document.querySelector('yffm-guess-player')?.shadowRoot.querySelector('html')?.dataset.theme===t,theme);
   assert.ok(await ready.evaluate(el=>el.isConnected));
   await g.screenshot({path:path.join(out,'room-'+theme+'.png')});
 }
 await g.locator('.league-nav [data-league-tab="overview"]').click();
 assert.equal(await frame.count(),0);
 await g.waitForSelector('[data-mini-game]',{state:'attached'});
 assert.match(await g.locator('.league-nav [data-mini-game]').innerText(),/限时活动/);
 await g.screenshot({path:path.join(out,'navigation.png')});
 if(await g.locator('[data-sidebar-open]').isVisible())await g.locator('[data-sidebar-open]').click();
 await g.locator('.league-nav [data-mini-game]').click();
 await frame.locator('#ready').waitFor();
 assert.deepEqual(await frame.locator('.code-tile').allTextContents(),await a.locator('.code-tile').allTextContents());
 await g.reload();await frame.locator('#ready').waitFor();
 assert.deepEqual(await frame.locator('.code-tile').allTextContents(),await a.locator('.code-tile').allTextContents());
 await frame.locator('#back').click();await frame.locator('#create').waitFor();
 assert.equal(await frame.locator('#switch').count(),0);
 await g.evaluate(()=>localStorage.setItem('ctTheme','light'));
 const codeInput=frame.locator('#panel input').first();
 await codeInput.fill('ABCD');
 const colors=[];
 for(let i=0;i<2;i++){
   await g.locator('[data-league-theme-toggle]').first().click();
   assert.equal(await codeInput.inputValue(),'ABCD');
   colors.push(await frame.evaluate(e=>getComputedStyle(e.shadowRoot.querySelector('body')).getPropertyValue('--ink')));
   assert.equal(await g.evaluate(()=>localStorage.getItem('ctTheme')),'light');
 }
 assert.notEqual(colors[0],colors[1]);
 await codeInput.fill('');
 await g.screenshot({path:path.join(out,'lobby.png')});
 await g.setViewportSize({width:390,height:844});
 const boxMobile=await frame.boundingBox();assert(boxMobile.width<=390 && boxMobile.x>=0);
 await g.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
 await frame.locator('#create').click();
 await frame.locator('[data-invite-id]').first().click();
 const popup=a.locator('[aria-label="猜球员邀请"]');
 await a.setViewportSize({width:320,height:740});
 await popup.locator('.inviter-profile img').waitFor();assert.match(await popup.locator('img').getAttribute('src'),/barcelona$/);
 assert.equal(await popup.locator('.inviter-profile span').textContent(),guest.name);
 const bb=await popup.boundingBox();assert(bb.x>=0&&bb.x+bb.width<=320);
 await popup.screenshot({path:path.join(out,'invitation-mobile.png')});await popup.getByText('接受').click();await popup.waitFor({state:'detached'});
 await a.click('#ready');await frame.locator('#ready').click();
 await frame.locator('#answer').waitFor();console.log('reverse accepted, match started');
 async function checkStage(phase) {
   const m=await frame.evaluate(e=>{
     const r=e.shadowRoot,q=s=>r.querySelector(s).getBoundingClientRect();
     const parts=['#match','#arena','#status-bar'].map(q).filter(b=>b.height);
     return {above:Math.min(...parts.map(b=>b.top))-q('.topbar').bottom,
       below:innerHeight-16-Math.max(...parts.map(b=>b.bottom))};
   });
   assert.ok(m.above>=0 && Math.abs(m.above-m.below)<=4,phase+JSON.stringify(m));
   await g.screenshot({path:path.join(out,phase+'-2514.png'),animations:'disabled'});
 }
 await g.setViewportSize({width:2514,height:1316});
 await g.evaluate(()=>window.scrollTo(0,0));
 await g.waitForTimeout(400);
 await checkStage('play');
 for(let round=1;round<=5;round++){
   await a.waitForSelector('#answer');
   const snap=await a.evaluate(async()=> (await fetch('./api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'poll',session:sessionStorage.ctSession,code:sessionStorage.ctRoom})})).json());
   assert.equal(snap.round,round);
   const q=bank.find(q=>JSON.stringify(q.steps)===JSON.stringify(snap.steps)&&q.hint===snap.hint);
   await a.fill('#answer',q.name);await a.click('#submit');await a.waitForSelector('#card');
   if(catalog){
     assert.deepEqual(await portraits(frame,'#card',1),await portraits(a,'#card',1));
     console.log('portrait',q.grade,q.id);
     await a.locator('#card').screenshot({path:path.join(out,'portrait-'+q.grade+'.png')});
   }
 }
 await a.waitForSelector('.done-stage');await frame.locator('.done-stage').waitFor();
 await checkStage('done');
 if(catalog)assert.deepEqual(await portraits(frame,'.history-card-slot',5),await portraits(a,'.history-card-slot',5));
 assert.match(await a.locator('.activity-daily').innerText(),/私有池全位置随机礼包 ×1/);
 assert.match(await frame.locator('.activity-daily').innerText(),/本场已到账 \+500 金币/);
 for(const [i,user] of s.users.entries()){
   const result=await s.post('/api/versus/mini-game',{action:'activity',...user.identity});
   assert.equal(result.daily.coins,500);assert.equal(result.daily.packs,i?0:1);
 }
 await a.screenshot({path:path.join(out,'reward.png')});console.log('rewards OK');
 assert.deepEqual(failures,[]);
}finally{await browser?.close();await s.stop()}

