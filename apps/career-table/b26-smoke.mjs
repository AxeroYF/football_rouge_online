import {fixture} from './activity-fixture.mjs';
import {startLocalServer} from '../../test/helpers/local-server.js';
import {YellowDogsLeagueService} from '../../versus/league-service.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const out=process.env.B26_OUTPUT||'outputs/career-quiz/b26';
await fs.mkdir(out,{recursive:true});
const source=await fixture();
let s,browser;
try {
  const [owner,second]=source.users;
  s=await startLocalServer({prepare:async data=>{
    await fs.cp(source.data,data,{recursive:true});
    const league=new YellowDogsLeagueService({statePath:path.join(data,'league.json'),backupDir:null});
    league.state.archives.push({season:{id:'previous-test',name:'测试上季'},teams:[]});
    for(const user of source.users){
      const team=league.accountTeam(user.identity.playerId);
      (league.state.inbox[team.id]??=[]).push({id:'wage-plan:previous-test:'+team.id,summary:'测试薪资结算',createdAt:Date.now()});
    }
    league.save();
  }});
  browser=await chromium.launch({channel:'msedge'});
  async function login(user){
    const p=await browser.newPage({viewport:{width:1280,height:720}});
    p.setDefaultTimeout(7000);
    await p.goto(s.url+'/versus/');
    await p.fill('#auth-nickname',user.name);await p.fill('#auth-password',user.password);
    await p.locator('#auth-form button[type=submit]').click();
    await p.waitForSelector('#open-league');
    await p.evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
    await p.locator('#open-league').click();
    await p.waitForSelector('.league-sidebar');
    await p.evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
    return p;
  }
  const p=await login(owner);
  const ack=p.waitForResponse(r=>r.url().endsWith('/season-recap/seen')).then(r=>r.json()).catch(()=>null);
  await p.waitForSelector('.season-recap-dialog');
  assert.equal((await ack)?.seen,true);
  await p.getByRole('button',{name:'进入新赛季'}).click();
  assert.equal(await p.locator('[data-open-season-recap]').count(),0);
  const fresh=await login(owner);
  await fresh.waitForTimeout(2000);
  assert.equal(await fresh.locator('.season-recap-dialog').count(),0);await fresh.close();
  const other=await login(second);await other.waitForSelector('.season-recap-dialog');await other.close();
  console.log('recap OK');
  const pin=p.locator('[data-sidebar-pin]'),tag=p.locator('.league-sidebar [data-mini-game] small');
  if(await pin.getAttribute('aria-pressed')==='false')await pin.click();
  assert.ok(await tag.isVisible());
  await pin.click();
  assert.equal(await tag.isVisible(),false);
  for (const height of [580,920]){
    await p.setViewportSize({width:1280,height});
    await p.waitForTimeout(400);
    for(const el of ['.league-sidebar','.league-nav','.league-nav-sections']){
      const [w,sw]=await p.locator(el).evaluate(n=>[n.clientWidth,n.scrollWidth]);assert.ok(sw<=w,el+' '+sw+'/'+w);
    }
    assert.equal(await p.locator('.league-nav').evaluate(n=>getComputedStyle(n).scrollbarWidth),'none');
  }
  await p.locator('.league-sidebar').screenshot({path:out+'/rail.png'});
  await pin.click();assert.ok(await tag.isVisible());console.log('rail OK');
  const n=await p.evaluate(async()=>{
    const {shieldCardContent}=await import('/versus/player-card-shield.js');
    const {cardClubBadgeUrl,CAREER_CARD_BADGES}=await import('/versus/card-identities.js');
    const {LEGENDARY_PROFILE_BY_PLAYER_ID}=await import('/versus/legendary-profiles.js');
    const art=LEGENDARY_PROFILE_BY_PLAYER_ID['s4-retired-juan-roman-riquelme'];
    const card=document.createElement('div');card.id='sample';
    card.className='s4-player-card ydl-player-card player-card-shield grade-s has-player-profile';
    card.style.cssText='position:fixed;top:15px;left:200px;width:200px;z-index:9999;--profile-x:'+art.xPercent+'%;--profile-y:'+art.yPercent+'%;--profile-width:'+art.widthPercent+'%';
    card.innerHTML=shieldCardContent({grade:'S',name:'里克尔梅',club:'博卡青年',nationality:'阿根廷',role:'AM',overall:92,upgradeLevel:1,art:{url:art.imageUrl}},{animated:false,eager:true},String,String);
    const backdrop=document.createElement('div');
    backdrop.style.cssText='position:fixed;inset:0;z-index:9998;background:#131924';
    document.body.append(backdrop,card);
    const z=cls=>+getComputedStyle(card.querySelector('.shield-card-'+cls)).zIndex;
    if(z('portrait')<=Math.max(z('information'),z('rim'),z('plate')))throw Error('S layer');
    const sheet=document.createElement('div');sheet.id='badges';sheet.style.cssText='position:fixed;left:430px;top:10px;z-index:9999;display:grid;grid-template-columns:repeat(7,96px);background:#ddd;color:#111;text-align:center;font:12px sans-serif';
    for(const name of Object.keys(CAREER_CARD_BADGES)){
      const box=document.createElement('div'),img=new Image(48,48);
      img.style.objectFit='contain';img.src=cardClubBadgeUrl(name);box.append(img,document.createElement('br'),name);sheet.append(box);
    }
    document.body.append(sheet);
    await Promise.all([...sheet.querySelectorAll('img'),...card.querySelectorAll('img')].map(img=>img.decode()));
    return sheet.children.length;
  });
  assert.equal(n,62);
  await p.locator('#sample').screenshot({path:out+'/riquelme.png'});
  await p.locator('#badges').screenshot({path:out+'/badges.png'});
  console.log('S card and 62 badges OK');
}finally{await browser?.close();await s?.stop();await source.stop();}
