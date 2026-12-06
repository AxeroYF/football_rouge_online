import {startLegacyKnockoutCup} from './helpers/legacy-knockout-cup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {YellowDogsLeagueService,S4_BOND_CATALOG} from '../versus/league-service.js';
import {REAL_PLAYERS} from '../versus/player-pool.js';
import {YDL_TRAIT_CARDS} from '../versus/trait-pool.js';
import {openFormalSchedule} from '../versus/v4-host/formal-schedule.js';
import {expireSeasonReplays} from '../versus/v4-host/goal-clips.js';
import {createArchive} from '../versus/v4-stream/archive.js';
import {createMatch,advanceMatch} from '../versus/v4/engine.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {createHash} from 'node:crypto';
import {openScheduledStorageSettlement} from '../versus/v4-host/canonical-storage-settlement.js';
import {createLocalDispatcher} from '../versus/v4-host/dispatcher.js';
import {openDispatchStore} from '../versus/v4-host/dispatch-store.js';
import {runShadowJob} from '../versus/v4-host/shadow-job.js';

test('a pinned cup job failed by the old report writer resumes and the eight second legs advance once',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'v4-cup-forfeit-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let time=Date.parse('2026-11-20T12:00:00+08:00');
  const now=()=>time,createService=options=>new YellowDogsLeagueService(options);
  const options={statePath:path.join(dir,'league.json'),backupDir:null,now};
  let service=createService(options);
  startLegacyKnockoutCup(service);
  const getCatalog=()=>({catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS,bondCatalog:S4_BOND_CATALOG});
  const open=()=>openFormalSchedule({service,createService,getCatalog,now,duration:60,rooms:{account:id=>({id})}});
  let host=await open();
  await host.start('cup');
  time+=60_000;
  await host.resume();
  const root=options.statePath+'.v4-schedule';
  const {engineVersion,sourceDigest}=JSON.parse(await fs.readFile(new URL('../versus/v4-rollout/scheduled-kernel.json',import.meta.url),'utf8'));
  const enginePin={engineVersion,sourceDigest};
  const settlement=await openScheduledStorageSettlement({root,service,createService,sourceCatalog:getCatalog(),now});
  const event=await settlement.beginCupEvent({seasonId:service.state.season.id,eventId:'cup-roundOf16-leg2',duration:60,releaseRate:32,enginePin});
  // Model an old, already locked injury-heavy input before the first worker attempt.
  const task=service.state.v4LocalCupEvents.events[event.key].tasks[0];
  task.envelope.input.matchIncidents.injury=1;
  for(const team of task.envelope.input.teams)team.bench=[];
  task.envelope.fingerprint=createHash('sha256').update(JSON.stringify({engineVersion,input:task.envelope.input})).digest('hex');
  service.save();
  const directory=path.join(root,'cup-queue-'+event.key);
  const queue=await createLocalDispatcher(directory,{settlement,candidate:{...enginePin,accepted:true,bundleDirectory:path.join(root,sourceDigest)}});
  await queue.setPolicy({mode:'shadow'},{expectedRevision:0});
  await queue.enqueue(task);
  const timedOut=service.state.v4LocalCupEvents.events[event.key].tasks[1];
  await queue.enqueue(timedOut);
  // The old writer failed after the final archive segment, before its result journal commit.
  const jobDirectory=path.join(directory,'jobs',task.fixture.id);
  const archiveManifest=path.join(jobDirectory,'archive','manifest.json');
  const oldError='战报尚未完整或比赛不可正常结算';
  await assert.rejects(runShadowJob({directory:jobDirectory,bundleDirectory:path.join(root,sourceDigest),sourceDigest,
    envelope:task.envelope,tacticalReview:true,onCommitted:async()=>{
      if(JSON.parse(await fs.readFile(archiveManifest,'utf8')).complete)throw new Error(oldError);
    }}),{message:oldError});
  const queueStore=await openDispatchStore(directory);
  await queueStore.change(doc=>{
    doc.jobs[0].status='failed';
    doc.jobs[0].attempts=1;
    doc.jobs[0].error=oldError;
    Object.assign(doc.jobs[1],{status:'failed',attempts:1,error:'调度已暂停或工作进程超时'});
  });
  service=createService(options);
  host=await open();
  await host.resume();
  time+=60_000;
  assert.equal((await host.resume()).settled,8);
  const saved=createService(options);
  const report=saved.state.matches.find(m=>m.report?.fixtureId===task.fixture.id).report;
  const tie=saved.state.cup.knockout.roundOf16[0];
  assert.equal(report.abandonmentReason,'insufficientPlayers');
  assert.deepEqual(tie.legs[1].score,report.score);
  assert.equal(tie.winnerId,report.teams[report.winnerIndex].id);
  assert.equal(saved.state.cup.stage,'quarterfinals');
  assert.equal(saved.state.matches.length,16);
  assert.equal(host.resume(),false);
  const [retried,retriedTimeout]=(await queueStore.read()).jobs;
  assert.equal(retried.status,'settled');
  assert.equal(retried.attempts,2);
  assert.equal(retriedTimeout.retriedWorkerTimeout,true);
  assert.equal(retriedTimeout.status,'settled');
  assert.equal(retriedTimeout.attempts,2);
});

