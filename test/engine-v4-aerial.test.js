import test from 'node:test';
import assert from 'node:assert/strict';
import {createMatch,advanceMatch,exportCheckpoint,restoreCheckpoint} from '../versus/v4/engine.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {verticalAt,launchVertical,sweptAerialContact,goalFrameContact,frameRebound,aerialReach} from '../versus/v4/aerial.js';
import {playerByKey,coordinates} from '../versus/v4/world.js';
import {actionCandidates} from '../versus/v4/tasks.js';
import {sampleReplay} from '../versus/v4/replay.js';
import {publicEvent} from '../versus/v4-stream/codec.js';
import {createMatchMetrics} from '../versus/v4-host/match-metrics.js';

test('public and full ledgers only count a save on the matching on-frame flight',()=>{
  const metrics=()=>createMatchMetrics(null,'4.0.0-prototype.15');
  const raw=metrics(),pub=metrics();
  const kick=(id,z)=>({id,type:'shot',side:0,actor:'0:p10',time:id,position:{x:91,y:34},target:{x:105,y:34,z},clock:{period:1}});
  const save=(id,decisionId)=>({id,type:'save',side:1,actor:'1:p1',time:id,decisionId,clock:{period:1}});
  for(const e of [kick(1,3),save(2,1),kick(3,1),save(4,1),save(5,3),save(6,3)]){
    raw.consume([e]);pub.consume([publicEvent(e)]);
  }
  for(const ledger of [raw,pub]){
    assert.equal(ledger.view().stats[0].shots,2);assert.equal(ledger.view().stats[0].shotsOnTarget,1);
  }
});

function clearMatch(seed){
  const m=createMatch(demoInput({duration:20,seed})),s=m.state;s.rules={offside:null,restartTouch:null};s.coordination=[{},{}];s.pendingPenalty=null;
  for(const p of s.players)Object.assign(p,{x:20,y:5+p.number,vx:0,vy:0,nextDecision:100,nextTouch:100});
  m.events=[];m.frames=[];s.nextEventId=1;return m;
}
function fly(s,{x=100,y=34,z=0,vx=30,vy=0,vz=0,airborne=false,target={x:110,y}}={}){
  s.ball={mode:'flight',holder:null,x,y,z,vx,vy,vz,airborne,flight:{kind:'shot',side:0,from:'0:p10',to:null,start:{x,y},target,startedAt:0,endsAt:1,decisionId:99}};s.lastOwner=0;
}

test('a direct deflection retains the shooter only if the original shot would score',()=>{
  for(const targetY of [36,38]){
    const m=clearMatch('tipped-21'),s=m.state,defender=playerByKey(s,'1:p3');
    Object.assign(defender,{x:104.2,y:36.9,nextTouch:0,facing:-Math.PI/2});
    const travel=1.2/22;
    fly(s,{x:103.8,y:36.9,vx:22,vy:(targetY-36.9)/travel,target:{x:105,y:targetY}});
    s.ball.flight.endsAt=travel;
    advanceMatch(m,10);
    const goal=m.events.find(e=>e.type==='goal');
    assert.ok(m.events.some(e=>e.type==='deflection')&&goal);
    assert.equal(goal.ownGoal,targetY===38);
    assert.equal(goal.actor,targetY===38?defender.key:'0:p10');
  }
});

test('a high ball crosses a planar defender without ground interception; descending contact uses the full interval',()=>{
  const start={x:0,y:0},end={x:10,y:0},p={x:5,y:0};
  assert.equal(sweptAerialContact(start,end,p,p,.72,{z:4},.2,2.4),null);
  const stay={x:0,y:0},ball={z:3,vz:-3,airborne:true};
  const at=sweptAerialContact(stay,stay,stay,stay,.72,ball,.2,2.4);
  assert.ok(at>0&&at<1);assert.ok(Math.abs(verticalAt(ball,at*.2).z-2.4)<1e-6);
});

test('height and jumping change physical reach without choosing the duel winner',()=>{
  const p={heightCm:180,attributes:{jumping:40,goalkeeping:80}};
  assert.ok(aerialReach({...p,heightCm:195})>aerialReach(p));
  assert.ok(aerialReach({...p,attributes:{...p.attributes,jumping:90}})>aerialReach(p));
  assert.ok(aerialReach(p,true)>aerialReach(p));
});

