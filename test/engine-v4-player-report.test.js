import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlayerReportLedger,legacyScaleRating} from '../versus/v4-host/player-report.js';
import {createMatch,advanceMatch,awardRestart,injurePlayer,penalizeFoul} from '../versus/v4/engine.js';
import {clockSnapshot} from '../versus/v4/world.js';
import {demoInput} from '../versus/v4/fixtures.js';

function run(input,chunk=50,setup=()=>{}){
  const m=createMatch(input,{recording:false});setup(m);let ledger=createPlayerReportLedger(m.state.input,m.state.version),restored=false;
  while(m.state.phase!=='finished'){
    ledger.consume(m.events);m.events=[];advanceMatch(m,chunk);
    if(!restored&&m.state.time>20){ledger=createPlayerReportLedger(m.state.input,m.state.version,JSON.parse(JSON.stringify(ledger.checkpoint())));restored=true;}
  }
  ledger.consume(m.events);return {report:ledger.finish(m.state),state:m.state};
}

test('unplayed cup ties use the aggregate, then available players, then a reproducible draw',()=>{
  function decide(counts,available,aggregate,seed){
    const input=demoInput({seed,duration:60,format:'full'});
    input.competitionMode='cup';
    input.competition={resolution:'extraTimeAndPenalties',aggregate};
    input.teams.forEach((t,i)=>{
      t.shortHanded=true;t.players=t.players.slice(0,counts[i]);t.availableCount=available[i];
      t.bench=Array.from({length:available[i]-counts[i]},(_,n)=>({...t.players[0],role:'GK',id:'bench-'+n}));
    });
    const match=createMatch(input),s=match.state;
    assert.equal(s.phase,'finished');assert.equal(s.time,0);
    assert.equal(match.events.some(e=>e.type==='kickoff'),false);
    const ledger=createPlayerReportLedger(s.input,s.version);ledger.consume(match.events);
    const report=ledger.finish(s);
    assert.deepEqual(report.teams.map(t=>t.players.length),[0,0]);
    return [report.winnerIndex,report.decision];
  }
  assert.deepEqual(decide([5,6],[5,6],[2,1],'tie'),[0,'aggregate']);
  assert.deepEqual(decide([5,5],[5,6],[2,2],'tie'),[1,'availability']);
  const first=decide([0,0],[0,0],[1,1],'tie');
  assert.ok([0,1].includes(first[0]));assert.equal(first[1],'drawLots');
  assert.deepEqual(decide([0,0],[0,0],[1,1],'tie'),first);
});

test('forfeits keep real scorers, the existing three-goal margin and the two-leg aggregate',()=>{
  for(const [played,base,official,winner] of [
    [[0,0],[0,0],[0,3],1],
    [[3,1],[3,0],[0,3],1], // The aggregate is tied; the side still fielding seven advances.
    [[0,0],[4,0],[0,3],0],
    [[1,4],[0,0],[1,4],1],
    [[2,7],[0,0],[2,7],1],
  ]){
    const input=demoInput({duration:60,format:'full'});
    input.competition={resolution:'extraTimeAndPenalties',aggregate:base};
    const match=createMatch(input),s=match.state;
    for(const [side,goals] of played.entries()){
      const scorer=s.players.find(p=>p.side===side);
      for(let i=0;i<goals;i++){
        s.score[side]++;
        match.events.push({id:s.nextEventId++,type:'goal',clock:clockSnapshot(s),time:s.time,actor:scorer.key,
          side,scoringSide:side,score:[...s.score],text:'进球'});
      }
    }
    const victim=s.players.find(p=>p.side===1);
    for(const p of s.players.filter(p=>p.side===0 && p.active).slice(0,5)){
      penalizeFoul(match,p,victim,{penalty:false,dogso:false},{severity:'excessive',card:'red'});
    }
    const ledger=createPlayerReportLedger(s.input,s.version);
    ledger.consume(match.events);
    const report=ledger.finish(s);
    assert.deepEqual(report.playedScore,played);
    assert.deepEqual(report.teams.map(t=>t.players.reduce((n,p)=>n+p.stats.goals,0)),played);
    assert.equal(report.teams[0].stats.redCards,5);
    assert.deepEqual(report.score,official);
    assert.deepEqual(report.aggregateScore,official.map((n,i)=>n+base[i]));
    assert.equal(report.winnerIndex,winner);
    assert.equal(report.penalties,null);
  }
});

