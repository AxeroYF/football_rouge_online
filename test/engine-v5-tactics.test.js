import test from 'node:test';
import assert from 'node:assert/strict';
import {createMatch, advanceMatch, awardRestart, exportCheckpoint, restoreCheckpoint,refreshTeamDecisions} from '../versus/v5/core/engine.js';
import {publicEvent} from '../versus/v5/reporting/match-metrics.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {phaseFor, changePossession, pressingTrigger, counterPressActive} from '../versus/v5/ai/phase-machine.js';
import {createBrain, planTeamMovement} from '../versus/v5/ai/planner.js';
import {steerPlayers} from '../versus/v5/ai/steering.js';
import {localPoint, worldPoint, playerByKey} from '../versus/v4/world.js';
import {actionCandidates} from '../versus/v5/ai/utility-scorer.js';
import {decide} from '../versus/v5/ai/decide.js';
import {finishingLane,shadowReceivingLane,serviceClearance} from '../versus/v5/ai/finishing-lane.js';
import {finishingPassSpeed,groundFlightSpeed} from '../versus/v5/core/pass-flight.js';
import {release} from '../versus/v5/core/kicking.js';
import {rankGroundOutlets} from '../versus/v5/ai/receiver-preference.js';
import {createScenario} from '../versus/v5/lab/scenarios.js';

test('receiver preference can change the outlet without changing the best ground pass versus a shot', () => {
  const ground = (utility, receiverPreference) => ({type:'pass', utility, receiverPreference, spatial:{}});
  for (const reverse of [false,true]) {
    const original = ground(4.8,0), preferred = ground(4.6,2);
    const shot = {type:'shot',utility:4.9}, through = {type:'pass',intent:'throughBall',utility:4.7};
    const options = [original,preferred,shot,through];
    rankGroundOutlets(reverse ? options.toReversed() : options);
    assert.equal(preferred.utility,4.8);
    assert.ok(original.utility < preferred.utility);
    assert.ok(Math.abs(original.utility - 4.8 - original.spatial.receiverAdjustment) < 1e-12);
    assert.ok(Math.abs(preferred.utility - 4.6 - preferred.spatial.receiverAdjustment) < 1e-12);
    assert.equal(shot.utility,4.9);
    assert.equal(through.utility,4.7);
  }
  const only = ground(2,3);
  rankGroundOutlets([only]);
  assert.equal(only.utility,2);
  assert.equal(only.spatial.receiverAdjustment,0);
  rankGroundOutlets([]);
});

function setup(home='balanced',away='balanced',period=1) {
  const match=createMatch(demoInput({duration:100,home,away}),{recording:false});
  const state=match.state;
  state.clock.period=period;
  state.brain=createBrain();
  state.restart=null;state.rules.restartTouch=null;state.transition=null;
  for(const p of state.players){
    Object.assign(p,worldPoint(p.anchor,p.side,state),{vx:0,vy:0,control:null,task:null});
  }
  const put=(key,x,y)=>Object.assign(playerByKey(state,key),worldPoint({x,y},0,state));
  const held=key=>{
    const p=playerByKey(state,key);
    state.ball={mode:'held',holder:p.key,x:p.x,y:p.y,vx:0,vy:0,z:0,flight:null};
    state.lastOwner=p.side;p.nextDecision=state.time+1;
    return p;
  };
  return {match,state,put,held};
}

