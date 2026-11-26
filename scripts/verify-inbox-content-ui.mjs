import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yffm-inbox-ui-'));
const paths={VERSUS_ACCOUNTS_PATH:path.join(dir,'accounts.json'),YELLOWDOGS_LEAGUE_PATH:path.join(dir,'league.json'),YDL_CONTENT_OVERRIDES_PATH:path.join(dir,'content.json'),YDL_PLAYER_CARD_STUDIO_PATH:path.join(dir,'studio.json')};
Object.assign(process.env,paths);
const out=path.join('outputs','inbox-content-ui',String(Date.now()));fs.mkdirSync(out,{recursive:true});
let server,browser;
async function start(){
  const child=spawn(process.execPath,['server.mjs'],{windowsHide:true,env:{...process.env,...paths,APP_ENV:'test',VERSUS_HOST:'127.0.0.1',DEVTOOL_PORT:'0',VERSUS_PUBLIC_ONLY:'0',YFFM_ADMIN_PASSWORD:'isolated-test-password-only'}});
  const exit=new Promise(resolve=>child.once('exit',resolve));let output='',timer;
  server={stop:async()=>{if(child.exitCode===null)child.kill();await exit;}};
  try{server.url=await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(new Error('startup timeout '+output.slice(-1000))),20000);child.stdout.on('data',b=>{output+=b;const m=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);if(m)resolve(m[0]);});child.stderr.on('data',b=>output+=b);child.once('error',reject);child.once('exit',c=>reject(new Error(`server exit ${c}: ${output.slice(-1000)}`)));});}
  finally{clearTimeout(timer);}
}
async function post(route,body){
  const response=await fetch(server.url+'/api/versus'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const value=await response.json();assert.ok(response.ok&&value.ok!==false,JSON.stringify(value).slice(0,500));return value;
}
try{
  await start();
  const account=await post('/register',{nickname:'收件箱界面验证',password:'isolated-only'});
  const identity={playerId:account.profile.id,accountToken:account.accountToken};
  await post('/league/draft/start',{...identity,teamName:'收件箱验证队'});await post('/league/draft/auto',identity);await post('/league/draft/finish',identity);
  await server.stop();
  const {YellowDogsLeagueService}=await import('../versus/league-service.js');
  const service=new YellowDogsLeagueService({statePath:paths.YELLOWDOGS_LEAGUE_PATH,backupDir:null});
  const team=service.accountTeam(identity.playerId),other=service.state.teams.find(t=>t.id!==team.id),now=Date.now();
  service.state.inbox[team.id]=[];
  service.state.season.startedAt=now;
  const player=team.rosterIds[0];team.playerState[player].injuryRounds=2;team.playerState[player].cupSuspension=1;
  const match={id:'settlement-ui',competition:'league',round:1,homeId:team.id,awayId:other.id,homeName:team.name,awayName:other.name,score:[2,1],playedAt:now,autoRotations:[[{outName:'轮休队员',inName:'替补队员',reason:'体能不足'}],[]]};
  service.state.matches.push(match);
  service.nextOpponent=()=>({name:'皇家马德里',competition:'cup',competitionName:'杯赛',label:'八分之一决赛 · 第1回合',venue:'away',startsAt:now+3600000});
  service.payRewards(1);service.createRoundInbox(1);service.updateDailyReports();
  const settlement=service.inbox(team).find(m=>m.matchId===match.id),daily=service.inbox(team).find(m=>m.type==='daily-report');
  for(let i=0;i<4;i++)service.pushActivityInbox(team,{id:`activity-${i}`,type:i===3?'friendly':'announcement',summary:i===3?'曼城 vs 阿森纳，19:00开赛。':`玩家${i+1}将罗纳尔迪尼奥强化至+6。`});
  const digest=service.inbox(team).find(m=>m.type==='activity-digest');
  service.pushInbox(team,{id:'card-ui',type:'reward',title:'球员卡已到账',summary:'1张球员卡',body:'球员卡已放入背包。',payload:{cardIds:['ui-card']}});
  service.pushInbox(team,{id:'admin-ui',type:'admin-update',title:'管理员公告',summary:'规则调整',body:'第一条规则。\n第二条规则。'});
  const winner={playerName:'金球候选人一',teamName:team.name,score:92,appearances:14,goals:9,assists:4,averageRating:8.2,breakdown:{goals:36,assists:12,rating:40.5,appearances:3.5}};
  const podium=[winner,{...winner,playerName:'金球候选人二',score:85},{...winner,playerName:'金球候选人三',score:80}];
  service.pushInbox(team,{id:'ballon-dor:ui',type:'reward',title:'当日金球奖',body:'评选规则说明',payload:{winner,podium,rewarded:true,rewardAmount:10000}});
  service.pushInbox(team,{id:'daily-season-settlement:ui',type:'reward',title:'联赛结算',body:'赛季排名奖励已到账',payload:{division:'B',rank:2,points:29,coins:8000,packQuantity:2,packType:'legend-random'}});
  service.save({skipDailyBackup:true});
  await start();
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1500,height:1000}}),errors=[],readChunks=[];
  page.on('pageerror',error=>{errors.push(error.message);console.error('PAGEERROR',error.message);});
  page.on('request',request=>{if(request.url().endsWith('/inbox/read-batch'))readChunks.push(request.postDataJSON().messageIds.length);});
  await page.addInitScript(a=>{localStorage.setItem('football_test1_versus_account_v1',JSON.stringify(a));sessionStorage.setItem('football_test1_versus_browser_session_v1','1');localStorage.setItem('football_test1_versus_view_v1',JSON.stringify({playerId:a.profile.id,mode:'league',leagueTab:'inbox'}));},account);
  await page.goto(server.url+'/versus/');await page.locator('.league-inbox').waitFor();
  const inbox=async()=>{if(!await page.locator('.league-nav [data-league-tab="inbox"]').isVisible()) {const box=await page.locator('.league-sidebar-handle').boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);}await page.locator('.league-nav [data-league-tab="inbox"]').click();};
  const mail=async id=>{await page.locator(`[data-league-inbox-message="${id}"]`).click();await page.locator(".league-mail-reader>header").waitFor();};
  await mail(settlement.id);
  const reader=page.locator('.league-mail-reader');
  assert.match(await reader.innerText(),/已自动到账/);assert.match(await reader.innerText(),/杯赛停赛1场/);
  assert.equal(await reader.locator('.mail-score-hero.is-win').count(),1);
  assert.equal(await reader.locator('.mail-score-row .mail-team-crest').count(),2);
  assert.equal(await reader.locator('.mail-next-card .mail-team-crest').count(),1);
  assert.equal(await reader.locator('details').filter({hasText:'赛前轮换'}).getAttribute('open'),null);
  await reader.locator('summary').filter({hasText:'赛前轮换'}).click();
  assert.match(await reader.innerText(),/轮休队员 → 替补队员/);
  await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(350);
  await page.screenshot({path:out+'/match-desktop.png'});
  await reader.locator('[data-inbox-nav="packs"]').click();
  assert.ok(await page.locator('[data-backpack-page="packs"]').count());
  assert.equal(await page.locator('.league-mail-reader').count(),0);
  await inbox();await mail('card-ui');
  assert.equal(await reader.locator('.mail-banner.is-gold').count(),1);
  await page.locator('[data-inbox-nav="cards"]').click();
  assert.match(await page.locator('.league-nav [data-league-tab="cards"]').getAttribute('class'),/active/);
  await inbox();await mail(daily.id);
  assert.match(await reader.innerText(),/今日战绩/);await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(350);await page.screenshot({path:out+'/daily-desktop.png'});
  await mail(digest.id);assert.equal(await reader.locator('.mail-activity-list li').count(),4);
  await reader.locator('[data-inbox-nav="television"]').click();
  assert.equal(await page.locator('.league-mail-reader').count(),0);
  await inbox();await mail(settlement.id);
  await reader.locator('[data-inbox-nav="squad"]').click();
  assert.equal(await page.locator('.league-mail-reader').count(),0);
  await inbox();await mail(settlement.id);
  await reader.locator('[data-inbox-nav="schedule"]').click();
  assert.equal(await page.locator('.league-mail-reader').count(),0);
  await inbox();await mail(settlement.id);
  await page.setViewportSize({width:390,height:844});
  await reader.scrollIntoViewIfNeeded();await page.waitForTimeout(350);await page.screenshot({path:out+'/match-mobile.png'});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile has horizontal overflow');
  assert.ok(await reader.locator('[data-inbox-nav="packs"]').isVisible());
  await page.setViewportSize({width:1500,height:1000});await mail(digest.id);
  await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(350);
  await page.screenshot({path:out+'/digest-desktop.png'});
  for (const width of [1500,390]) {
    await page.setViewportSize({width,height:width===390?844:1000});
    for (const [id,selector] of [['ballon-dor:ui','.mail-ballon-hero'],['daily-season-settlement:ui','.mail-ceremony-hero']]) {
      await mail(id);
      const hero=reader.locator(selector);
      await hero.scrollIntoViewIfNeeded();
      await hero.locator('img').evaluate(img=>img.decode());
      if (id.startsWith('ballon-dor')) {
        assert.equal(await reader.locator('.mail-ballon-table tbody tr').count(),3);
        const table=reader.locator('.mail-ballon-table-wrap');
        assert.equal(await table.locator('thead th').count(),9);
        await table.screenshot({path:path.join(out,'ballon-table-'+width+'.png')});
        if(width===390) {
          assert.ok(await table.evaluate(el=>{el.scrollLeft=el.scrollWidth;return el.scrollLeft>0;}));
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        }
        assert.equal(await reader.locator('.mail-bd-chip').count(),4);
      } else {
        assert.match(await hero.innerText(),/黄冠联赛第 2 名/);
        assert.ok(await reader.locator('[data-inbox-nav="packs"]').isVisible());
      }
      assert.ok(await hero.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await hero.screenshot({path:path.join(out,id.split(':')[0]+'-'+width+'.png')});
    }
  }
  assert.deepEqual(errors,[]);
  const result={functionalOnly:true,oneSettlement:true,automaticRewardVisible:true,cupAvailability:true,rotationExpand:true,packAndCardRoutes:true,tacticsAndScheduleRoutes:true,dailySummary:true,digest:true,ballonDorPodium:true,seasonCeremony:true,mobileNoOverflow:true,pageErrors:errors};
  fs.writeFileSync(out+'/result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{
  await browser?.close();await server?.stop();
  assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep+'yffm-inbox-ui-'));
  fs.rmSync(dir,{recursive:true,force:true});
}