test('one unreadable settled replay leaves the host and sibling replays available and retries after repair',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'v4-replay-repair-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let time=Date.parse('2026-11-20T12:00:00+08:00');
  const now=()=>time, createService=options=>new YellowDogsLeagueService(options);
  const options={statePath:path.join(dir,'league.json'),backupDir:null,now};
  const service=createService(options),key='a'.repeat(64),digest='b'.repeat(64),fingerprint='c'.repeat(64);
  const ids=[0,1].map(i=>'v4-'+key.slice(0,32)+'-'+i);
  const round={status:'complete',key,seasonId:service.state.season.id,tasks:ids.map(id=>({fixture:{id}}))};
  service.state.v4LocalLeagueRounds={format:'yffm-v4-local-league-rounds-1',revision:1,active:null,rounds:{[key]:round}};
  const receipts={};
  const job=id=>path.join(options.statePath+'.v4-schedule','league-queue-'+key,'jobs',id);
  for(const id of ids){
    const archive=path.join(job(id),'archive');
    await fs.mkdir(job(id),{recursive:true});
    const match=createMatch(demoInput({duration:10}));
    const writer=await createArchive(archive,{matchId:id,engineVersion:match.state.version,sourceDigest:digest,inputFingerprint:fingerprint});
    advanceMatch(match,100);
    await writer.appendMatch(match);
    receipts[id]={releaseAt:time,context:{binding:{roundKey:key}},sourceDigest:digest,inputFingerprint:fingerprint};
    service.state.matches.push({id,playedAt:time,score:[0,0],report:{fixtureId:id,inputFingerprint:fingerprint,metricDefinitions:{model:'recorded'},importantEvents:[]}});
  }
  service.state.v4LocalSettlements={format:'yffm-v4-canonical-local-settlement-1',revision:1,pins:{},receipts};
  service.save();
  const manifest=path.join(job(ids[0]),'archive','manifest.json');
  await fs.rename(manifest,manifest+'.held');
  const open=()=>openFormalSchedule({service,createService,now,duration:60,rooms:{account:id=>({id})},
    getCatalog:()=>({catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS,bondCatalog:S4_BOND_CATALOG})});
  let host=await open();
  assert.ok(host.replayUnavailable(ids[0]));
  assert.equal(host.replayUnavailable(ids[1]),false);
  await fs.access(path.join(job(ids[1]),'goal-clips.json.gz'));
  host=await open();
  assert.ok(host.replayUnavailable(ids[0]));
  const first=await host.start('league');
  assert.equal(first.computed,8);
  time+=60_000;
  assert.equal((await host.resume()).settled,8);
  await fs.rename(manifest+'.held',manifest);
  time+=60_000;
  await host.retryReplays();
  assert.equal(host.replayUnavailable(ids[0]),false);
  await fs.access(path.join(job(ids[0]),'goal-clips.json.gz'));
  assert.equal(service.state.matches.length,10);
});