test('finishing duties open one shoulder before a close pass and keep it as the ball crosses behind them',()=>{
  function heading(duty,period,side,depth) {
    const {state}=setup('balanced','balanced',period);
    const player=playerByKey(state,side+':p10'),passer=playerByKey(state,side+':p7');
    for (const p of state.players) p.active=p===player || p===passer;
    const world=(x,y)=>worldPoint({x,y},side,state);
    Object.assign(player,world(depth,34),{dutyPlans:{normal:duty}});
    Object.assign(passer,world(depth-8,34));
    const goalHeading=world(105,34).x>player.x?0:Math.PI;
    player.facing=goalHeading+1.3;
    player.task={type:'support',target:world(depth,34)};
    passer.task={type:'carry',target:world(depth-8,34)};
    state.lastOwner=side;state.ball={...world(depth-8,34),mode:'held',holder:passer.key,flight:null};
    for(let i=0;i<5;i++) steerPlayers(state);
    const before=player.facing-goalHeading;
    player.task={type:'receive',target:world(depth,34)};
    Object.assign(state.ball,{mode:'flight',holder:null,flight:{kind:'pass',side,to:player.key}});
    const during=[];
    for(const y of [33.9,34.1,33.9,34.1]) {
      Object.assign(state.ball,world(depth-3,y));steerPlayers(state);
      during.push(player.facing-goalHeading);
    }
    return {before,during};
  }
  for(const side of [0,1]) for(const period of [1,2]) {
    for(const duty of ['advancedForward','shadowStriker','insideForward']) {
      const {before,during}=heading(duty,period,side,93);
      assert.ok(Math.cos(before)>.15);
      assert.ok(during.every(a=>Math.sin(a)>0 && Math.cos(a)>.15));
    }
    assert.deepEqual(heading('deepLyingForward',period,side,93),heading(null,period,side,93));
    assert.deepEqual(heading('advancedForward',period,side,60),heading(null,period,side,60));
  }
});

test('an advanced forward can get ahead of early wide service and stay behind a byline cutback',()=>{
  function target(period,side,ballX,line,duty) {
    const {state,held}=setup('balanced','balanced',period);
    const world=(x,y)=>worldPoint({x,y},side,state);
    const carrier=playerByKey(state,side+':p2'),runner=playerByKey(state,side+':p10');
    for (const p of state.players) {
      if (p.side!==side) Object.assign(p,world(line,p.anchor.y));
      state.brain.cooldown[p.key]=state.tick+8;
    }
    Object.assign(carrier,world(ballX,10));
    Object.assign(runner,world(78,34),{dutyPlans:{normal:duty}});
    held(carrier.key);planTeamMovement(state);
    return localPoint(runner.task.target,side,state).x;
  }
  for(const side of [0,1]) for(const period of [1,2]) {
    assert.ok(target(period,side,80,98,'advancedForward')>84);
    assert.ok(target(period,side,80,83,'advancedForward')<=82.5);
    assert.ok(target(period,side,96,99,'advancedForward')<95);
    assert.ok(target(period,side,80,98,'deepLyingForward')<84);
  }
});

test('second-line finishing runs offer separate lanes, onside, in either attacking direction',()=>{
  function target(duty,side,period,ballY,line,inFlight=false) {
    const {state,held}=setup('balanced','balanced',period);
    const world=(x,y)=>worldPoint({x,y},side,state);
    const carrier=playerByKey(state,side+':p2');
    const runner=state.players.find(p=>p.side===side && p.role===(duty==='shadowStriker'?'CM':'RW'));
    for(const p of state.players) {
      if(p.side!==side) Object.assign(p,world(line,p.anchor.y));
      state.brain.cooldown[p.key]=state.tick+8;
    }
    Object.assign(carrier,world(83,ballY));
    Object.assign(runner,world(90,39),{dutyPlans:{normal:duty}});
    held(carrier.key);
    if(inFlight) {
      const from=playerByKey(state,side+':p3'),to=world(83,ballY);
      state.ball={...world(68,ballY),mode:'flight',holder:null,vx:0,vy:0,z:0,
        flight:{kind:'pass',side,from:from.key,to:carrier.key,trajectory:'ground',receivePoint:to,target:to,
          endsAt:state.time+2,decisionId:1}};
    }
    planTeamMovement(state);
    return localPoint(runner.task.target,side,state);
  }
  for(const side of [0,1]) for(const period of [1,2]) {
    const second=target('shadowStriker',side,period,9,99);
    const far=target('insideForward',side,period,9,99);
    const near=target('insideForward',side,period,57,99);
    assert.ok(second.x>=87 && second.y<34);
    const onTheWay=target('shadowStriker',side,period,9,99,true);
    // While the ball travels to the flank the second runner can already
    // choose the other shoulder, while staying central and apart from the winger.
    assert.ok(onTheWay.x>=87 && Math.abs(onTheWay.y-34)<=8);
    assert.ok(Math.hypot(onTheWay.x-far.x,onTheWay.y-far.y)>=4);
    assert.ok(far.x>=89 && far.y>34 && far.y<near.y && far.x>near.x);
    for(const duty of ['shadowStriker','insideForward']) assert.ok(target(duty,side,period,9,86).x<=85.5);
  }
});

