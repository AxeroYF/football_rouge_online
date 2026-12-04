import test from 'node:test';
import assert from 'node:assert/strict';
import {demoInput} from '../versus/v4/fixtures.js';
import {distance,localPoint,worldPoint,playerByKey} from '../versus/v4/world.js';
import {advanceMatch,awardRestart,createMatch,exportCheckpoint,restoreCheckpoint} from '../versus/v5/core/engine.js';
import {beginRestart} from '../versus/v5/core/restarts.js';
import {groundFlightSpeed} from '../versus/v5/core/pass-flight.js';
import {ballStep} from '../versus/v5/core/physics.js';
import {direction} from '../versus/v4/world.js';

test('measured ground travel increases with distance, including separate keeper releases and returns',()=>{
  for(const [from,to] of [[false,false],[true,false],[false,true]]) {
    let previous=0;
    for(const gap of [1.51,5,8,14,24,32,55,76]) {
      const speed=groundFlightSpeed(75,gap,from,to),seconds=gap/speed;
      assert.ok(seconds>previous && speed>2 && speed<30);
      previous=seconds;
    }
  }
  const speed=(d,from=false,to=false)=>groundFlightSpeed(75,d,from,to);
  assert.ok(speed(8)>8 && speed(8)<10);
  assert.ok(speed(14,false,true)<speed(14) && speed(14,true)>speed(14));
});

function corner(routine,commitment,side,period,y,shortHanded=false) {
  const input=demoInput({duration:120});input.format='full';
  input.teams[side].instructions={setPieceRoutine:routine,setPieceCommitment:commitment};
  const match=createMatch(input,{recording:false}),s=match.state;
  while(s.clock.period<period) advanceMatch(match,3);
  if (shortHanded) for (const p of s.players.filter(p=>p.side===side && p.active && p.role!=='GK').slice(-4)) {
    p.active=false;p.status='sentOff';
  }
  const spot=worldPoint({x:104.9,y},side,s),score=[...s.score];
  awardRestart(match,'corner',side,spot,'角球回归');
  const before=restoreCheckpoint(exportCheckpoint(match));
  beginRestart(match);beginRestart(before);
  assert.deepEqual(match,before);
  return {match,s,kick:match.events.at(-1),restart:match.events.findLast(e=>e.type==='restart'),spot,score};
}

for (const side of [0,1]) for (const period of [1,2]) {
  test('corner target, cover and lawful marking at both flags, side '+side+' period '+period,()=>{
    for (const y of [.1,67.9]) {
      for(const routine of ['near','far','short','balanced']) {
        const {s,match,kick,restart,spot,score}=corner(routine,'balanced',side,period,y);
        assert.equal(restart.routine,routine);assert.equal(kick.type,'pass');
        assert.equal(restart.boxRunners.length,6);
        assert.ok(s.players.filter(p=>p.active && p.side!==side).every(p=>distance(p,spot)>=9.15));
        const spare=s.players.filter(p=>p.active && p.side===side && p.role!=='GK' && p.key!==restart.actor &&
          p.key!==restart.shortOption && !restart.boxRunners.includes(p.key));
        assert.equal(spare.length,2);assert.ok(spare.every(p=>localPoint(p,side,s).x<70));
        if (routine==='short') {
          assert.equal(kick.to,restart.shortOption);assert.equal(kick.trajectory,'ground');
          assert.ok(distance(playerByKey(s,kick.to),spot)<10);
        } else if (routine!=='balanced') {
          assert.equal(kick.to,restart.boxRunners[0]);assert.equal(kick.trajectory,'loft');
          const target=localPoint(playerByKey(s,kick.to),side,s);
          assert.equal((target.y-34)*(y-34)>0,routine==='near');
        }
        assert.equal(s.ball.mode,'flight');assert.deepEqual(s.score,score);
        const restored=restoreCheckpoint(exportCheckpoint(match));
        advanceMatch(match,22);advanceMatch(restored,22);assert.deepEqual(restored,match);
      }
    }
  });
}

test('corner commitment uses available runners and preserves cover after dismissals',()=>{
  const count=(c,short=false)=>corner('far',c,0,1,.1,short).restart.boxRunners.length;
  assert.equal(count('protect'),3);assert.equal(count('attack'),7);
  assert.equal(count('attack',true),3);
});

function atCutback(side,blocked,intended=true) {
  const m=createMatch(demoInput({duration:120,seed:'first-time-physical'}),{recording:true}),s=m.state;
  const put=(p,x,y)=>Object.assign(p,worldPoint({x,y},side,s),{vx:0,vy:0,nextTouch:0});
  for(const p of s.players) put(p,40,4+p.number);
  const shooter=playerByKey(s,side+':p10'),supplier=playerByKey(s,side+':p9');
  put(shooter,95,34);put(supplier,95,25);put(playerByKey(s,(1-side)+':p1'),102,45);
  Object.assign(shooter.attributes,{firstTouch:99,finishing:95,composure:95});
  const dir=direction(side,s);shooter.facing=dir===1?0:Math.PI;
  if(blocked) {
    put(playerByKey(s,(1-side)+':p2'),97,33);
    put(playerByKey(s,(1-side)+':p3'),97,34);
    put(playerByKey(s,(1-side)+':p4'),97,35);
  }
  const start=worldPoint({x:95,y:32.8},side,s),target=worldPoint({x:95,y:34},side,s);
  const id=m.events.at(-1).id;
  s.rules={offside:null,restartTouch:null};s.lastOwner=side;
  s.ball={...start,z:0,vx:0,vy:6*dir,mode:'flight',holder:null,
    flight:{kind:'pass',side,from:supplier.key,to:intended?shooter.key:null,start,target,receivePoint:target,
      trajectory:'ground',startedAt:s.time,endsAt:s.time+.2,decisionId:id}};
  const replay=restoreCheckpoint(exportCheckpoint(m));
  for(const match of [m,replay]) {
    const previous=new Map(match.state.players.map(p=>[p.key,{x:p.x,y:p.y}]));
    ballStep(match,previous);
  }
  assert.deepEqual(m,replay);
  return {m,shot:m.events.find(e=>e.firstTime && e.type==='shot'),id};
}

for(const side of [0,1]) test('first-time finish uses actual contact, time, direction and an open lane, side '+side,()=>{
  const {m,shot,id}=atCutback(side,false);
  assert.ok(shot && shot.time>0 && shot.time<.2);
  assert.equal(shot.supplyId,id);assert.equal(shot.bodyPart,'foot');
  assert.equal(shot.position.x,shot.contact.point.x);assert.equal(shot.position.y,shot.contact.point.y);
  const receipt=m.events.find(e=>e.type==='receive' && e.decisionId===id);
  assert.equal(receipt.time,shot.time);assert.equal(receipt.actor,shot.actor);
  assert.equal(m.state.ball.flight.decisionId,shot.id);assert.equal(m.state.ball.flight.startedAt,shot.time);
  assert.ok(distance(m.state.ball,m.state.ball.flight.start)>.2);
  assert.equal(atCutback(side,true).shot,undefined);
  const improvised=atCutback(side,false,false);
  assert.ok(shot.placement>0 && improvised.shot.placement===0);
  assert.ok(shot.execution.errorRange<improvised.shot.execution.errorRange);
  const speed=ball=>Math.hypot(ball.vx,ball.vy);
  assert.ok(speed(m.state.ball)<speed(improvised.m.state.ball));
});