for(const [kind,store] of [['league','league.json'],['cup','shards']]){
  test('formal timer starts, resumes and settles '+kind+' once on '+store,async t=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'v4-calendar-'));
    t.after(()=>fs.rm(dir,{recursive:true,force:true}));
    let clock=Date.parse('2026-11-18T12:00:00+08:00');
    const now=()=>clock,createService=options=>new YellowDogsLeagueService(options);
    const config={statePath:path.join(dir,store),backupDir:path.join(dir,'backups'),now};
    let service=createService(config);
    if(kind==='league')service.state.season.id='weather-league-24';
    if(kind==='cup')service.startCup();
    const due=clock+60000;
    service.state.season.nextRoundAt=due;
    if(kind==='cup')service.state.cup.nextRoundAt=due;
    const open=()=>openFormalSchedule({service,createService,now,duration:kind==='league'?5400:60,releaseRate:32,
      rooms:{account:id=>({id})},getCatalog:()=>({catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS,bondCatalog:S4_BOND_CATALOG})});
    let host=await open();
    const forecasts=new Map(service.state.teams.map(team=>[team.id,
      service.teamSchedule(team.id).find(f=>f.competition===kind).weather]));
    async function responseFor(id,route){
      const response={setHeader(){},writeHead(status){this.status=status;},end(body){this.data=JSON.parse(body);}};
      await host.handle({url:'/v4/matches/'+id+'/'+route,method:'GET',headers:{authorization:'Bearer test','x-player-id':'spectator'}},response);
      return response;
    }
    await service.tick(host);
    assert.equal(service.state.v4LocalLeagueRounds?.active,undefined);
    assert.equal(service.state.v4LocalCupEvents?.active,undefined);
    clock=due;
    const started=await service.tick(host);
    assert.equal(started.computed,8);
    assert.equal(started.complete,false);
    assert.equal(service.state.matches.length,0);
    const live=service.teamSchedule(service.state.teams[0].id).find(f=>f.status==='live');
    assert.equal(live.competition,kind);
    assert.equal(live.startsAt,due);
    assert.match(live.v4MatchId,/^v4-/);
    const listings=service.scheduledBroadcasts();
    assert.equal(listings.length,8);
    const ids=listings.map(row=>row.v4MatchId);
    const viewer={headers:{authorization:'Bearer test','x-player-id':'spectator'}};
    await assert.rejects(host.scoreboards({headers:{}},ids),{statusCode:403});
    const beforeKickoff=await host.scoreboards(viewer,ids);
    assert.equal(beforeKickoff.size,8);
    for(const score of beforeKickoff.values())assert.deepEqual(score,{score:[0,0],minute:0});
    clock+=1500;
    const scoreboard=await host.scoreboards(viewer,ids);
    const viewed=new Set();
    for(const team of service.state.teams){
      const fixture=service.teamSchedule(team.id).find(f=>f.status==='live'&&f.competition===kind);
      if(viewed.has(fixture.v4MatchId))continue;
      viewed.add(fixture.v4MatchId);
      const onAir=await responseFor(fixture.v4MatchId,'broadcast');
      assert.equal(onAir.status,200);
      assert.deepEqual(onAir.data.match.weather,forecasts.get(team.id));
      const listing=listings.find(entry=>entry.v4MatchId===fixture.v4MatchId);
      assert.deepEqual(listing.teams,onAir.data.match.teams.map(({id,name})=>({id,name})));
      assert.deepEqual(listing.weather,onAir.data.match.weather);
      assert.deepEqual(scoreboard.get(fixture.v4MatchId),{minute:onAir.data.match.minute,score:onAir.data.match.score});
      assert.deepEqual((await responseFor(fixture.v4MatchId,'scoreboard')).data,
        {minute:onAir.data.match.minute,score:onAir.data.match.score});
    }
    assert.equal(viewed.size,8);
    assert.throws(()=>service.simulateNextRound(),error=>error.statusCode===409);
    assert.equal(await service.tick(host),false);
    service=createService(config);
    host=await open();
    clock+=600000;
    const result=await service.tick(host);
    assert.equal(result.computed,0);
    assert.equal(result.settled,8);
    assert.deepEqual(service.scheduledBroadcasts(),[]);
    assert.equal(result.complete,true);
    assert.equal(result.receipt.localOnly,false);
    assert.equal(service.state.matches.length,8);
    assert.equal(new Set(service.state.matches.map(m=>m.id)).size,8);
    if(kind==='league'){
      assert.equal(service.state.season.currentRound,1);
      assert.ok(service.state.rounds[0].fixtures.every(f=>f.matchId));
    }else{
      assert.equal(service.state.cup.events[0].status,'complete');
      assert.equal(service.state.season.currentRound,0);
    }
    const reopened=createService(config);
    assert.equal(reopened.state.matches.length,8);
    for(const settled of reopened.state.matches){
      const expected=forecasts.get(settled.homeId);
      assert.deepEqual(settled.report.weather,expected);
      assert.deepEqual((await responseFor(settled.report.fixtureId,'broadcast')).data.match.weather,expected);
    }
    if(kind==='league'){
      const storm=reopened.state.matches.find(m=>m.report.weather.key==='superStorm');
      assert.ok(storm?.report.stoppedAtMinute>=61&&storm.report.stoppedAtMinute<=89);
      assert.deepEqual(storm.score,storm.report.regulationScore);
      assert.equal((await responseFor(storm.report.fixtureId,'broadcast')).data.match.minute,storm.report.stoppedAtMinute);
    }
    assert.equal(Object.keys(reopened.state.v4LocalSettlements.receipts).length,8);
    const match=reopened.state.matches.find(m=>m.report.importantEvents.some(e=>e.type==='goal'))??reopened.state.matches[0];
    const finalResponse=route=>responseFor(match.report.fixtureId,route);
    const broadcast=await finalResponse('broadcast');
    assert.equal(broadcast.status,200);
    assert.deepEqual(broadcast.data.match.score,match.score);
    assert.equal(broadcast.data.match.phase,'finished');
    assert.deepEqual((await finalResponse('scoreboard')).data,{score:match.score,minute:broadcast.data.match.minute});
    assert.equal(broadcast.data.match.v4Replay,undefined);
    assert.deepEqual(broadcast.data.match.keyPlays.map(c=>c.eventId),match.report.importantEvents.filter(e=>e.type==='goal'||e.shootoutGoal).map(e=>e.id));
    assert.equal((await finalResponse('segments/0')).status,410);
    for(const [side,teamId] of [match.homeId,match.awayId].entries()){
      const account={id:'coach-'+side};
      reopened.state.teams.find(t=>t.id===teamId).ownerId=account.id;
      const detail=await reopened.matchDetailWithReview(account,match.id);
      assert.ok(detail.tacticalReview,'settled match retains its tactical review');
      const plans=detail.tacticalReview.plans;
      assert.deepEqual(Object.keys(plans),['normal','leading','trailing']);
      assert.deepEqual(plans.normal.checks.map(c=>c.id),['pass','press','overlap','loss']);
      assert.ok(plans.normal.intervals.length);
      assert.ok(plans.normal.checks.every(c=>c.preview.samples>=0));
      for(const plan of Object.values(plans)){
        for(const check of plan.checks){
          assert.equal(plan.intervals.reduce((n,i)=>n+(i.checks[check.id]?.samples??0),0),check.samples);
          for(const span of plan.intervals){
            for(const {evidence} of Object.values(span.checks[check.id]?.occurrences??{})){
              assert.ok(evidence.time>=span.start&&evidence.time<=span.end);
              assert.equal(evidence.clock.period,span.from.period);
            }
          }
        }
      }
      const examples=Object.values(plans).flatMap(p=>p.checks.flatMap(c=>Object.values(c.occurrences).map(o=>o.evidence)));
      assert.ok(examples.length);
      assert.equal(detail.tacticalReview.replayAvailable,false);
      assert.equal(detail.v4Replay,undefined);
      assert.deepEqual(detail.keyPlays.map(c=>c.eventId),match.report.importantEvents.filter(e=>e.type==='goal'||e.shootoutGoal).map(e=>e.id));
      for(const clip of detail.keyPlays){
        assert.ok(clip.frames.length>=2);
        assert.ok(clip.frames.every(f=>f.time>=clip.replayTime-13&&f.time<=clip.replayTime+2));
        assert.ok(clip.frames.every(f=>f.players.every(p=>!('task' in p))));
      }
      assert.ok(detail.teams.every(t=>Number.isFinite(t.stats.xg)&&Number.isFinite(t.stats.possession)));
    }
    assert.equal((await reopened.matchDetailWithReview({id:'spectator'},match.id)).tacticalReview,undefined);
    await assert.rejects(reopened.matchTacticalReplay({id:'spectator'},match.id,'head'),{statusCode:403});
    const ref=reopened.settledReviewReference({id:'coach-0'},match);
    const job=path.join(config.statePath+'.v4-schedule',kind+'-queue-'+ref.roundKey,'jobs',ref.fixtureId);
    await assert.rejects(fs.access(path.join(job,'archive')),{code:'ENOENT'});
    expireSeasonReplays(reopened,'unrelated-season');
    await fs.access(path.join(job,'goal-clips.json.gz'));
    const nextDay=createService(config);
    clock+=86400000;
    nextDay.restartSeason();
    assert.notEqual(nextDay.state.season.id,reopened.state.season.id);
    await assert.rejects(fs.access(path.join(job,'goal-clips.json.gz')),{code:'ENOENT'});
    const restarted=createService(config);
    t.mock.method(restarted,'accountTeam',id=>reopened.accountTeam(id));
    const expired=await restarted.matchDetailWithReview({id:'coach-0'},match.id);
    assert.equal(expired.archived,true);
    assert.deepEqual(expired.keyPlays,[]);
    assert.deepEqual(expired.score,match.score);
    assert.deepEqual(expired.teams.map(t=>[t.stats.xg,t.stats.possession]),match.report.teams.map(t=>[t.stats.xg,t.stats.possession]));
    assert.equal(expired.tacticalReview.replayAvailable,false);
    await assert.rejects(restarted.matchTacticalReplay({id:'coach-0'},match.id,'head'),{statusCode:410});
    expireSeasonReplays(restarted,reopened.state.season.id);
    await fs.writeFile(path.join(job,'tactical-review.json'),'{}');
    const unreadable=await reopened.matchDetailWithReview({id:'coach-0'},match.id);
    assert.deepEqual(unreadable.score,[...match.score]);
    assert.equal(unreadable.tacticalReviewUnavailable,'unreadable');
    delete match.report.v4ReviewArchive;
    assert.equal((await reopened.matchDetailWithReview({id:'coach-0'},match.id)).tacticalReviewUnavailable,true);
  });
}