test('the carrier rechecks the first lane and the second runner’s arrival before offering a lead pass',()=>{
  const {state,held}=setup();
  const carrier=playerByKey(state,'0:p2');
  const first=state.players.find(p=>p.side===0 && p.role==='ST');
  const runner=state.players.find(p=>p.side===0 && p.role==='RW');
  const marker=state.players.find(p=>p.side===1 && p.role==='CB');
  for(const p of state.players) if(p.side===1) Object.assign(p,{x:101,y:p.anchor.y});
  Object.assign(carrier,{x:83,y:20});Object.assign(first,{x:97,y:33});
  Object.assign(marker,{x:90,y:26.5});Object.assign(runner,{x:90,y:39,facing:0});
  runner.task={type:'support',target:{x:90,y:40},secondOutlet:{carrier:carrier.key,first:first.key}};
  held(carrier.key);
  const options=()=>actionCandidates(state,carrier).filter(o=>o.to===runner.key);
  assert.ok(options().some(o=>o.intent==='secondOutlet' && o.spatial.secondOutletValue>0));
  runner.task.target={x:70,y:60};
  assert.ok(!options().some(o=>o.intent==='secondOutlet'));
  runner.task.target={x:90,y:40};marker.y=8;
  assert.ok(options().length>0);
  assert.ok(options().every(o=>o.intent!=='secondOutlet' && !o.spatial?.secondOutletValue));
});

test('ground service rewards a visible finish only when the runner can face the goal',()=>{
  const {state,held}=setup();
  const carrier=playerByKey(state,'0:p2'),runner=state.players.find(p=>p.side===0 && p.role==='RW');
  for(const p of state.players) if(p.side===1) Object.assign(p,{x:99,y:p.anchor.y});
  Object.assign(carrier,{x:83,y:57});Object.assign(runner,{x:90,y:39,facing:0,dutyPlans:{normal:'insideForward'}});
  held(carrier.key);
  const passes=()=>actionCandidates(state,carrier).filter(o=>o.to===runner.key && Number.isFinite(o.receiverPreference));
  const pass=()=>passes().find(o=>o.intent!=='leadToFinish');
  assert.ok(pass().spatial.finishingWindow>0);
  runner.facing=Math.PI;
  assert.equal(pass().spatial.finishingWindow,undefined);
  runner.facing=0;runner.dutyPlans.normal='bylineWinger';
  assert.equal(pass().spatial.finishingWindow,undefined);
  runner.dutyPlans.normal='shadowStriker';
  const marker=state.players.find(p=>p.side===1 && p.role==='CB');
  Object.assign(marker,{x:97.5,y:36.5});
  assert.equal(finishingLane([marker],1,90,39),0);
  assert.ok(pass().spatial.finishingWindow>0);
  const lead=passes().find(o=>o.intent==='leadToFinish');
  assert.ok(lead.spatial.shadowDelivery>0);
  assert.notDeepEqual(lead.target,pass().target);
  Object.assign(marker,{x:90.1,y:39});
  assert.ok(!pass()?.spatial.finishingWindow);
});

