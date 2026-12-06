import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {REAL_PLAYERS} from '../versus/player-pool.js';
import {YDL_TRAIT_CARDS} from '../versus/trait-pool.js';
import {formationSlots,handleCoachApi,productionCoachRequest,scheduledCoachSnapshot} from '../versus/matchday-coach.js';
import {beginScheduledLeagueRound} from '../versus/v4-host/scheduled-league.js';
import {coachBrief,runCoachOnce,runCoachTurn} from '../scripts/matchday-coach.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('production coaches can face one another, keep separate receipts, and suspend during offseason',async t=>{
  const kickoff=Date.parse('2026-11-29T10:00:00+08:00');
  const service=new YellowDogsLeagueService({statePath:null,backupDir:null,now:()=>kickoff-600000});
  service.state.season.firstRoundAt=service.state.season.nextRoundAt=kickoff;
  const round=service.state.rounds[0],fixture=round.fixtures[0];
  const roster=[fixture.homeId,fixture.awayId].map((id,i)=>({id,ownerId:'coach-'+i,name:['ChatGPT测试队','Gemini测试队'][i]}));
  for(const identity of roster)Object.assign(service.state.teams.find(t=>t.id===identity.id),identity);
  for(const [key,value] of Object.entries({APP_ENV:'production',YFFM_PRODUCTION_COACH_ROSTER:JSON.stringify(roster)})){
    const old=process.env[key];process.env[key]=value;
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
  }
  const catalog={catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS};
  let writes=0,calls=0;service.save=()=>{writes++;};
  const run=identity=>runCoachTurn({request:(endpoint,body)=>productionCoachRequest(service,catalog,identity,endpoint,body),
    decide:async state=>{
      calls++;assert.equal(state.club.name,identity.name);
      const formation='4-3-3',xi=coachBrief(state).choices[formation].xi.map(n=>state.squad[n-1].id);
      return {formation,starting_xi:xi.map((player_id,i)=>({slot:formationSlots[formation][i],player_id})),captain_id:xi[0],
        stamina_threshold:65,tactics:{opening:'control',leading:{style:'protect',goal_diff:1},trailing:{style:'press',goal_diff:1}}};
    }});
  assert.throws(()=>productionCoachRequest(service,catalog,{...roster[0],ownerId:roster[1].ownerId},'matchday-intervention'),/身份/);
  const results=await Promise.all(roster.map(run));
  assert.deepEqual(results.map(r=>r.status),['accepted','accepted']);
  assert.notEqual(results[0].receipt,results[1].receipt);
  const snapshot=()=>scheduledCoachSnapshot({league:service.state,...catalog},round.fixtures,'league',1);
  const active=snapshot();
  for(const [i,id] of [fixture.homeId,fixture.awayId].entries())assert.equal(active.teams.find(t=>t.id===id).lineupSchemeAssignments.league,results[i].receipt);
  assert.equal((await run(roster[0])).status,'cooldown');
  service.state.season.status=service.state.cup.status='completed';
  const paused=snapshot();
  for(const [i,id] of [fixture.homeId,fixture.awayId].entries())assert.notEqual(paused.teams.find(t=>t.id===id).lineupSchemeAssignments?.league,results[i].receipt);
  assert.deepEqual((await Promise.all(roster.map(run))).map(r=>r.status),['offseason','offseason']);
  assert.equal(calls,2);assert.equal(writes,4);
});

test('coach briefing preserves shirt numbers and suggests legal XIs without injured or duplicate players',()=>{
  const squad=Array.from({length:15},(_,i)=>({id:'card-'+i,role:i<3?'GK':'CB',overall:80,fitness:90,available:i!==0&&i!==4}));
  const state={squad,meta:{competition:'league',kickoffAt:10000,followingKickoff:70000},
    club:{name:'home',recent:[],defaultXI:[squad[0].id,squad[2].id],captain:squad[2].id},
    standings:[],opponent:{recent:[]}};
  const view=coachBrief(state);
  assert.equal(view.nextGameInMinutes,1);
  assert.equal(view.club.captain,3);
  assert.equal(view.players.length,13);
  assert.deepEqual(Object.keys(view.choices),Object.keys(formationSlots));
  for (const {xi} of Object.values(view.choices)){
    assert.equal(xi.length,11);assert.equal(new Set(xi).size,11);
    assert.equal(squad[xi[0]-1].role,'GK');
    assert.ok(xi.every(n=>squad[n-1].available));
    assert.ok(xi.slice(1).every(n=>squad[n-1].role!=='GK'));
  }
  squad.filter(p=>p.role==='GK').forEach(p=>p.available=false);
  assert.deepEqual(coachBrief(state).choices,{});
});

