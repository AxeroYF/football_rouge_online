import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {runCoachOnce} from './matchday-coach.mjs';
import {handleCoachApi} from '../versus/matchday-coach.js';

// Every mutable path belongs to a fresh test world. Import the game singleton only afterwards.
const source = path.resolve('data/s4-test/yffm1-beta/worlds/playtest-01');
const resumeArg=process.argv.find(arg=>arg.startsWith('--resume='));
fs.mkdirSync('outputs',{recursive:true});
const root=resumeArg ? fs.realpathSync(resumeArg.slice(9)) : fs.mkdtempSync(path.resolve('outputs/coach-season-'));
assert.equal(path.dirname(root),fs.realpathSync('outputs'));
assert.match(path.basename(root),/^coach-season-[a-zA-Z0-9]+$/);
const replayArg=process.argv.find(arg=>arg.startsWith('--replay='));
const replayFile=replayArg && path.resolve(replayArg.slice('--replay='.length));
assert.ok(!(replayFile&&resumeArg));
const sampleArg=process.argv.find(arg=>arg.startsWith('--sample='));
const sample=sampleArg ? Number(sampleArg.slice(9)) : 0;
if(sampleArg)assert.ok(Number.isInteger(sample)&&sample>=1&&sample<=14&&!replayFile&&!resumeArg,'--sample=1..14 需要新建测试副本');
async function recordedEvent(index) {
  if (!replayFile) return null;
  // A verification run may follow the live audit without billing the model again.
  for (let i=0;i<120;i++) {
    let audit;
    try {audit=JSON.parse(fs.readFileSync(replayFile,'utf8'));} catch (error) {if (!(error instanceof SyntaxError)) throw error;}
    if (audit?.events[index]) return audit.events[index];
    await delay(5000);
  }
  throw new Error('等待原始逐场审计记录超时');
}
const token = randomBytes(32).toString('hex');
Object.assign(process.env,{APP_ENV:'test',YFFM_COACH_TOKEN:token,YFFM_TEST_ANYTIME:'0',
  YELLOWDOGS_LEAGUE_PATH:path.join(root,'league.json'),VERSUS_ACCOUNTS_PATH:path.join(root,'accounts.json'),
  YDL_PLAYER_PROFILE_ROOT:path.join(root,'profiles'),YDL_CONTENT_OVERRIDES_PATH:path.join(root,'content.json'),
  YDL_PLAYER_CARD_STUDIO_PATH:path.join(root,'studio.json')});