test('a central receiver weighs the exposed side of the goal and a closing marker on either half',()=>{
  for(const dir of [-1,1]) {
    const x=dir===1?93:12;
    const keeper={role:'GK',x:x+dir*9,y:34,vx:0,vy:0};
    const marker={role:'CB',x:x-dir*2,y:34,vx:dir*2,vy:0};
    const centered=shadowReceivingLane([keeper],dir,x,34,1);
    assert.ok(centered>0);
    keeper.y=39;
    assert.ok(shadowReceivingLane([keeper],dir,x,34,1)>centered);
    assert.equal(shadowReceivingLane([keeper,marker],dir,x,34,1),0);
  }
});

test('a moving marker can shut or uncover a shooting lane during the pass',()=>{
  for(const dir of [-1,1]) {
    const x=dir===1?91:14;
    const marker={role:'CB',x:x+dir*6,y:37,vx:0,vy:-3};
    assert.ok(finishingLane([marker],dir,x,34)>.5);
    assert.equal(finishingLane([marker],dir,x,34,1),0);
    marker.y=34;marker.vy=3;
    assert.equal(finishingLane([marker],dir,x,34),0);
    assert.ok(finishingLane([marker],dir,x,34,1)>.5);
  }
});

test('a runner can move out of the incoming passing lane shadow on either half',()=>{
  for(const dir of [-1,1]) {
    const origin={x:dir===1?84:21,y:24},x=origin.x+10*dir,y=34;
    const marker={x:origin.x+5*dir,y:29,vx:0,vy:0};
    assert.equal(serviceClearance([marker],origin,x,y),0);
    assert.ok(serviceClearance([marker],origin,x,y-5)>.5);
    marker.y+=2;
    const old=serviceClearance([marker],origin,x,y);
    marker.vx=2*dir;marker.vy=-2;
    assert.ok(serviceClearance([marker],origin,x,y)<old);
    marker.x=x+10*dir;
    assert.equal(serviceClearance([marker],origin,x,y),1);
  }
});

function shadowService() {
  const {state,match,held}=setup();
  const carrier=playerByKey(state,'0:p2'),runner=state.players.find(p=>p.side===0 && p.role==='RW');
  for(const p of state.players) if(p.side===1) Object.assign(p,{x:100,y:5});
  Object.assign(carrier,{x:83,y:53});Object.assign(runner,{x:93,y:38,facing:0,dutyPlans:{normal:'shadowStriker'}});
  held(carrier.key);
  return {state,match,carrier,runner};
}

test('an early shadow-striker delivery requires a playable first touch and an available runner',()=>{
  const {state,match,carrier,runner}=shadowService();
  carrier.nextDecision=2;carrier.control={at:0,until:2};
  const draws=state.random.decision.draws;
  state.time=.2;decide(match);
  assert.equal(state.ball.holder,carrier.key);
  state.time=1;runner.dutyPlans.normal='bylineWinger';decide(match);
  assert.equal(state.random.decision.draws,draws);
  assert.equal(carrier.nextDecision,2);
  runner.dutyPlans.normal='shadowStriker';decide(match);
  assert.equal(state.ball.flight.to,runner.key);
  assert.equal(match.events.at(-1).decision.candidates[0].spatial.earlyReleaseSeconds,1);
});

test('a carrier can release to the runner after taking a stride with the ball',()=>{
  const {state,match,carrier,runner}=shadowService();
  carrier.nextDecision=1.2;state.ball.carryTarget={x:85,y:52};
  state.time=.2;decide(match);
  assert.equal(state.ball.holder,carrier.key);
  state.time=.8;decide(match);
  assert.equal(state.ball.flight.to,runner.key);
  assert.equal(match.events.at(-1).decision.candidates[0].spatial.earlyReleaseSeconds,.4);
});

