import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startLocalServer} from '../test/helpers/local-server.js';

const {chromium}=createRequire(process.env.PLAYWRIGHT_PACKAGE_PATH??import.meta.url)('playwright');
const server=await startLocalServer({publicOnly:false});
let browser;
try{
  const post=async(route,body)=>{
    const result=await fetch(server.url+'/api/versus/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const json=await result.json();assert.ok(json.ok,json.error);return json;
  };
  const account=await post('register',{nickname:'排阵验证',password:'isolated-lineups-only'});
  const identity={playerId:account.profile.id,accountToken:account.accountToken};
  await post('league/draft/start',{...identity,teamName:'排阵验证队'});
  await post('league/draft/auto',identity);await post('league/draft/finish',identity);
  const team=async()=>(await post('league',identity)).league.ownTeam;
  const initial=await team();
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page=await browser.newPage({viewport:{width:1280,height:850}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(a=>{
    localStorage.setItem('football_test1_versus_account_v1',JSON.stringify(a));
    sessionStorage.setItem('football_test1_versus_browser_session_v1','1');
    localStorage.setItem('football_test1_versus_view_v1',JSON.stringify({playerId:a.profile.id,mode:'league',leagueTab:'squad'}));
  },account);
  await page.goto(server.url+'/versus/');
  const open=page.getByRole('button',{name:'推荐阵容战术',exact:true});
  const modal=page.locator('.lineup-recommend-dialog');
  await open.waitFor();
  assert.ok(await open.evaluate(b=>b.nextElementSibling.hasAttribute('data-league-auto-duties')));
  await open.click();
  async function checkPreviewLayout(result){
    await modal.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
    const geometry=await modal.evaluate(el=>{
      const bounds=el.getBoundingClientRect();
      const footer=el.querySelector('footer').getBoundingClientRect();
      return {dx:bounds.x+bounds.width/2-innerWidth/2,dy:bounds.y+bounds.height/2-innerHeight/2,
        footerVisible:footer.bottom<=innerHeight && footer.top>=0,
        fields:[...el.querySelectorAll('.rec-pitch')].map(pitch=>{
          const rect=pitch.getBoundingClientRect();
          const arrows=[...pitch.querySelectorAll('[marker-end]')];
          return {ratio:rect.width/rect.height, markings:getComputedStyle(pitch.querySelector('.pitch-penalty-box')).display,
            hasArrows:arrows.length>0 && arrows.every(path=>pitch.contains(document.getElementById(path.getAttribute('marker-end').slice(5,-1)))),
            duties:[...pitch.querySelectorAll('.rec-player')].map(p=>({
              id:p.dataset.recPlayer,label:p.querySelector('.rec-player-duty').textContent,
              vector:pitch.querySelector(`[data-duty-vec-player="${CSS.escape(p.dataset.recPlayer)}"]`)?.dataset.vectorDuty,
              cardId:p.querySelector('.league-magnet-card .tactics-shield-card')?.dataset.playerCardId,
              fitness:!!p.querySelector('.league-magnet-fitness'),
            }))};
        })};
    });
    assert.ok(Math.abs(geometry.dx)<2 && Math.abs(geometry.dy)<2,JSON.stringify(geometry));
    assert.ok(geometry.footerVisible);
    for(const [i,field] of geometry.fields.entries()){
      assert.ok(Math.abs(field.ratio-68/105)<.003);assert.notEqual(field.markings,'none');assert.ok(field.hasArrows);
      for(const [j,d] of field.duties.entries()){
        const p=result.plans[i].starters[j];assert.equal(d.id,p.id);assert.equal(d.cardId,p.id);assert.ok(d.fitness && d.label);
        assert.equal(d.vector,p.role==='GK'?'goalkeeper':p.duty);
      }
    }
  }
  const choose=async(scope)=>{
    const response=page.waitForResponse(r=>r.url().endsWith('/team/recommend'));
    await modal.locator('[data-rec-mode="'+scope+'"]').click();
    const result=await (await response).json();assert.ok(result.ok,result.error);
    await modal.locator('.rec-card').first().waitFor();
    return result.recommendation;
  };
  for(const scope of ['league','cup']){
    const result=await choose(scope);assert.equal(result.plans.length,1);assert.equal(await modal.locator('.rec-player').count(),11);
    await checkPreviewLayout(result);
  }
  await checkPreviewLayout(await choose('both'));
  await modal.getByRole('button',{name:'取消'}).click();
  assert.deepEqual((await team()).lineupSchemes,initial.lineupSchemes);
  await page.setViewportSize({width:390,height:844});
  await open.click();
  const both=await choose('both');
  await checkPreviewLayout(both);
  assert.equal(await modal.locator('.rec-player').count(),22);
  const first=modal.locator('.rec-player').first();
  const lockedId=await first.getAttribute('data-rec-player');
  const lockedResponse=page.waitForResponse(r=>r.url().endsWith('/team/recommend'));
  await first.click();assert.ok((await (await lockedResponse).json()).ok);
  await modal.locator('[data-rec-player="'+lockedId+'"][aria-pressed="true"]').first().waitFor();
  assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const applyResponse=page.waitForResponse(r=>r.url().endsWith('/recommend/apply'));
  await modal.getByRole('button',{name:'应用',exact:true}).click();
  const applied=await (await applyResponse).json();assert.ok(applied.ok,applied.error);
  await modal.waitFor({state:'detached'});await page.reload();await open.waitFor();
  const after=await team();
  assert.notEqual(after.lineupSchemeAssignments.league,after.lineupSchemeAssignments.cup);
  assert.equal(after.lineupSchemeAssignments.friendly,initial.lineupSchemeAssignments.friendly);
  for(const p of both.plans){const s=after.lineupSchemes.find(s=>s.id===after.lineupSchemeAssignments[p.competition]);assert.match(s.name,/^(联赛|杯赛)-\d+-Ai推荐$/);assert.equal(s.preferredStarterIds.length,11);}
  await page.setViewportSize({width:1440,height:900});
  const preset=phase=>page.locator(`[data-tactical-preset][data-plan-state="${phase}"]`);
  const saveNext=()=>page.waitForResponse(r=>r.url().endsWith('/league/team')&&r.request().method()==='POST');
  const previousLeading=await preset('leading').inputValue();
  const saved=saveNext();
  await preset('opening').selectOption('press');
  assert.equal(await preset('opening').locator('option:checked').innerText(),'前场压迫');
  assert.ok((await (await saved).json()).ok);
  await page.reload();await open.waitFor();
  assert.equal(await preset('opening').inputValue(),'press');
  assert.equal(await preset('leading').inputValue(),previousLeading);
  await page.locator('[data-league-principle="defensiveBlock"][data-plan-state="opening"]').selectOption('midBlock');
  assert.equal(await preset('opening').locator('option:checked').innerText(),'自定义原则组合');
  assert.deepEqual(errors,[]);console.log('PASS: all recommendation scopes, cancel/apply, bindings, preset selection, reload and custom principles');
}finally{await browser?.close();await server.stop();}