if(!resumeArg)for (const [from,to] of [['ydl-content-overrides.json','content.json'],['ydl-player-card-studio.json','studio.json']]) fs.copyFileSync(replayFile ? path.join(path.dirname(replayFile),to) : path.join(source,from),path.join(root,to));
await import('../versus/ydl-content-store.js');
const {YellowDogsLeagueService,S4_BOND_CATALOG} = await import('../versus/league-service.js');
const {REAL_PLAYERS} = await import('../versus/player-pool.js');
const {YDL_TRAIT_CARDS} = await import('../versus/trait-pool.js');
const {openFormalSchedule} = await import('../versus/v4-host/formal-schedule.js');
const shard = path.join(source,'yellowdogs-league.json.shards');
const read = file => JSON.parse(fs.readFileSync(path.join(shard,file),'utf8'));
const shards = replayFile || resumeArg ? null : read('manifest.json').shards;
const checkpointArg=process.argv.find(arg=>arg.startsWith('--checkpoint='));
const checkpoint=resumeArg ? path.join(root,'world.json') : replayFile && (checkpointArg ? path.resolve(checkpointArg.slice(13)) : path.join(path.dirname(replayFile),'seed.json'));
const core=checkpoint ? JSON.parse(fs.readFileSync(checkpoint,'utf8')) : read(shards.core);
const pilot = core.teams.find(t => t.name === 'ChatGPT测试队' && t.ownerId);
assert.ok(pilot);
assert.ok(!core.activeLoans.some(l=>l.status==='active' && [l.fromOwnerId,l.toOwnerId].includes(pilot.ownerId)), '试点球队有活跃租约，需同时导入租约双方');
process.env.YFFM_COACH_TEAM_ID=pilot.id;
process.env.YFFM_COACH_OWNER_ID=pilot.ownerId;
const date = core.season.date;
const base = Date.parse(date+'T10:00:00+08:00');
let time = base-600000;
const createService = options => new YellowDogsLeagueService(options);
let coachStarted=null;
const options = {statePath:path.join(root,'world.json'),backupDir:null,now:()=>time+(coachStarted===null?0:Date.now()-coachStarted)};
if(replayFile) fs.copyFileSync(checkpoint,options.statePath);
let service = createService({...options,preserveBootSchedule:true});
if(!checkpoint){
  const teamIndex = service.state.teams.findIndex(t=>t.id===pilot.id);
  const seat = service.state.teams[teamIndex];
  service.state.teams[teamIndex]={...pilot,division:seat.division,table:seat.table,form:[],matchdayCoach:null};
  service.state.wallets[pilot.ownerId]={...core.wallets[pilot.ownerId]};
  const assets=read(shards.assets.meta);
  const testAssets = service.state.s4Assets;
  Object.assign(testAssets.cards,read(shards.assets.cards[pilot.ownerId]));
  Object.assign(testAssets.ownerships,Object.fromEntries(Object.entries(assets.ownerships).filter(([,owner])=>owner===pilot.ownerId)));
  testAssets.rosterLimitBonuses={...testAssets.rosterLimitBonuses,[pilot.ownerId]:assets.rosterLimitBonuses?.[pilot.ownerId] ?? 0};
  testAssets.nextCardSequence=assets.nextCardSequence;
  service.state.season.firstRoundAt=service.state.season.nextRoundAt=base;
  service.startCup();
  service.state.cup.nextRoundAt=base+900000;
  service.save({skipDailyBackup:true});
  fs.copyFileSync(options.statePath,path.join(root,'seed.json'));
}
const catalog={catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS,bondCatalog:S4_BOND_CATALOG};
const hostOptions={createService,getCatalog:()=>catalog,now:()=>time,rooms:{account:id=>({id})}};
const server = http.createServer((req,res)=>handleCoachApi(service,catalog,req,res,req.url,
  async stream=>{let s='';for await(const c of stream)s+=c;return JSON.parse(s);},
  (r,status,body)=>{r.writeHead(status,{'content-type':'application/json'});r.end(JSON.stringify(body));}));
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const url='http://127.0.0.1:'+server.address().port;
const headers={authorization:'Bearer '+token,'content-type':'application/json'};
const post = body=>fetch(url+'/api/bot/v1/lineup',{method:'POST',headers,body:JSON.stringify(body)});
const report={date,team:pilot.name,roster:pilot.rosterIds.length,mode:replayFile?'recorded-decisions':'live-codex',clock:'accelerated test clock',seasonId:service.state.season.id,events:[],passed:false};
if(sample)Object.assign(report,{sample,decisionClock:'wall time from window open',faultInjection:false});
const inherited=(service.state.season.currentRound ?? 0)+service.state.cup.events.filter(e=>e.status==='complete').length;
if(resumeArg){
  const prior=JSON.parse(fs.readFileSync(path.join(root,'audit.json'),'utf8'));
  assert.equal(prior.seasonId,report.seasonId);
  assert.equal(prior.events.length,inherited);
  assert.equal(service.state.matches.length,prior.events.reduce((sum,e)=>sum+e.matches,0));
  assert.ok(!service.state.v4LocalLeagueRounds?.active && !service.state.v4LocalCupEvents?.active,'从已完成的轮次检查点继续');
  report.events=prior.events;report.resumedAfterEvent=inherited;
}else if(inherited){assert.ok(replayFile);report.inheritedEvents=inherited;for(let i=0;i<inherited;i++)report.events.push(await recordedEvent(i));}
const save=()=>{
  const destination=path.join(root,'audit.json');
  fs.writeFileSync(destination+'.pending',JSON.stringify(report,null,2));
  fs.renameSync(destination+'.pending',destination);
};
console.log(root);
try {
  const unauthorized=await fetch(url+'/api/bot/v1/matchday-state');assert.equal(unauthorized.status,401);
  let host=await openFormalSchedule({service,...hostOptions});
  for(let eventIndex=inherited;eventIndex<21;eventIndex++){
    const leagueAt=service.state.season.status==='active'?service.state.season.nextRoundAt:Infinity;
    const cupAt=service.state.cup.status==='active'?service.state.cup.nextRoundAt:Infinity;
    const kickoff=Math.min(leagueAt,cupAt), kind=leagueAt<=cupAt?'league':'cup';
    assert.ok(Number.isFinite(kickoff));
    time=kickoff-600000;
    const state=(await (await fetch(url+'/api/bot/v1/matchday-state',{headers})).json()).state;
    const participates=state?.meta.kickoffAt===kickoff;
    const prior=await recordedEvent(eventIndex);
    if(prior){assert.equal(prior.kickoff,kickoff);assert.equal(prior.kind,kind);assert.equal(Boolean(prior.run),participates);}
    let run=null, payload=null;
    if(participates){
      assert.equal(state.status,'open');
      const scheduledFault=sample ? null : ['offline','quota','timeout'][eventIndex-3];
      const fault=prior ? prior.run.injected : scheduledFault;
      if(prior){
        // Replay the recorded decision through the game API, including audits from before the cadence change.
        run=structuredClone(prior.run);
        if(run.status==='accepted'){
          const reply=await post({...state.meta,decision:run.decision});
          assert.equal(reply.status,200);assert.equal((await reply.json()).receipt,run.receipt);
        }
      }else{
        const decide=fault ? async()=>{throw new Error(fault);} : undefined;
        if(sample)coachStarted=Date.now();
        try {run=await runCoachOnce({url,token,decide});}
        finally {coachStarted=null;}
        run.injected=run.status==='cooldown' ? null : fault ?? null;
      }
      if(run.status==='accepted'){
        payload={seasonId:state.meta.seasonId,matchId:run.matchId,teamId:pilot.id,binding:state.meta.binding,decision:run.decision};
        assert.equal((await (await post(payload)).json()).receipt,run.receipt);
        assert.equal((await post({...payload,teamId:'other-team'})).status,409);
        if(eventIndex===0){
          service=createService(options);
          assert.equal((await (await post(payload)).json()).receipt,run.receipt);
          host=await openFormalSchedule({service,...hostOptions});
        }
      }else{
        time=state.meta.lockAt;
        assert.equal((await post({teamId:pilot.id,seasonId:state.meta.seasonId,matchId:state.meta.matchId,decision:{}})).status,409);
      }
    }
    time=kickoff;
    let result=await host.start(kind);
    while(!result.complete){assert.ok(result.pendingReleaseAt>time);time=result.pendingReleaseAt;result=await host.resume();}
    const records=kind==='league'?service.state.v4LocalLeagueRounds.rounds:service.state.v4LocalCupEvents.events;
    const completed=Object.values(records).find(r=>r.startedAt===kickoff && r.status==='complete');
    assert.ok(completed);
    const task=completed.tasks.find(t=>t.envelope.input.teams.some(side=>side.id===pilot.id));
    assert.equal(Boolean(task),participates);
    const event={kind,kickoff,startedAt:completed.startedAt,matches:completed.tasks.length,run};
    if(task){
      const side=task.envelope.input.teams.findIndex(t=>t.id===pilot.id), input=task.envelope.input.teams[side];
      const match=service.state.matches.find(m=>m.report?.fixtureId===task.fixture.id);
      const actual=match.report.teams[side].players.filter(p=>p.startedMatch).map(p=>p.id);
      if(prior){assert.deepEqual(actual,prior.actual);assert.deepEqual(match.score,prior.score);}
      const pinned=input.players.map(p=>p.id);
      assert.deepEqual([...actual].sort(),[...pinned].sort());
      if(run?.receipt){
        assert.equal(task.envelope.lineupSchemeIds[side],run.receipt);
        const requested=run.decision.starting_xi.map(p=>p.player_id);
        const rotated=requested.map(id=>input.prematchRotations?.find(r=>r.outId===id)?.inId ?? id);
        assert.deepEqual(pinned,rotated);
        assert.equal(input.captainId,pinned.includes(run.decision.captain_id)?run.decision.captain_id:null);
        if(sample){
          event.acceptedBeforeLockMs=state.meta.lockAt-service.state.teams.find(t=>t.id===pilot.id).matchdayCoach.receipts[run.matchId].acceptedAt;
          assert.ok(event.acceptedBeforeLockMs>0);
        }
      }else assert.ok(!task.envelope.lineupSchemeIds[side]?.startsWith('coach-'));
      Object.assign(event,{fixture:task.fixture.id,actual,captain:input.captainId,rotations:input.prematchRotations ?? [],score:match.score});
    }
    report.events.push(event);save();
    const progress=sample ? report.events.filter(e=>e.run).length+'/'+sample : report.events.length+'/21';
    console.log(kind,completed.number,progress,run?.status??'other teams');
    if(sample && report.events.filter(e=>e.run).length===sample)break;
  }
  if(sample){
    const runs=report.events.flatMap(e=>e.run?[e.run]:[]);
    assert.equal(runs.length,sample);
    report.accepted=runs.filter(r=>r.status==='accepted').length;
    report.modelCalls=runs.reduce((n,r)=>n+r.attempts.length,0);
    report.cooldown=runs.filter(r=>r.status==='cooldown').length;
    report.passed=report.accepted>0 && report.accepted+report.cooldown===sample;
    save();
    assert.ok(report.passed,'部分抽样比赛未在锁定前收到模型决定，详见逐场审计');
  }else{
    assert.equal(service.state.matches.filter(m=>m.competition==='league').length,112);
    assert.equal(service.state.matches.filter(m=>m.competition==='cup').length,29);
    assert.equal(service.state.season.currentRound,14);assert.equal(service.state.cup.status,'completed');
    const settlement=service.settleDailySeason({manual:true});assert.equal(settlement.status,'completed');
    report.settlement=settlement.id;
    report.accepted=report.events.filter(e=>e.run?.status==='accepted').length;
    report.modelCalls=replayFile?0:report.events.flatMap(e=>e.run&&!e.run.injected?e.run.attempts:[]).length;
    report.passed=report.accepted>0 &&
      report.events.filter(e=>e.kind==='league'&&e.actual).length===14;
    save();assert.ok(report.passed,'整季已结算，但没有验证真实模型决策');
  }
} finally {server.close();}