test('a grounded lead pass reaches its chosen pocket on the planned pace curve',()=>{
  const {state,match,carrier,runner}=shadowService();
  const options=actionCandidates(state,carrier);
  const lead=options.find(o=>o.to===runner.key && o.intent==='leadToFinish');
  const plannedDistance=Math.hypot(lead.target.x-carrier.x,lead.target.y-carrier.y);
  assert.ok(Math.abs(lead.leadSeconds-plannedDistance/finishingPassSpeed(carrier.attributes.passing,plannedDistance,runner.attributes.firstTouch))<1e-9);
  const kick=release(match,carrier,lead,options),flight=state.ball.flight;
  const range=Math.hypot(flight.target.x-carrier.x,flight.target.y-carrier.y);
  const speed=range/(flight.endsAt-flight.startedAt);
  assert.ok(Math.abs(speed-finishingPassSpeed(kick.execution.skill,range,runner.attributes.firstTouch))<1e-6);
  assert.ok(speed>groundFlightSpeed(kick.execution.skill,range,false,false) && speed<=19.5);
  assert.deepEqual(state.ball.flight.receivePoint,flight.target);
});

test('all seven team phases use attacking direction, a transition window and hysteresis',()=>{
  for(const period of [1,2]){
    const {state,put,held}=setup('balanced','press',period);
    const pos=x=>{put('0:p7',x,34);held('0:p7');};
    pos(25);assert.equal(phaseFor(state,0,0,null),'BUILD_UP');
    pos(36);assert.equal(phaseFor(state,0,0,'BUILD_UP'),'BUILD_UP');
    pos(40);assert.equal(phaseFor(state,0,0,'BUILD_UP'),'PROGRESSION');
    pos(80);assert.equal(phaseFor(state,0,0,'PROGRESSION'),'FINAL_THIRD');
    pos(68);assert.equal(phaseFor(state,0,0,'FINAL_THIRD'),'FINAL_THIRD');
    assert.equal(phaseFor(state,1,0,null),'MID_LOW_BLOCK');
    pos(30);assert.equal(phaseFor(state,1,0,null),'HIGH_PRESS');
    changePossession(state,1,0,'interception');
    assert.equal(phaseFor(state,1,1,null),'ATTACK_TRANSITION');
    assert.equal(phaseFor(state,0,1,null),'DEFENSE_TRANSITION');
    state.time=6;assert.notEqual(phaseFor(state,1,1,null),'ATTACK_TRANSITION');
  }
});

function playScene(kind) {
  const scene=setup(kind==='overlap'?'left':'balanced',kind==='pressTrap'?'press':'balanced');
  const {state,put,held}=scene;
  if (kind==='overlap'||kind==='weakSide'||kind==='shiftHandoff') {
    put('0:p9',72,9);put('0:p2',55,13);put('0:p7',63,19);put('1:p5',75,12);held('0:p9');
  } else if(kind==='pressTrap') {
    put('0:p2',38,8);put('1:p9',44,12);put('1:p8',47,17);held('0:p2');
  } else {
    put('0:p7',54,32);put('0:p10',70,33);put('0:p8',66,44);
    for(const p of state.players.filter(p=>p.side===1&&p.role!=='GK'))put(p.key,83,58);
    if(kind==='pinAndPop')put('1:p4',71.5,35);
    held('0:p7');
  }
  planTeamMovement(state);
  return scene;
}

test('a fullback tracks the far runner until a reachable centre-back takes the mark once',()=>{
  const {match,state,put,held}=setup();
  for(const p of state.players) put(p.key,50,p.anchor.y);
  put('1:p9',14,9);held('1:p9');
  put('1:p11',10,43);put('0:p2',13,12);put('0:p3',11,31);put('0:p4',16,51);put('0:p5',12,44);
  refreshTeamDecisions(match);
  const play=state.brain.plays.find(p=>p.kind==='shiftHandoff');
  assert.equal(play.watchedRunner,'1:p11');
  assert.equal(playerByKey(state,play.actors.far).task.targetPlayer,'1:p11');
  put('1:p11',10,33);put(play.actors.central,24,28);state.tick=2;state.time=.4;
  refreshTeamDecisions(match);assert.equal(play.handoffTick,undefined);
  put(play.actors.central,10.5,32);state.tick=4;state.time=.8;
  refreshTeamDecisions(match);assert.equal(play.handoffTick,4);
  assert.equal(playerByKey(state,play.actors.central).task.targetPlayer,'1:p11');
  assert.notEqual(playerByKey(state,play.actors.far).task.targetPlayer,'1:p11');
  const e=match.events.find(e=>e.type==='playHandoff');
  assert.equal(e.runner,'1:p11');assert.equal(publicEvent(e,0).toMarker,play.actors.central);
  assert.equal(publicEvent(e,1),null);assert.equal(publicEvent(e),null);
  const clone=restoreCheckpoint(exportCheckpoint(match));
  advanceMatch(match,12);advanceMatch(clone,12);assert.deepEqual(clone,match);
  assert.equal(match.events.filter(e=>e.type==='playHandoff' && e.playId===play.id).length,1);
});