test('model retries share the time left to lock and leave time to recover the receipt',async t=>{
  let windowMs=300000;
  const server=http.createServer((req,res)=>res.end(JSON.stringify({state:{status:'open',
    meta:{seasonId:'S',teamId:'T',matchId:'M',binding:'fixture',serverNow:0,lockAt:windowMs}}})));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  const budgets=[];
  const options={url:'http://127.0.0.1:'+server.address().port,token:'pilot',
    decide:async(_,feedback,budget)=>{
      assert.equal(feedback,budgets.length?'timeout':'');
      budgets.push(budget);throw new Error('timeout');
    }};
  assert.equal((await runCoachOnce(options)).status,'fallback');
  assert.equal(budgets.length,2);
  assert.ok(budgets[0]>120000 && budgets[0]<=186000);
  assert.ok(budgets[1]>budgets[0] && budgets[1]<=279000);
  windowMs=2000;
  assert.equal((await runCoachOnce(options)).attempts.length,0);
});

test('a lost POST response recovers the same receipt without a second model call',async t=>{
  const meta={seasonId:'S',teamId:'T',matchId:'M',binding:'fixture',serverNow:0,lockAt:420000};
  const bodies=[];
  const server=http.createServer(async(req,res)=>{
    if(req.url.endsWith('/matchday-intervention'))return res.end(JSON.stringify({state:{meta,status:'open'}}));
    let body='';for await(const part of req)body+=part;
    bodies.push(body);
    if(bodies.length===1)return res.destroy();
    res.end(JSON.stringify({receipt:'coach-confirmed'}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  let calls=0;
  const result=await runCoachOnce({url:'http://127.0.0.1:'+server.address().port,token:'test',
    decide:async()=>{calls++;return {captain_id:'captain'};}});
  assert.equal(calls,1);assert.equal(result.receipt,'coach-confirmed');
  assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);
});

test('pilot authorization, one-match persistence, lock and availability recheck',async t=>{
  const kickoff=Date.parse('2026-11-29T10:00:00+08:00');
  let time=kickoff-600000;
  const service=new YellowDogsLeagueService({statePath:null,backupDir:null,now:()=>time,rng:()=>.5});
  const team=service.state.teams[0];
  const set=(key,value)=>{const prior=process.env[key];process.env[key]=value;t.after(()=>{if(prior==null)delete process.env[key];else process.env[key]=prior;});};
  set('APP_ENV','test');set('YFFM_COACH_TOKEN','test-token');set('YFFM_COACH_TEAM_ID',team.id);
  set('YFFM_COACH_OWNER_ID','pilot');
  Object.assign(team,{name:'ChatGPT测试队',ownerId:'pilot'});
  service.state.season.nextRoundAt=kickoff;service.state.season.firstRoundAt=kickoff;
  let saves=0;
  service.save=()=>{saves++;};
  const catalog={catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS};
  const request=(method,body={},authorization='Bearer test-token')=>handleCoachApi(service,catalog,{method,headers:{authorization}},null,
    '/api/bot/v1/'+(method==='GET'?'matchday-state':'lineup'),async()=>body,(_,status,data)=>({status,...data}));
  assert.equal((await request('GET',{},'')).status,401);
  process.env.APP_ENV='production';assert.equal((await request('GET')).status,404);process.env.APP_ENV='test';
  time--;assert.equal((await request('GET')).state.status,'closed');time++;
  const {state}=await request('GET');
  const players=[state.squad.find(p=>p.role==='GK'),...state.squad.filter(p=>p.role!=='GK'&&p.secondaryRole!=='GK').slice(0,10)];
  const decision={formation:'4-3-3',captain_id:players[0].id,stamina_threshold:65,
    starting_xi:players.map((p,i)=>({slot:formationSlots['4-3-3'][i],player_id:p.id})),
    tactics:{opening:'control',leading:{style:'protect',goal_diff:2},trailing:{style:'press',goal_diff:1}}};
  const payload={seasonId:state.meta.seasonId,teamId:team.id,matchId:state.meta.matchId,binding:state.meta.binding,decision};
  service.state.season.nextRoundAt+=30000;
  assert.equal((await request('POST',payload)).status,409);
  service.state.season.nextRoundAt=kickoff;
  assert.equal((await request('POST',{...payload,matchId:'cup:another'})).status,409);
  const duplicate=structuredClone(payload);duplicate.decision.starting_xi[2].player_id=players[1].id;
  assert.equal((await request('POST',duplicate)).status,400);
  time=state.meta.lockAt;assert.equal((await request('POST',payload)).status,409);
  time--;const first=await request('POST',payload);assert.equal(first.status,200);
  time=kickoff;assert.deepEqual(await request('POST',payload),first);assert.equal(saves,1);
  assert.equal((await request('POST',{...payload,decision:{...decision,stamina_threshold:55}})).status,409);
  const round=service.state.rounds[0],source={league:service.state,...catalog};
  const original=JSON.stringify(team.lineupSchemes);
  const matchScheme=(kind)=>scheduledCoachSnapshot(source,round.fixtures,kind,1).teams.find(t=>t.id===team.id).lineupSchemeAssignments?.[kind];
  assert.equal(matchScheme('league'),first.receipt);assert.notEqual(matchScheme('cup'),first.receipt);
  team.playerState[players[1].id].injuryRounds=1;assert.notEqual(matchScheme('league'),first.receipt);
  assert.equal(JSON.stringify(team.lineupSchemes),original);

  // Hold a model response across kickoff. The scheduler must advance while inference is outstanding.
  delete team.matchdayCoach;
  delete team.playerState[players[1].id].injuryRounds;
  time=kickoff-600000;
  const server=http.createServer((req,res)=>handleCoachApi(service,catalog,req,res,req.url,
    async stream=>{let text='';for await(const chunk of stream)text+=chunk;return JSON.parse(text);},
    (r,status,value)=>{r.writeHead(status);r.end(JSON.stringify(value));}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  const pending=Promise.withResolvers(),entered=Promise.withResolvers();
  const coach=runCoachOnce({url:'http://127.0.0.1:'+server.address().port,token:'test-token',
    decide:async()=>{entered.resolve();await pending.promise;return decision;}});
  await entered.promise;
  time=kickoff;
  const locked=beginScheduledLeagueRound({league:service.state,seasonId:service.state.season.id,roundNumber:1,at:time,
    createService:options=>new YellowDogsLeagueService(options),...catalog});
  service.state=locked.league;
  pending.resolve();
  assert.equal((await coach).status,'fallback');assert.equal(locked.round.startedAt,kickoff);
  assert.equal(locked.round.tasks.length,8);
  assert.deepEqual(service.state.teams.find(t=>t.id===team.id).matchdayCoach.receipts,{});
});

test('league and cup share a persistent two-hour interval, even after a failed intervention',async t=>{
  const start=Date.parse('2026-11-29T10:00:00+08:00'),interval=7200000;
  let time=start;
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'coach-cadence-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const options={statePath:path.join(dir,'world.json'),backupDir:null,now:()=>time,preserveBootSchedule:true};
  let service=new YellowDogsLeagueService(options);
  const owner={id:'pilot',nickname:'教练'};
  service.beginDraft(owner,'ChatGPT测试队');service.autoDraft(owner);service.finishDraft(owner);
  const team=service.accountTeam(owner.id);
  for(const [k,v] of Object.entries({APP_ENV:'test',YFFM_COACH_TOKEN:'test',YFFM_COACH_TEAM_ID:team.id,YFFM_COACH_OWNER_ID:'pilot'})){
    const old=process.env[k];process.env[k]=v;t.after(()=>{if(old===undefined)delete process.env[k];else process.env[k]=old;});
  }
  const fixture=service.teamSchedule(team.id).find(f=>f.competition==='league');
  let competition='league';
  const schedule=()=>[{...fixture,id:competition+'-'+time,status:'scheduled',competition,startsAt:time+600000}];
  service.teamSchedule=schedule;
  const catalog={catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS};
  const server=http.createServer((req,res)=>handleCoachApi(service,catalog,req,res,req.url,
    async stream=>{let body='';for await(const chunk of stream)body+=chunk;return JSON.parse(body);},
    (r,status,body)=>{r.writeHead(status);r.end(JSON.stringify(body));}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  const calls=[];
  const run=()=>runCoachOnce({url:'http://127.0.0.1:'+server.address().port,token:'test',
    decide:async state=>{
      calls.push(state.meta.competition);
      if(state.meta.competition==='league')throw new Error('offline');
      const formation='4-3-3',xi=coachBrief(state).choices[formation].xi.map(n=>state.squad[n-1].id);
      return {formation,starting_xi:xi.map((player_id,i)=>({slot:formationSlots[formation][i],player_id})),
        captain_id:xi[0],stamina_threshold:65,tactics:{opening:'control',leading:{style:'protect',goal_diff:1},trailing:{style:'press',goal_diff:1}}};
    }});
  // Simultaneous runners can only start one intervention (including its one retry).
  const first=await Promise.all([run(),run()]);
  assert.deepEqual(first.map(r=>r.status).sort(),['cooldown','fallback']);
  service=new YellowDogsLeagueService(options);service.teamSchedule=schedule;
  competition='cup';time+=interval-1;
  assert.equal((await run()).status,'cooldown');
  assert.deepEqual(calls,['league','league']);
  time++;
  assert.equal((await run()).status,'accepted');
  competition='league';time+=1800000;
  assert.equal((await run()).status,'cooldown');
  assert.deepEqual(calls,['league','league','cup']);
});