for(const side of [0,1])test('direct outlet compares striker and reachable marker before kicking, side '+side,()=>{
  const s=clearMatch().state,at=(p,x,y)=>Object.assign(p,coordinates(s).worldPoint({x,y},side),{vx:0,vy:0});
  const team=s.players.filter(p=>p.side===side),opponents=s.players.filter(p=>p.side!==side);
  const passer=team.find(p=>p.role==='CB'),striker=team.find(p=>p.role==='ST');
  const marker=opponents.find(p=>p.role==='CB'),keeper=opponents.find(p=>p.role==='GK');
  for(const p of team)at(p,13,10);
  for(const p of opponents)at(p,14,65);
  at(passer,20,34);at(striker,73,34);at(marker,74,34);at(keeper,101,34);
  s.input=structuredClone(s.input);
  const primary={possessionStyle:'longBall',style:'balanced'};
  s.input.teams[side].sourcePlans={normal:primary};
  const choices=(settings)=>actionCandidates(s,passer,settings);
  const outlet=()=>choices().find(c=>c.intent==='targetBall'&&c.to===striker.key);
  striker.heightCm=marker.heightCm=180;
  for(const p of [striker,marker])Object.assign(p.attributes,{heading:75,jumping:75});
  const even=outlet();assert.equal(even.matchup.band,'even');
  striker.heightCm=196;assert.ok(outlet().utility>even.utility);
  striker.heightCm=180;striker.attributes.heading=94;assert.ok(outlet().utility>even.utility);
  striker.attributes.heading=75;striker.attributes.jumping=96;assert.ok(outlet().utility>even.utility);
  striker.attributes.jumping=75;marker.heightCm=195;marker.attributes.heading=94;
  const poor=outlet();assert.equal(poor.matchup.rival,marker.key);assert.equal(poor.matchup.band,'unfavorable');assert.ok(poor.utility<even.utility);
  at(marker,77,60);assert.equal(outlet().matchup.band,'free');
  assert.ok(!choices({allowTargetBall:false}).some(c=>c.intent==='targetBall'));
  primary.possessionStyle='vertical';primary.style='longBall';assert.equal(outlet(),undefined);
  s.input.teams[side].tactics.buildUpOutlet='target';assert.ok(outlet());
  at(marker,65,50);assert.equal(outlet(),undefined); // The receiver is now beyond the second-last opponent.
  at(marker,77,60);s.legacyTargetBalls=true;assert.equal(outlet(),undefined);
  assert.ok(!choices().some(c=>c.to===striker.key)); // Outside the old ground-pass range.
});

test('fast post and crossbar impacts occur before the goal plane and reflect the velocity',()=>{
  for(const ball of [{x:103,y:30.34,z:0,vx:40,vy:0},{x:103,y:34,z:2.44,vx:40,vy:0}]){
    const hit=goalFrameContact(ball,.2);assert.ok(hit&&hit.time<.05);assert.ok(hit.point.x<105);
    assert.ok(frameRebound(ball,hit).vx<0);
  }
  assert.equal(goalFrameContact({x:103,y:34,z:3,vx:40,vy:0},.2),null);
});

test('engine retains a live post rebound and does not award an over-crossbar goal',()=>{
  const post=clearMatch();fly(post.state,{y:30.34});advanceMatch(post);
  assert.ok(post.events.some(e=>e.type==='woodwork'));assert.equal(post.state.score[0],0);assert.ok(post.state.ball.vx<0);
  const high=clearMatch();fly(high.state,{z:3});advanceMatch(high);
  assert.ok(high.events.some(e=>e.type==='out'));assert.equal(high.state.score[0],0);
});

test('actual aerial contact produces a headed shot and the original delivery remains linked',()=>{
  const m=clearMatch(),s=m.state,p=playerByKey(s,'0:p10');Object.assign(p,{x:94,y:34,nextTouch:0});
  s.ball={mode:'flight',holder:null,x:92,y:34,z:2,vx:15,vy:0,vz:-1,airborne:true,
    flight:{kind:'pass',side:0,from:'0:p9',to:p.key,start:{x:80,y:12},target:{x:101,y:34},receivePoint:{x:94,y:34},startedAt:0,endsAt:.6,trajectory:'loft',decisionId:88}};
  advanceMatch(m);const header=m.events.find(e=>e.bodyPart==='head');assert.ok(header);assert.equal(header.type,'shot');assert.equal(header.decisionId,88);
  assert.ok(header.aerial.height>1.15&&header.aerial.height<=header.aerial.reach);assert.equal(s.stats[0].headers,1);
  assert.ok(m.frames.find(f=>f.contact&&f.eventCursor===header.id).ball.z>1.15);
});

test('a distant striker heads down to real support and the receiver must reach the ball',()=>{
  const m=clearMatch(),s=m.state,p=playerByKey(s,'0:p10'),support=playerByKey(s,'0:p7');
  Object.assign(p,{x:80,y:34,nextTouch:0});Object.assign(support,{x:74,y:38,nextTouch:0});
  s.ball={mode:'flight',holder:null,x:78,y:34,z:2,vx:15,vy:0,vz:-1,airborne:true,
    flight:{kind:'pass',side:0,intent:'targetBall',from:'0:p3',to:p.key,start:{x:35,y:30},target:{x:85,y:34},receivePoint:{x:80,y:34},startedAt:0,endsAt:.6,trajectory:'loft',decisionId:88}};
  advanceMatch(m);
  const header=m.events.find(e=>e.bodyPart==='head');
  assert.equal(header.intent,'knockdown');assert.equal(header.to,support.key);assert.equal(header.decisionId,88);
  assert.equal(s.stats[0].shots,0);assert.equal(s.ball.mode,'flight');
  advanceMatch(m,12);
  assert.ok(m.events.some(e=>e.actor===support.key&&e.decisionId===header.id&&e.contact));
});

test('airborne flight checkpoints reproduce, playback height interpolates, and old versions are rejected',()=>{
  const a=clearMatch();fly(a.state,{x:70,y:50,vx:20,...launchVertical(0,0,2),target:{x:110,y:50}});a.state.ball.flight.endsAt=2;
  advanceMatch(a,2);const b=restoreCheckpoint(exportCheckpoint(a));advanceMatch(a,20);advanceMatch(b,20);assert.deepEqual(a,b);
  const frames=[{time:0,restartSerial:0,players:[],ball:{x:0,y:0,z:0}},{time:1,restartSerial:0,players:[],ball:{x:1,y:0,z:2}}];
  assert.equal(sampleReplay(frames,.5).ball.z,1);
  const old=JSON.parse(exportCheckpoint(a));old.state.version='4.0.0-prototype.6';assert.throws(()=>restoreCheckpoint(old),/原版本/);
});