for (const kind of ['overlap','pinAndPop','thirdMan','weakSide','shiftHandoff','pressTrap']) {
  test(kind+' uses distinct active players, influences a real target and releases on stoppage',()=>{
    const {state,match}=playScene(kind);
    const play=state.brain.plays.find(p=>p.kind===kind);
    assert.ok(play,kind);
    const keys=Object.values(play.actors);
    assert.equal(new Set(keys).size,keys.length);
    assert.ok(keys.every(k=>playerByKey(state,k).active));
    assert.ok(keys.some(k=>playerByKey(state,k).task.playId===play.id));
    const first=play.id;
    advanceMatch(match,1);
    assert.ok(state.brain.plays.some(p=>p.id===first));
    awardRestart(match,'throwIn',0,{x:60,y:0},'测试界外球');
    assert.equal(state.brain.plays.length,0);
    assert.ok(match.events.some(e=>e.type==='playEnd'&&e.playId===first&&e.reason==='stoppage'));
  });
}

test('a third-man relay advances on an actual pivot reception; cooldown prevents immediate relocking',()=>{
  const {state,held}=playScene('thirdMan');
  const play=state.brain.plays.find(p=>p.kind==='thirdMan');
  assert.deepEqual(play.nextPass,[play.actors.carrier,play.actors.pivot]);
  held(play.actors.pivot);state.tick++;state.time=.2;
  state.lastReception={from:play.actors.carrier,to:play.actors.pivot,decisionId:7,at:.2,restart:state.restartSerial};
  planTeamMovement(state);
  assert.equal(play.stage,2);
  assert.deepEqual(play.nextPass,[play.actors.pivot,play.actors.runner]);
  held(play.actors.runner);state.tick++;state.time=.4;
  state.lastReception={from:play.actors.pivot,to:play.actors.runner,decisionId:10,at:.4,restart:state.restartSerial};
  planTeamMovement(state);
  assert.ok(!state.brain.plays.some(p=>p.id===play.id));
  assert.ok(Object.values(play.actors).every(k=>state.brain.cooldown[k]>state.tick));
});

test('planning ticks refresh on release, receipt, restart and third crossings without drawing RNG',()=>{
  const {state,held,put}=setup();held('0:p7');
  const rng=structuredClone(state.random);
  assert.ok(planTeamMovement(state));
  state.tick=1;state.time=.2;
  assert.equal(planTeamMovement(state),null);
  held('0:p8');assert.ok(planTeamMovement(state));
  put('0:p8',81,33);held('0:p8');assert.ok(planTeamMovement(state));
  state.restartSerial++;assert.ok(planTeamMovement(state));
  state.ball={...state.ball,mode:'flight',holder:null,flight:{side:0,decisionId:45,kind:'pass',from:'0:p8',to:'0:p10',endsAt:1,target:{x:83,y:33}}};
  assert.ok(planTeamMovement(state));assert.deepEqual(state.random,rng);
});

