import assert from 'node:assert/strict';
import test from 'node:test';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {knockoutCupMarkup} from '../versus/public/division-ui.js';

test('Swiss cup draws only completed record groups and permanently fills the eight seeds in waves',()=>{
  let now = Date.parse('2026-12-01T10:00:00+08:00');
  const halfHour = 30 * 60_000;
  const service=new YellowDogsLeagueService({statePath:null,backupDir:null,now:()=>now});
  const badge=()=>service.leagueHead({id:'cup-viewer'}).cupNavigationStage;
  assert.equal(badge(),null);
  service.startCup();
  assert.equal(badge(),null);
  const cup=service.state.cup, locked=new Map();
  let matches=0;
  const firstKickoff=cup.nextRoundAt;
  for (let round=1;round<=5;round++) {
    assert.equal(cup.nextRoundAt,firstKickoff+(round-1)*halfHour);
    now=cup.nextRoundAt+5*60_000;
    const event=cup.events.at(-1), fixtures=service.cupEventFixtures(event);
    assert.equal(event.stage,'swiss');
    assert.equal(fixtures.length,[8,8,8,6,3][round-1]);
    assert.equal(new Set(fixtures.flatMap(f=>[f.homeId,f.awayId])).size,2*fixtures.length);
    event.startedAt=cup.nextRoundAt;
    event.status='running';
    assert.equal(badge(),'swiss');
    const size=cup.events.length;
    service.completeCupEvent(event);assert.equal(cup.events.length,size);
    for (const [i,f] of fixtures.entries()) {
      const home=cup.table[f.homeId],away=cup.table[f.awayId];
      assert.deepEqual([home.won,home.lost,home.status],[away.won,away.lost,'active']);
      if(round===1) assert.notEqual(...[f.homeId,f.awayId].map(id=>service.state.teams.find(t=>t.id===id).division));
      const teams=[f.homeId,f.awayId].map(id=>({id,name:id,players:[],formation:'4-4-2'}));
      const winnerIndex=(i+round)%2;
      const goals = round===5 ? 40 : round===4 ? 8 : 0;
      const score = winnerIndex ? [0,goals] : [goals,0];
      service.finalizeCupFixture(f,event,{winnerIndex,report:{teams,score,penalties:goals?null:winnerIndex?[4,5]:[5,4],importantEvents:[]}});
      matches++;
    }
    service.completeCupEvent(event);service.completeCupEvent(event);
    const standings=service.cupStandings();
    for(const t of standings.filter(t=>t.swissSeed)){
      if(locked.has(t.id))assert.equal(t.swissSeed,locked.get(t.id));
      locked.set(t.id,t.swissSeed);
    }
    assert.equal(locked.size,[0,0,2,5,8][round-1]);
    if(round<5) assert.equal(cup.knockout.quarterfinals.length,0);
    if(round===3){
      const html=knockoutCupMarkup({cup:service.cupView()},String,(id,name)=>name,String);
      assert.match(html,/ko-eight/);assert.doesNotMatch(html,/ko-col-r16/);
      assert.ok(html.includes('#1 · '+standings.find(t=>t.swissSeed===1).name));assert.match(html,/已淘汰/);
    }
  }
  assert.equal(matches,33);
  const view = service.cupView();
  assert.equal(view.navigationStage,'quarterfinals');
  const seeds = view.standings.slice(0,8);
  assert.deepEqual(seeds.map(t=>t.swissSeed),[1,2,3,4,5,6,7,8]);
  assert.deepEqual(seeds.map(t=>[t.won,t.lost]),[[3,0],[3,0],[3,1],[3,1],[3,1],[3,2],[3,2],[3,2]]);
  const gd = t => t.goalsFor - t.goalsAgainst;
  assert.ok(seeds.slice(2,5).every(t=>gd(t)>gd(seeds[0])));
  assert.ok(seeds.slice(5).every(t=>gd(t)>gd(seeds[2])));
  assert.deepEqual(view.swissSchedule.map(r=>r.kickoff),Array.from({length:5},(_,i)=>firstKickoff+i*halfHour));
  const page=knockoutCupMarkup({cup:view,ownTeam:{id:seeds[0].id}},String,(id,name)=>name,String);
  assert.equal((page.match(/data-league-team-detail=/g)??[]).length,16);
  assert.equal((page.match(/class="swiss-match" data-league-match-detail=/g)??[]).length,33);
  assert.match(page,/id="yffm-cup-view-tree"[^>]*checked/);
  for(const label of ['2-0 晋级战','1-1 胶着组','0-2 生死战','2-2 决胜战','点球 5-4','我的球队','8 强晋级线']) assert.ok(page.includes(label),label);
  assert.equal((page.match(/class="swiss-result (?:win|loss)"/g)??[]).length,66);
  assert.ok(page.indexOf('class="league-table swiss-table"') < page.indexOf('class="swiss-tabs"'));
  assert.doesNotMatch(page,/已抽签 ·|待抽签 ·/);
  assert.doesNotMatch(page,/<th[^>]*>(状态|对手胜率)<|>我的球队</);

  assert.deepEqual(cup.knockout.quarterfinals.map(t=>t.teams.map(id=>cup.table[id].swissSeed)),[[8,1],[5,4],[7,2],[6,3]]);
  while(cup.status==='active'){
    assert.equal(cup.nextRoundAt,firstKickoff+(cup.events.length-1)*halfHour);
    now=cup.nextRoundAt+5*60_000;
    const event=cup.events.at(-1);
    assert.equal(badge(),event.stage);
    for(const f of service.cupEventFixtures(event)){Object.assign(f,{score:[1,0],winnerId:f.homeId,status:'complete'});matches++;}
    service.completeCupEvent(event);
  }
  assert.equal(matches,46);assert.equal(cup.knockout.final[0].legs.length,1);assert.ok(cup.championId);
  assert.equal(badge(),null);
});