test('daily reset backup retains inline goal clips from the outgoing season',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'v4-reset-backup-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const backupDir=path.join(dir,'backups');
  const service=new YellowDogsLeagueService({statePath:path.join(dir,'league.json'),backupDir});
  const finished={score:[2,1],keyPlays:[{eventId:'v4-1',frames:[]}]};
  service.state.completedBroadcasts.push({code:'ended',match:{...finished,report:{...finished}}});
  service.state.season.status="completed";
  service.state.cup.status="completed";
  service.save({forceFull:true,skipDailyBackup:true});
  service.resetDailyCompetitions({manual:true});
  const backup=(await fs.readdir(backupDir)).find(name=>name.startsWith('before-daily-reset-'));
  const snapshot=JSON.parse(await fs.readFile(path.join(backupDir,backup),'utf8'));
  const match=snapshot.completedBroadcasts.find(row=>row.code==='ended').match;
  assert.deepEqual(match.score,[2,1]);
  assert.deepEqual(match.keyPlays,finished.keyPlays);
  assert.deepEqual(match.report.keyPlays,finished.keyPlays);
});

test('season replay cleanup accepts a differently cased Windows save path',{skip:process.platform!=='win32'},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'v4-reset-case-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const statePath=path.join(dir,'league.json'),alias=path.join(dir,'LEAGUE.JSON');
  await fs.writeFile(statePath,'{}');
  try{await fs.access(alias);}catch(error){
    if(error.code!=='ENOENT')throw error;
    return t.skip('temporary volume is case-sensitive');
  }
  const key='a'.repeat(64),id='v4-'+'b'.repeat(32)+'-1';
  const round={key,seasonId:'previous',status:'complete',tasks:[{fixture:{id}}]};
  const state={season:{id:'current'},v4LocalLeagueRounds:{rounds:{[key]:round}}};
  const job=path.join(statePath+'.v4-schedule','league-queue-'+key,'jobs',id);
  await fs.mkdir(job,{recursive:true});
  await fs.writeFile(path.join(job,'goal-clips.json.gz'),'clip');
  await fs.writeFile(path.join(job,'tactical-review.json'),'{}');
  expireSeasonReplays({statePath:alias,state},round.seasonId);
  await assert.rejects(fs.access(path.join(job,'goal-clips.json.gz')),{code:'ENOENT'});
  assert.equal(await fs.readFile(path.join(job,'tactical-review.json'),'utf8'),'{}');
});

test('manual advance rejects unsupported input before lock without switching engines',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'v4-calendar-coverage-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const createService=options=>new YellowDogsLeagueService(options);
  const service=createService({statePath:path.join(dir,'league.json')});
  const team=service.state.teams[0];
  team.ownerId='test-user';
  for(const playerId of team.rosterIds){
    service.state.s4Assets.cards[playerId]={id:playerId,ownerId:team.ownerId,playerId,traitIds:['test-trait']};
  }
  service.scheduledHost=await openFormalSchedule({service,createService,rooms:{account:id=>({id})},
    getCatalog:()=>({catalog:REAL_PLAYERS,traitCatalog:[{id:'test-trait',rules:[{hook:'unsupported-test-hook'}]}],bondCatalog:S4_BOND_CATALOG})});
  let calls=0;
  service.startScheduledRound=()=>{calls++;return true;};
  await assert.rejects(service.simulateNextRound(),{code:'V4_UNSUPPORTED_COVERAGE'});
  assert.equal(calls,0);
  assert.equal(service.state.rounds[0].status,'pending');
  assert.equal(service.state.v4LocalLeagueRounds,undefined);
});