test('steering cannot instantaneously turn a sprint around or move a substitute',()=>{
  const {state,held}=setup();held('0:p7');planTeamMovement(state);
  const p=playerByKey(state,'0:p9');p.x=75;p.y=15;p.vx=6;p.vy=0;p.facing=0;
  p.task={type:'run',target:{x:55,y:15}};
  const inactive=playerByKey(state,'0:p7');inactive.active=false;const old=[inactive.x,inactive.y];
  const oldFitness=p.fitness;steerPlayers(state);
  assert.ok(p.vx>0 && p.vx<6);
  assert.ok(Math.abs(p.facing)<1);
  assert.ok(p.fitness<oldFitness);
  assert.deepEqual([inactive.x,inactive.y],old);
});

test('shot geometry, covered outlets and third-man runs survive independent checkpoint restoration',()=>{
  const free=createScenario('shootingLane',{duration:30});
  const blocked=createScenario('blockedFinish',{duration:30});
  const choices=m=>actionCandidates(m.state,playerByKey(m.state,m.state.ball.holder));
  assert.equal(choices(free)[0].type,'shot');
  assert.notEqual(choices(blocked)[0].type,'shot');
  const {match,state}=playScene('thirdMan');
  const cloned=restoreCheckpoint(exportCheckpoint(match));
  advanceMatch(match,90);advanceMatch(cloned,90);assert.deepEqual(match,cloned);
  for(const p of state.players){const at=localPoint(p,p.side,state);assert.ok(at.x>=0 && at.x<=105);}
});

test('a third-man label cannot complete after a direct ball or a pivot recovering a rebound',()=>{
  for (const viaPivot of [false,true]) {
    const {state,held}=playScene('thirdMan'),play=state.brain.plays.find(p=>p.kind==='thirdMan');
    const events=[];
    held(viaPivot?play.actors.pivot:play.actors.runner);
    state.tick++;state.time=.2;state.lastReception=null;
    planTeamMovement(state,(type,p,reason)=>events.push({type,p,reason}));
    assert.ok(events.some(e=>e.type==='playEnd' && e.p.id===play.id && e.reason===(viaPivot?'brokenSequence':'differentOutlet')));
    assert.ok(!events.some(e=>e.reason==='completed'||e.type==='playStage'));
  }
});

test('defensive marking allocates each opponent once, in either attacking direction',()=>{
  for (const period of [1,2]) {
    const {state,put,held}=setup('balanced','balanced',period);
    put('1:p7',35,33);put('1:p10',15,27);put('1:p11',16,42);held('1:p7');
    planTeamMovement(state);
    const assigned=state.players.filter(p=>p.side===0 && p.task.targetPlayer);
    assert.ok(assigned.length>=2);
    assert.equal(new Set(assigned.map(p=>p.task.targetPlayer)).size,assigned.length);
    for(const p of assigned) {
      const rival=playerByKey(state,p.task.targetPlayer);
      assert.equal(rival.side,1);
      assert.ok(localPoint(p.task.target,0,state).x<localPoint(rival,0,state).x);
    }
  }
});

test('press trigger respects the last passing side, age and territory; Klopp extends a supported recovery',()=>{
  const {state,put,held}=setup('press');put('0:p7',35,12);held('0:p7');
  assert.ok(pressingTrigger(state,0,{pressTrigger:'wide'}));
  assert.ok(pressingTrigger(state,0,{pressTrigger:'ownHalf'}));
  state.lastPass={side:0,at:0,backward:true};
  assert.ok(!pressingTrigger(state,0,{pressTrigger:'backPass'}));
  state.lastPass.side=1;assert.ok(pressingTrigger(state,0,{pressTrigger:'backPass'}));
  state.time=4;assert.ok(!pressingTrigger(state,0,{pressTrigger:'backPass'}));
  put('0:p8',36,14);put('0:p9',39,13);
  state.input=structuredClone(state.input);
  state.input.teams[0].tactics.lossReaction='counterPress';
  state.input.teams[0].headCoach={id:'klopp',tacticEnabled:true};
  const transition=changePossession(state,1,4,'interception');
  assert.equal(transition.counterPressSeconds,6);
  state.time=9.8;assert.ok(counterPressActive(state,0));
  state.time=10;assert.ok(!counterPressActive(state,0));
});