test('bounded player ledger is identical across chunk boundaries and checkpoint restoration',()=>{
  const input=demoInput({duration:600,format:'full',seed:'player-ledger-boundaries'});
  const a=run(input,1),b=run(input,50);assert.deepEqual(a.report,b.report);assert.deepEqual(a.state,b.state);
  assert.equal(a.report.settlementAllowed,false);assert.equal(a.report.teams[0].players.length,11);
  for(const [side,team] of a.report.teams.entries())assert.equal(team.stats.passes,a.state.stats[side].passes);
  assert.equal(a.report.teams.reduce((n,t)=>n+t.stats.possession,0),100);
  assert.ok(a.report.teams.every(t=>Number.isFinite(t.stats.xg)&&t.stats.possessionSeconds>0));
});

test('departed starters and passive replacements appear once; unused substitutes do not gain appearances',()=>{
  const input=demoInput({duration:120,format:'full',seed:'player-ledger-exit'});
  Object.assign(input.teams[0].players[2],{grade:'A',upgradeLevel:3});
  input.teams[0].bench=[{...structuredClone(input.teams[0].players[2]),id:'replacement',grade:'B'},{...structuredClone(input.teams[0].players[0]),id:'unused-keeper'}];
  const {report}=run(input,20,m=>{const p=m.state.players.find(p=>p.key==='0:p3');awardRestart(m,'goalKick',0,{x:5,y:34},'test');injurePlayer(m,p);});
  const players=report.teams[0].players;assert.equal(players.length,12);assert.ok(!players.some(p=>p.id==='unused-keeper'));
  assert.equal(players.find(p=>p.id==='p3').substitutedOut,true);assert.equal(players.find(p=>p.id==='replacement').enteredAsSubstitute,true);
  assert.equal(players.find(p=>p.id==='replacement').substitutedForId,'p3');
  assert.equal(players.find(p=>p.id==='replacement').grade,'B');
  assert.equal(players.find(p=>p.id==='p3').grade,'A');
  assert.equal(players.find(p=>p.id==='p3').upgradeLevel,3);
});

test('direct assists and own goals are attributed separately and penalty shootouts never inflate regular statistics',()=>{
  const m=createMatch(demoInput({duration:60,format:'full'}),{recording:false}),ledger=createPlayerReportLedger(m.state.input,m.state.version);
  const credits=[];
  const e=(id,type,actor,extra={})=>({id,type,actor,side:Number(actor?.split(':')[0]??0),time:id,clock:{period:1,baseSeconds:0,elapsed:id},...extra});
  ledger.consume([
    e(1,'pass','0:p7',{target:{x:80,y:34}}),e(2,'receive','0:p10',{decisionId:1}),e(3,'shot','0:p10',{target:{x:105,y:34}}),e(4,'goal','0:p10',{decisionId:3,scoringSide:0,ownGoal:false}),
    e(5,'goal','1:p3',{scoringSide:0,ownGoal:true}),e(6,'shootoutStart',null),e(7,'save','1:p1',{decisionId:3}),e(8,'shootoutGoal','0:p10')
  ],(goal,assistId)=>credits.push([goal.actor,assistId]));
  assert.deepEqual(credits,[['0:p10','p7'],['1:p3',null]]);
  const s=ledger.checkpoint().players;assert.equal(s['0:p7'].assists,1);assert.equal(s['0:p10'].goals,1);assert.equal(s['0:p10'].shotsOnTarget,1);assert.equal(s['1:p3'].ownGoals,1);assert.equal(s['1:p1'].saves,0);
  assert.equal(legacyScaleRating({...s['0:p10'],goals:1,assists:1,saves:0}),7.8);
});

