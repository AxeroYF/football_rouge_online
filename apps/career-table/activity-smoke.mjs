import {bank} from './bank.js';
import {fixture} from './activity-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const s=await fixture();let browser;
const out='../../outputs/career-quiz/b23';
try{
 await fs.mkdir(out,{recursive:true});
 browser=await chromium.launch({channel:'msedge'});
 const a=await browser.newPage({viewport:{width:390,height:850}}),g=await browser.newPage({viewport:{width:1280,height:860}});
 const [host,guest]=s.users;
 const failures=[];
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
 const frame=g.frameLocator('iframe[title*="猜球员"]');await frame.locator('#ready').waitFor();
 assert.equal(await frame.locator('#login').count(),0);
 assert.deepEqual(await frame.locator('.code-tile').allTextContents(),await a.locator('.code-tile').allTextContents());
 await g.screenshot({path:path.join(out,'room.png')});
 console.log('accepted');
 await g.getByText('← 返回 YFFM').click();
 if(await g.getByText('知道了',{exact:true}).isVisible())await g.getByText('知道了',{exact:true}).click();
 await g.getByRole('button',{name:/开始执教/}).click();
 await g.waitForSelector('[data-mini-game]',{state:'attached'});
 assert.match(await g.locator('.league-nav [data-mini-game]').innerText(),/限时活动/);
 await g.screenshot({path:path.join(out,'navigation.png')});
 if(await g.locator('[data-sidebar-open]').isVisible())await g.locator('[data-sidebar-open]').click();
 await g.locator('.league-nav [data-mini-game]').click();
 await frame.locator('#ready').waitFor();
 await frame.locator('#back').click();await frame.locator('#create').click();
 await frame.locator('[data-invite-id]').first().click();
 const popup=a.locator('[aria-label="猜球员邀请"]');
 await a.setViewportSize({width:320,height:740});
 await popup.locator('.inviter-profile img').waitFor();assert.match(await popup.locator('img').getAttribute('src'),/barcelona$/);
 assert.equal(await popup.locator('.inviter-profile span').textContent(),guest.name);
 const bb=await popup.boundingBox();assert(bb.x>=0&&bb.x+bb.width<=320);
 await popup.screenshot({path:path.join(out,'invitation-mobile.png')});await popup.getByText('接受').click();await popup.waitFor({state:'detached'});
 await a.click('#ready');await frame.locator('#ready').click();
 await frame.locator('#answer').waitFor();console.log('reverse accepted, match started');
 for(let round=1;round<=5;round++){
   await a.waitForSelector('#answer');
   const snap=await a.evaluate(async()=> (await fetch('./api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'poll',session:sessionStorage.ctSession,code:sessionStorage.ctRoom})})).json());
   assert.equal(snap.round,round);
   const q=bank.find(q=>JSON.stringify(q.steps)===JSON.stringify(snap.steps)&&q.hint===snap.hint);
   await a.fill('#answer',q.name);await a.click('#submit');await a.waitForSelector('#card');
 }
 await a.waitForSelector('.done-stage');await frame.locator('.done-stage').waitFor();
 assert.match(await a.locator('.activity-daily').innerText(),/私有池全位置随机礼包 ×1/);
 assert.match(await frame.locator('.activity-daily').innerText(),/本场已到账 \+500 金币/);
 for(const [i,user] of s.users.entries()){
   const result=await s.post('/api/versus/mini-game',{action:'activity',...user.identity});
   assert.equal(result.daily.coins,500);assert.equal(result.daily.packs,i?0:1);
 }
 await a.screenshot({path:path.join(out,'reward.png')});console.log('rewards OK');
 assert.deepEqual(failures,[]);
}finally{await browser?.close();await s.stop()}

