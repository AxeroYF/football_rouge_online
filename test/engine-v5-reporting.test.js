import test from 'node:test';
import assert from 'node:assert/strict';
import {createReserveMetrics,publicEvent,publicFrame} from '../versus/v5/reporting/match-metrics.js';
import {estimateShotXg,MODEL_REVISION} from '../versus/v5/reporting/shot-xg.js';
import {labeledShots} from '../versus/v5/lab/shot-samples.js';
import {shotDecisions} from '../versus/v5/lab/roster-factors.js';
import {shotQuality} from '../versus/v5/lab/finishing-quality.js';
import {splitFixtures} from '../versus/v5/lab/service-study.js';
import {createScenario} from '../versus/v5/lab/scenarios.js';
import {advanceMatch} from '../versus/v5/core/engine.js';

const shot={id:1,type:'shot',side:0,actor:'0:p10',time:3,position:{x:94,y:31},target:{x:105,y:35,z:.4},
  clock:{attackDirections:[1,-1]},shotContext:{modelRevision:32,keeperInReach:false,defenderInReach:false},
  opportunity:{keeperCoverage:.3,pressureDistance:3,blockers:[],factors:{quickFinish:.4}},execution:{skill:87}};

test('service study splits complete opponent pairs independently of fixture ordering',()=>{
  const fixtures=['ab','ac','ad','bc','bd','cd'].flatMap(([a,b])=>[{homeId:a,awayId:b},{homeId:b,awayId:a}]);
  const pair=f=>[f.homeId,f.awayId].sort().join('/');
  const dev=splitFixtures(fixtures,'development'),held=splitFixtures(fixtures,'holdout');
  assert.equal(dev.length,6);assert.equal(held.length,6);
  assert.ok(dev.every(f=>!held.some(h=>pair(h)===pair(f))));
  assert.deepEqual(dev.map(pair).sort(),splitFixtures(fixtures.toReversed(),'development').map(pair).sort());
  for(const f of [...dev,...held]) assert.equal(fixtures[f.index].homeId,f.homeId);
});

test('shot audit separates ordinary choices, first-time shots, headers, restarts and shootouts',()=>{
  const placed={...shot,decision:{considered:{shot:true}}};
  const mirrored={...placed,side:1,position:{x:11,y:37}};
  const events=[placed,{...mirrored,type:'pass'},{...placed,type:'carry'},
    {...mirrored,type:'pass',restartType:'corner'}, {...mirrored,firstTime:true},
    {...mirrored,bodyPart:'head'}, {...placed,restartType:'penalty'},shot,
    {type:'shootoutStart'},placed];
  assert.deepEqual(shotDecisions(events),{decisions:3,finalThirdDecisions:3,shotConsidered:3,
    declinedPass:1,declinedCarry:1,settledShots:1,firstTimeShots:1,headers:1,restartShots:1,otherShots:1});
});

test('V5 xG uses pre-shot features, is symmetric after changing ends and survives public projection',()=>{
  const estimate=estimateShotXg(shot);
  assert.ok(estimate>0&&estimate<1);
  assert.equal(estimateShotXg({...shot,position:{x:11,y:37},clock:{attackDirections:[-1,1]}}),estimate);
  assert.equal(estimateShotXg({...shot,execution:{...shot.execution,deviation:40},target:{x:105,y:0,z:50},goal:true}),estimate);
  const published=publicEvent(shot);
  assert.equal(published.shotContext.modelRevision,MODEL_REVISION);
  assert.equal(estimateShotXg(published),estimate);
  assert.equal(estimateShotXg({...shot,type:'shootoutShot'}),null);
});

test('match-separated shot samples attach actual scoring events and exclude own goals and shootouts',()=>{
  const input=[shot,{...shot,id:2},{id:3,type:'goal',ownGoal:true,decisionId:2,scoringSide:0},
    {...shot,type:'shootoutShot',id:4},{id:5,type:'goal',scoringSide:0,sourceShotId:1}];
  assert.deepEqual(labeledShots(input).map(({id,goal})=>[id,goal]),[[1,1],[2,0]]);
});

test('club finishing audit assigns goals and on-target shots to the original kick exactly once',()=>{
  const kick=id=>({...shot,id,opportunity:{...shot.opportunity,distance:11}});
  const events=[kick(1),{id:2,type:'parry',side:1,decisionId:1},{id:3,type:'goal',scoringSide:0,sourceShotId:1},
    {...kick(4),target:{x:105,y:45,z:1}},{id:5,type:'save',side:1,decisionId:4},
    kick(6),{id:7,type:'goal',ownGoal:true,scoringSide:0,decisionId:6},kick(8),{id:9,type:'goal',scoringSide:0,decisionId:8}];
  const value=shotQuality(events,[1,4,6]);
  assert.deepEqual([value.attempts,value.onTarget,value.goals,value.wide],[3,1,1,1]);
});

test('raw, public and resumed V5 ledgers agree on xG, scoring and repeated batches',()=>{
  const events=[shot,{id:2,side:0,type:'goal',time:3.4,scoringSide:0,decisionId:1},
    {...shot,id:3,restartType:'penalty',time:60},{id:4,side:1,type:'save',time:60.4,decisionId:3},
    {id:5,type:'shootoutStart',time:100},{...shot,id:6,type:'shootoutShot',time:101}];
  const raw=createReserveMetrics(),pub=createReserveMetrics(),initial=createReserveMetrics();
  raw.consume(events);pub.consume(events.map(event=>publicEvent(event)));
  initial.consume(events.slice(0,2));
  const restored=createReserveMetrics(JSON.parse(JSON.stringify(initial.checkpoint())));
  restored.consume(events);restored.consume(events);
  for (const ledger of [pub,restored]) assert.deepEqual(ledger.view().stats,raw.view().stats);
  assert.equal(raw.view().stats[0].shots,2);
  assert.equal(raw.view().stats[0].shotsOnTarget,2);
  assert.deepEqual(raw.view().events.filter(e=>e.type==='shot').map(e=>e.xg),[shot,events[2]].map(e=>estimateShotXg(e)));
  assert.equal(raw.view().metricDefinitions.model,'v5-playtest-xg-'+MODEL_REVISION);
});

test('owners see their own V5 coordination while neutral replay contains only public positions',()=>{
  const m=createScenario('match',{duration:180,seed:'v5-visible'});
  advanceMatch(m,600);
  const play=m.events.find(e=>e.type==='playStart');
  assert.ok(play);assert.equal(publicEvent(play),null);assert.equal(publicEvent(play,1-play.side),null);
  assert.deepEqual(publicEvent(play,play.side).actors,play.actors);
  const frame=m.frames.find(f=>f.activePlays?.length);
  assert.ok(frame);assert.equal(publicFrame(frame).activePlays,undefined);
  const owner=publicFrame(frame,0);
  assert.equal(owner.tacticalPhase,frame.tacticalPhase[0]);
  assert.ok(owner.activePlays.every(p=>p.side===0));
  assert.ok(owner.players.filter(p=>p.side===1).every(p=>!Object.hasOwn(p,'task')));
});