test('period scores use football periods, including added time, and exclude the shootout',()=>{
  const m=createMatch(demoInput({duration:600,format:'full'})),ledger=createPlayerReportLedger(m.state.input,m.state.version);
  const goal=(id,period,elapsed,scoringSide)=>({id,type:'goal',actor:`${scoringSide}:p10`,side:scoringSide,scoringSide,time:id,clock:{period,baseSeconds:(period-1)*2700,elapsed}});
  ledger.consume([goal(1,1,2800,0),goal(2,2,2900,1),goal(3,3,950,0),goal(4,4,960,1),{id:5,type:'shootoutStart'},goal(6,4,1000,0)]);
  assert.deepEqual(ledger.checkpoint().periodGoals,[[1,0],[0,1],[1,0],[0,1]]);
});

test('a deflection or rebound clears the original shot assist as well as the next-pass candidate',()=>{
  for(const type of ['block','deflection','parry','save','miscontrol','secondBall']){
    const m=createMatch(demoInput({duration:60,format:'full'})),ledger=createPlayerReportLedger(m.state.input,m.state.version);
    const e=(id,type,actor,extra={})=>({id,type,actor,side:Number(actor.split(':')[0]),time:id,clock:{period:1,baseSeconds:0,elapsed:id},...extra});
    ledger.consume([e(1,'pass','0:p7',{target:{x:80,y:34}}),e(2,'receive','0:p10',{decisionId:1}),e(3,'shot','0:p10',{target:{x:105,y:34}}),e(4,type,'1:p1',{decisionId:3}),e(5,'goal','0:p10',{decisionId:3,scoringSide:0})]);
    assert.equal(ledger.checkpoint().players['0:p7'].assists,0,type);
  }
});

test('incomplete, duplicate, corrupt and abandoned report inputs cannot be used for settlement',()=>{
  const m=createMatch(demoInput({duration:60,format:'full'}),{recording:false}),ledger=createPlayerReportLedger(m.state.input,m.state.version);
  ledger.consume(m.events);assert.throws(()=>ledger.consume(m.events),/重复或缺失/);assert.throws(()=>ledger.finish(m.state),/不可正常结算/);
  const bad=ledger.checkpoint();bad.players['0:p1'].assists=-1;assert.throws(()=>createPlayerReportLedger(m.state.input,m.state.version,bad),/内容无效/);
  const completed=run(demoInput({duration:60,format:'full'}));const other=createPlayerReportLedger(m.state.input,m.state.version);
  assert.throws(()=>other.finish({...completed.state,abandoned:true}),/不可正常结算/);
});

test('counterpress attribution preserves the frozen engine tackle clock at the three-second floating-point boundary',()=>{
  const m=createMatch(demoInput({duration:60,format:'full'}));
  for(const cause of ['tackle','interception']){
    const ledger=createPlayerReportLedger(m.state.input,m.state.version);
    ledger.consume([
      {id:1,type:'transition',side:1,actor:'1:p7',time:692.4,tick:3461,transition:{from:0,to:1,at:692.4,lossMode:'counterPress',cause:'interception'}},
      {id:2,type:'transition',side:0,actor:'0:p7',time:695.4,tick:3476,transition:{from:1,to:0,at:695.4,lossMode:'regroup',cause}},
    ]);
    assert.equal(ledger.checkpoint().players['0:p7'].pressuresWon,cause==='tackle'?0:1,cause);
  }
});

test('a second-ball header with the original pass decision is neither a completed pass nor an interception',()=>{
  const m=createMatch(demoInput({duration:60,format:'full'}));
  for(const side of [0,1])for(const direct of [false,true]){
    const ledger=createPlayerReportLedger(m.state.input,m.state.version);
    ledger.consume([
      {id:1,type:'pass',actor:'0:p7',side:0,time:1,target:{x:90,y:34}},
      {id:2,type:'shot',actor:`${side}:p10`,side,time:2,bodyPart:'head',decisionId:1,from:direct?'0:p7':null,target:{x:105,y:34}},
    ]);
    const stats=ledger.checkpoint().players;
    assert.equal(stats['0:p7'].completed,direct&&side===0?1:0);
    assert.equal(stats[`${side}:p10`].interceptions,direct&&side===1?1:0);
    assert.equal(stats[`${side}:p10`].headers,1);assert.equal(stats[`${side}:p10`].shots,1);
  }
});
