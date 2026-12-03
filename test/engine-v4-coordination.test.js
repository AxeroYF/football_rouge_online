import test from 'node:test';
import assert from 'node:assert/strict';
import {createMatch,advanceMatch,exportCheckpoint,restoreCheckpoint,simulateMatch} from '../versus/v4/engine.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {createScenario} from '../versus/v4/scenarios.js';
import {planCoordination,changePossession} from '../versus/v4/coordination.js';
import {planTasks,commitTasks,movePlayers,actionCandidates} from '../versus/v4/tasks.js';
import {controlProfile} from '../versus/v4/ball-control.js';
import {playerByKey,distance,worldPoint,coordinates,assertWorld} from '../versus/v4/world.js';
import {sampleReplay,eventsAt,playbackRate} from '../versus/v4/replay.js';

function setHolder(s,key,x,y) {
  const p=playerByKey(s,key);Object.assign(p,{x,y,vx:0,vy:0,nextDecision:100});
  s.ball={mode:'held',holder:key,x,y,z:0,vx:0,vy:0,flight:null};s.lastOwner=p.side;
}
function until(match,predicate,limit=200){for(let i=0;i<limit&&!predicate(match);i++)advanceMatch(match);assert.ok(predicate(match),'expected event/state reached');return match;}

for(const period of [1,2])test('a counterattacking wing hands off its short outlet only when the replacement is playable, period '+period,()=>{
  const s=createMatch(demoInput({home:'counter'})).state;s.clock.period=period;
  const at=(x,y)=>worldPoint({x,y},0,s),place=(key,x,y)=>Object.assign(playerByKey(s,key),at(x,y));
  for(const p of s.players)Object.assign(p,at(88,60));
  playerByKey(s,'0:p8').active=false;
  place('0:p9',42,30);place('0:p7',44,30);
  const point=at(42,31);setHolder(s,'0:p10',point.x,point.y);
  s.lastOwner=1;changePossession(s,0,s.time,'tackle');
  const wing=playerByKey(s,'0:p9');wing.dutyPlans={normal:'bylineWinger'};
  const plan=()=>{
    const groups=planCoordination(s);s.coordination=groups;
    return {g:groups[0],tasks:planTasks(s,groups)};
  };
  let {g,tasks}=plan();
  assert.equal(g.support[0],wing.key);assert.equal(tasks.get(wing.key).type,'support');
  const slot=tasks.get(wing.key).target;
  assert.deepEqual(slot,at(34,41));
  assert.equal(tasks.get('0:p11').type,'outlet');
  Object.assign(playerByKey(s,'0:p2'),slot);
  place('1:p10',38,36);
  assert.equal(plan().g.support[0],wing.key);
  place('1:p10',88,60);
  ({g,tasks}=plan());
  assert.deepEqual(g.support,['0:p2','0:p7']);assert.equal(tasks.get('0:p2').type,'support');
  assert.deepEqual(tasks.get('0:p2').target,slot);assert.equal(tasks.get(wing.key).type,'outlet');
  assert.deepEqual(plan().g.support,g.support);
  playerByKey(s,'0:p2').active=false;
  assert.equal(plan().tasks.get(wing.key).type,'support');
});

for(const period of [1,2])test('blocked shots leave distinct jobs for the first challenger, shooter marker and far-post marker, period '+period,()=>{
  const s=createMatch(demoInput()).state;s.clock.period=period;
  const at=(x,y)=>worldPoint({x,y},0,s),place=(key,x,y)=>Object.assign(playerByKey(s,key),at(x,y));
  for(const p of s.players)Object.assign(p,at(70,60));
  place('1:p9',12,25);place('1:p11',6,42);
  place('0:p7',9,30);place('0:p3',10,25);place('0:p5',6,41);
  s.lastOwner=1;
  s.ball={...at(9,30),mode:'loose',holder:null,flight:null,vx:0,vy:0,z:0,
    contest:{kind:'block',createdAt:s.time,shot:{side:1,from:'1:p9',start:at(12,25)}}};
  const groups=planCoordination(s),g=groups[0],tasks=planTasks(s,groups);
  assert.equal(g.secondBall.primary,'0:p7');assert.equal(tasks.get('0:p7').type,'chase');
  for(const [marker,runner] of [['0:p3','1:p9'],['0:p5','1:p11']]){
    assert.equal(tasks.get(marker).targetPlayer,runner);assert.equal(tasks.get(marker).type,'mark');
    assert.notEqual(g.secondBall.backup,marker);
  }
  s.time+=3.2;assert.equal(planCoordination(s)[0].farPost,undefined);
});

test('a fullback beyond the offside line cannot take over the second outlet',()=>{
  const s=createMatch(demoInput({home:'counter'})).state;
  for(const p of s.players)Object.assign(p,{x:52,y:60});
  playerByKey(s,'0:p8').active=false;
  Object.assign(playerByKey(s,'0:p9'),{x:59,y:28});
  Object.assign(playerByKey(s,'0:p11'),{x:62,y:32});
  Object.assign(playerByKey(s,'0:p5'),{x:68,y:36});
  setHolder(s,'0:p7',60,28);s.lastOwner=1;changePossession(s,0,s.time,'tackle');
  s.coordination=planCoordination(s);assert.equal(s.coordination[0].support[1],'0:p11');
  for(const key of ['1:p3','1:p4'])playerByKey(s,key).x=78;
  assert.equal(planCoordination(s)[0].support[1],'0:p5');
});

test('a pressured defender kicks a low shot rebound on contact, with space to control an uncontested one',()=>{
  const make=underPressure=>{
    const m=createMatch(demoInput({duration:20})),s=m.state;s.phase='playing';s.restart=null;
    for(const p of s.players)Object.assign(p,{x:65,y:48,vx:0,vy:0});
    Object.assign(playerByKey(s,'0:p3'),{x:8,y:34});
    if(underPressure)Object.assign(playerByKey(s,'1:p9'),{x:9.8,y:34});
    s.lastOwner=1;
    s.ball={mode:'loose',holder:null,flight:null,x:8,y:34,z:0,vx:1,vy:0,lastTouch:'0:p4',
      contest:{id:++s.contestSerial,kind:'block',createdAt:0,touches:1,shot:{side:1,from:'1:p9',start:{x:12,y:35}}}};
    advanceMatch(m,1);return m;
  };
  const m=make(true),clear=m.events.find(e=>e.intent==='clearance'&&e.bodyPart==='foot');
  assert.equal(clear.actor,'0:p3');assert.ok(distance(clear.contact.point,clear.contact.playerPoint)<=clear.contact.radius);
  assert.equal(m.state.ball.holder,null);assert.ok(clear.target.x>clear.contact.point.x);
  assert.ok(!make(false).events.some(e=>e.intent==='clearance'));
});

for(const period of [1,2])test('the front and midfield recover with the ball and leave the block on regaining possession, period '+period,()=>{
  const s=createMatch(demoInput({home:'press'})).state;
  s.clock.period=period;
  const {localPoint,worldPoint}=coordinates(s),at=(x,y)=>worldPoint({x,y},0);
  for(const p of s.players)Object.assign(p,at(p.side===0?p.anchor.x:95,p.anchor.y));
  const carrier=playerByKey(s,'1:p10');
  const view=(x,y)=>{
    const spot=at(x,y);setHolder(s,carrier.key,spot.x,spot.y);
    const tasks=planTasks(s);
    return key=>localPoint(tasks.get('0:'+key).target,0);
  };
  const high=view(82,17),deep=view(12,17);
  assert.ok(high('p10').x>52.5);
  assert.ok(deep('p10').x<52.5&&deep('p9').x<42&&deep('p11').x<42);
  assert.ok(deep('p8').x<deep('p11').x&&deep('p11').x<deep('p10').x);
  assert.ok(Math.abs(deep('p11').y-34)<Math.abs(high('p11').y-34));
  const winger=playerByKey(s,'0:p9');
  setHolder(s,winger.key,winger.x,winger.y);
  assert.ok(localPoint(planTasks(s).get('0:p10').target,0).x>52.5);
});

test('a compact dropping side can physically recover all ten outfield players into the box under sustained central pressure',()=>{
  const input=demoInput({home:'counter'});
  input.teams[0].instructions={lineHeight:.15,compactness:.95,lineStrategy:'drop',marking:'zonal',pressAssignment:'screen',defensiveWidth:'protectCenter'};
  const s=createMatch(input).state;
  const rivals=s.players.filter(p=>p.side===1);
  for(const p of rivals)Object.assign(p,{x:83,y:p.anchor.y});
  setHolder(s,'1:p10',7,34);
  const settledAttack=rivals.map(p=>({key:p.key,x:p.x,y:p.y}));
  for(let i=0;i<110;i++){
    const groups=planCoordination(s),tasks=planTasks(s,groups);
    s.coordination=groups;movePlayers(s,tasks);
    for(const saved of settledAttack)Object.assign(playerByKey(s,saved.key),saved,{vx:0,vy:0});
    s.time+=.2;
  }
  const defenders=s.players.filter(p=>p.side===0&&p.role!=='GK');
  assert.equal(defenders.length,10);
  assert.ok(defenders.every(p=>p.x<=16.5&&Math.abs(p.y-34)<=20.16));
});

for(const period of [1,2])test('a wide delivery keeps distinct central and far-post markers through flight, period '+period,()=>{
  const s=createMatch(demoInput()).state;
  s.clock.period=period;
  const at=(x,y)=>worldPoint({x,y},0,s);
  for(const p of s.players)Object.assign(p,at(52,42));
  const carrier=playerByKey(s,'1:p9'),runner=playerByKey(s,'1:p10'),far=playerByKey(s,'1:p11');
  const centerBack=playerByKey(s,'0:p3'),farBack=playerByKey(s,'0:p5');
  const lateRunner=playerByKey(s,'1:p8'),midfielder=playerByKey(s,'0:p6');
  Object.assign(carrier,at(14,10));setHolder(s,carrier.key,carrier.x,carrier.y);
  Object.assign(runner,at(11,32));Object.assign(centerBack,at(12,30));
  Object.assign(far,at(7,43));Object.assign(farBack,at(8,43));
  Object.assign(lateRunner,at(18,32));Object.assign(midfielder,at(19,32));
  const before=planCoordination(s),marks=[{marker:centerBack.key,runner:runner.key},{marker:midfielder.key,runner:lateRunner.key}];
  assert.deepEqual(before[0].centralMarks,marks);
  assert.deepEqual(before[0].farPost,{marker:farBack.key,runner:far.key});
  assert.equal(planTasks(s,before).get(centerBack.key).targetPlayer,runner.key);
  s.coordination=before;
  const landing=at(10,34);
  s.ball={...s.ball,...at(12,32),mode:'flight',holder:null,flight:{kind:'pass',trajectory:'loft',side:1,
    from:carrier.key,to:runner.key,start:at(14,10),target:landing,receivePoint:landing}};
  const during=planCoordination(s),tasks=planTasks(s,during);
  assert.deepEqual(during[0].centralMarks,marks);
  assert.deepEqual(during[0].farPost,before[0].farPost);
  assert.ok(distance(tasks.get(centerBack.key).target,landing)<1.5);
  assert.equal(tasks.get(farBack.key).targetPlayer,far.key);
  assert.equal(tasks.get(midfielder.key).targetPlayer,lateRunner.key);
  assert.ok(![during[0].press?.presser,during[0].press?.cover,during[0].press?.screen].includes(centerBack.key));
  setHolder(s,centerBack.key,centerBack.x,centerBack.y);
  assert.equal(planCoordination(s)[0].centralMarks,undefined);
});

for(const period of [1,2])test('a tight marker tracks the striker through a switch to the wing and the return delivery, period '+period,()=>{
  const input=demoInput({home:'press'});input.teams[0].instructions={marking:'man'};
  const s=createMatch(input).state;s.clock.period=period;
  const at=(x,y)=>worldPoint({x,y},0,s);
  for(const p of s.players)Object.assign(p,at(65,55));
  const cb=playerByKey(s,'0:p3'),runner=playerByKey(s,'1:p10'),wing=playerByKey(s,'1:p9');
  const fullback=playerByKey(s,'0:p2'),helper=playerByKey(s,'0:p6');
  Object.assign(runner,at(13,32));Object.assign(cb,at(11,32));Object.assign(wing,at(17,8));
  Object.assign(fullback,at(18,10));Object.assign(helper,at(18,28));
  function plan(){
    const groups=planCoordination(s),tasks=planTasks(s,groups);s.coordination=groups;commitTasks(s,tasks);
    return groups[0];
  }
  function pass(from,to,trajectory){
    s.ball={...s.ball,mode:'flight',holder:null,flight:{kind:'pass',side:1,from:from.key,to:to.key,
      start:{x:from.x,y:from.y},target:{x:to.x,y:to.y},receivePoint:{x:to.x,y:to.y},trajectory}};
  }
  setHolder(s,wing.key,wing.x,wing.y);plan();
  assert.equal(cb.task.targetPlayer,runner.key);
  const passer=playerByKey(s,'1:p8');Object.assign(passer,at(29,34));
  pass(passer,wing,'ground');Object.assign(s.ball,at(25,26));
  assert.ok(plan().centralMarks.some(mark=>mark.handoff&&mark.marker===cb.key&&mark.runner===runner.key));
  assert.equal(cb.task.type,'mark');
  const alone=structuredClone(s);
  for(const p of alone.players.filter(p=>p.side===0&&p.key!==cb.key))Object.assign(p,at(65,55));
  assert.ok(!planCoordination(alone)[0].centralMarks?.some(mark=>mark.handoff));
  setHolder(s,wing.key,wing.x,wing.y);
  const group=plan();
  assert.equal(group.press.presser,fullback.key);
  assert.ok(![group.press.cover,group.press.screen].includes(cb.key));
  for(const trajectory of ['ground','loft']){
    pass(wing,runner,trajectory);Object.assign(s.ball,at(17,23));plan();
    assert.equal(cb.task.targetPlayer,runner.key);
    assert.ok(distance(cb.task.target,runner)<(trajectory==='loft'?.72:1));
    assert.deepEqual(s.players.filter(p=>p.side===0&&p.task.type==='mark'&&p.task.targetPlayer===runner.key).map(p=>p.key),[cb.key]);
  }
  setHolder(s,cb.key,cb.x,cb.y);
  assert.equal(plan().centralMarks,undefined);
});

test('a marked runner keeps his marker when a nearby free teammate can take the press',()=>{
  const input=demoInput({home:'press'});input.teams[0].instructions={marking:'man'};
  const s=createMatch(input).state;
  for(const p of s.players)Object.assign(p,{x:65,y:50});
  const marker=playerByKey(s,'0:p6'),runner=playerByKey(s,'1:p10');
  Object.assign(marker,{x:21,y:30,task:{type:'mark',targetPlayer:runner.key}});
  Object.assign(runner,{x:20,y:32});
  for(const [i,key] of ['0:p7','0:p8','0:p9','0:p11'].entries())Object.assign(playerByKey(s,key),{x:22+i*.2,y:31});
  s.lastOwner=1;
  s.ball={mode:'flight',holder:null,x:21,y:30,flight:{kind:'pass',side:1,trajectory:'ground',
    from:'1:p8',to:'1:p9',start:{x:25,y:34},target:{x:17,y:8},receivePoint:{x:17,y:8}}};
  s.legacyTacticalDecisions=true;
  assert.equal(planCoordination(s)[0].press.presser,marker.key);
  s.legacyTacticalDecisions=false;
  const groups=planCoordination(s),press=groups[0].press,tasks=planTasks(s,groups);
  assert.ok(press.presser&&press.presser!==marker.key);
  assert.equal(new Set([press.presser,press.screen,press.cover]).size,3);
  assert.equal(tasks.get(press.presser).type,'press');
  assert.equal(tasks.get(marker.key).targetPlayer,runner.key);
  assert.equal(tasks.get(marker.key).type,'mark');
  for(const p of s.players.filter(p=>p.side===0&&p!==marker))Object.assign(p,{x:80,y:60});
  assert.equal(planCoordination(s)[0].press.presser,marker.key);
});

for(const period of [1,2])test('a central ground delivery attracts one goal-side marker, period '+period,()=>{
  const s=createMatch(demoInput()).state;s.clock.period=period;
  const at=(x,y)=>worldPoint({x,y},0,s);
  for(const p of s.players)Object.assign(p,at(55,53));
  const runner=playerByKey(s,'1:p10'),back=playerByKey(s,'0:p4'),receivePoint=at(17,33);
  Object.assign(runner,receivePoint);Object.assign(back,at(20,32));
  s.ball={mode:'flight',holder:null,...at(32,32),vx:0,vy:0,z:0,flight:{kind:'pass',trajectory:'ground',side:1,from:'1:p7',to:runner.key,receivePoint,target:receivePoint}};
  const tasks=planTasks(s);
  assert.equal(tasks.get(back.key).targetPlayer,runner.key);
  assert.ok(distance(tasks.get(back.key).target,at(14.6,33.045))<.01);
  assert.equal([...tasks.values()].filter(t=>t.reason===tasks.get(back.key).reason).length,1);
  s.legacyReceivingLanes=true;
  assert.notDeepEqual(planTasks(s).get(back.key).target,tasks.get(back.key).target);
});
test('a carrier steers to the unoccupied shoulder of a defender',()=>{
  const s=createMatch(demoInput()).state,p=playerByKey(s,'0:p10');
  for(const rival of s.players.filter(q=>q.side===1))Object.assign(rival,{x:49,y:49});
  setHolder(s,p.key,78,34);
  Object.assign(playerByKey(s,'1:p3'),{x:81,y:34});
  Object.assign(playerByKey(s,'1:p4'),{x:85,y:30});
  assert.ok(planTasks(s).get(p.key).target.y>p.y);
  Object.assign(playerByKey(s,'1:p4'),{x:85,y:38});
  assert.ok(planTasks(s).get(p.key).target.y<p.y);
});
test('before a pass, shade a reachable unmarked runner and release an offside one',()=>{
  const s=createMatch(demoInput()).state;
  for(const p of s.players)Object.assign(p,{x:50,y:53});
  Object.assign(playerByKey(s,'0:p1'),{x:4,y:34});
  Object.assign(playerByKey(s,'0:p4'),{x:18,y:39});
  Object.assign(playerByKey(s,'0:p8'),{x:35,y:33});
  const carrier=playerByKey(s,'1:p7'),runner=playerByKey(s,'1:p10');
  setHolder(s,carrier.key,36,34);Object.assign(runner,{x:24,y:33});
  const marks=()=>[...planTasks(s).values()].filter(t=>t.reason.includes('脚下接球线路'));
  assert.equal(marks().length,1);assert.equal(marks()[0].targetPlayer,runner.key);
  assert.ok(marks()[0].target.x>runner.x&&marks()[0].target.x<carrier.x);
  runner.x=10;assert.equal(marks().length,0);
});
test('one marked forward moves off the passing lane while staying onside',()=>{
  const s=createMatch(demoInput()).state;
  for(const p of s.players)Object.assign(p,{x:53,y:55});
  const playmaker=playerByKey(s,'0:p7'),striker=playerByKey(s,'0:p10');
  setHolder(s,playmaker.key,73,34);Object.assign(striker,{x:83,y:33});
  Object.assign(playerByKey(s,'1:p4'),{x:85,y:33});
  Object.assign(playerByKey(s,'1:p1'),{x:101,y:34});
  const tasks=planTasks(s),run=tasks.get(striker.key);
  assert.equal(run.type,'run');assert.ok(run.reason.includes('斜向'));
  assert.ok(run.target.x<85&&Math.abs(run.target.y-striker.y)>3);
  assert.equal([...tasks.values()].filter(t=>t.reason===run.reason).length,1);
  s.input=structuredClone(s.input);s.input.teams[0].sourcePlans={normal:{possessionStyle:'longBall'}};
  assert.ok(!planTasks(s).get(striker.key).reason.includes('斜向'),'the direct central outlet remains available');
});

test('wide midfield trigger hands a central shooting threat to the nearest available defender',()=>{
  const input=demoInput({home:'balanced'});input.teams[0].instructions={pressTrigger:'wide'};
  const s=createMatch(input).state,carrier=playerByKey(s,'1:p10'),back=playerByKey(s,'0:p4');
  for(const p of s.players.filter(p=>p.side===0))Object.assign(p,{x:41,y:45});
  Object.assign(back,{x:17,y:34});
  setHolder(s,carrier.key,54,34);assert.equal(planCoordination(s)[0].press,null);
  setHolder(s,carrier.key,35,34);carrier.vx=-3;
  assert.ok(planCoordination(s)[0].press);
  const screen=playerByKey(s,'0:p8');Object.assign(screen,{x:30,y:34});
  assert.equal(planCoordination(s)[0].press,null);
  s.input=structuredClone(s.input);
  s.input.teams[1].sourcePlans={normal:{possessionStyle:'longBall'}};
  assert.ok(planCoordination(s)[0].press);
  s.input.teams[1].sourcePlans.normal.possessionStyle='balanced';
  Object.assign(screen,{x:41,y:45});
  setHolder(s,carrier.key,29,34);carrier.vx=-3;
  assert.equal(planCoordination(s)[0].press.presser,back.key);
  setHolder(s,carrier.key,19,34);assert.equal(planCoordination(s)[0].press.presser,back.key);
  s.legacyShotSelection=true;assert.equal(planCoordination(s)[0].press,null);
});

for(const period of [1,2])test('far-post runner, defensive line and cutback after changing ends, period '+period,()=>{
  const s=createMatch(demoInput({home:'balanced'})).state;
  s.clock.period=period;s.coordination=[{},{}];
  const place=(p,x,y)=>Object.assign(p,worldPoint({x,y},0,s));
  for(const p of s.players)place(p,p.side?55:19,30);
  const runner=playerByKey(s,'1:p10'),marker=playerByKey(s,'0:p4'),carrier=playerByKey(s,'1:p9');
  place(runner,6,43);place(marker,8,44);place(playerByKey(s,'0:p1'),3,34);
  function possession(x){
    place(carrier,x,10);setHolder(s,carrier.key,carrier.x,carrier.y);
    const groups=planCoordination(s),g=groups[0];
    assert.deepEqual(g.farPost,{marker:marker.key,runner:runner.key});
    assert.ok(![g.press?.screen,g.press?.presser,g.press?.cover].includes(marker.key));
    return planTasks(s,groups).get(marker.key);
  }
  const line=possession(25);
  assert.equal(line.targetPlayer,runner.key);
  assert.ok(worldPoint(line.target,0,s).x>15);
  assert.ok(worldPoint(possession(4).target,0,s).x<6,'stay goal-side when a cutback is on');
  possession(25);
  s.ball={...s.ball,mode:'flight',holder:null,flight:{side:1,kind:'pass',from:carrier.key,to:runner.key,target:{x:runner.x,y:runner.y}}};
  assert.ok(worldPoint(planTasks(s).get(marker.key).target,0,s).x<6,'cover an already released pass');
  place(runner,18,43);place(marker,29,43);
  s.coordination[0]={recoverers:[marker.key],farPost:{marker:marker.key,runner:runner.key}};
  possession(23);
  assert.ok(!planCoordination(s)[0].recoverers.includes(marker.key),'keep the far-side runner when handing off ball-side recovery');
});

test('the passer weighs aerial matchups at the receiving spot and opponents moving into a ground lane',()=>{
  const s=createMatch(demoInput()).state,carrier=playerByKey(s,'0:p9'),receiver=playerByKey(s,'0:p10'),rival=playerByKey(s,'1:p4');
  for(const p of s.players)Object.assign(p,{x:45,y:58,vx:0,vy:0});
  setHolder(s,carrier.key,80,12);Object.assign(receiver,{x:90,y:32,heightCm:165});
  Object.assign(rival,{x:90,y:33,heightCm:195});
  const options=()=>actionCandidates(s,carrier).filter(c=>c.to===receiver.key);
  const score=()=>options().find(c=>c.trajectory==='loft').utility;
  const short=score();receiver.heightCm=195;rival.heightCm=165;assert.ok(score()>short);
  Object.assign(rival,{x:88,y:20,vx:-4,vy:4});
  const closing=options().find(c=>!c.trajectory);
  Object.assign(rival,{vx:4,vy:-4});
  const leaving=options().find(c=>!c.trajectory);
  assert.ok(closing.closingRisk>0&&leaving.utility>closing.utility);
});

test('support players form distinct angles, reserve overlap cover and retain assignments under small movement',()=>{
  const m=createMatch(demoInput()),s=m.state;setHolder(s,'0:p9',62,16);
  const before=JSON.stringify(s),groups=planCoordination(s);assert.equal(JSON.stringify(s),before,'group planner is pure');
  const tasks=planTasks(s,groups),support=groups[0].support;
  assert.equal(support.length,2);assert.equal(new Set(support).size,2);
  assert.ok(!support.includes(groups[0].overlap.cover));
  const [a,b]=support.map(key=>tasks.get(key).target),ball=s.ball;
  assert.ok(Math.abs((a.x-ball.x)*(b.y-ball.y)-(b.x-ball.x)*(a.y-ball.y))>50);
  s.coordination=groups;playerByKey(s,support[0]).x+=.1;
  assert.deepEqual(planCoordination(s)[0].support,support);
});

test('screening targets the real carrier-to-outlet line and has separate pressure/cover actors',()=>{
  const m=createScenario('support',{duration:10}),s=m.state,groups=planCoordination(s),press=groups[1].press;
  assert.ok(press);assert.equal(new Set([press.presser,press.screen,press.cover]).size,3);
  const outlet=playerByKey(s,press.outlet);assert.ok(outlet);
  const dx=outlet.x-s.ball.x,dy=outlet.y-s.ball.y;
  assert.ok(Math.abs((press.lane.x-s.ball.x)*dy-(press.lane.y-s.ball.y)*dx)<1e-8);
  const task=planTasks(s,groups).get(press.screen);
  assert.equal(task.type,'screen');assert.equal(task.targetPlayer,outlet.key);assert.deepEqual(task.target,press.lane);
});

test('live handoffs keep at most one presser and one screen per team',()=>{
  const m=createMatch(demoInput({duration:40}));
  while(m.state.phase!=='finished') {
    advanceMatch(m);
    for(const side of [0,1]){
      const tasks=m.state.players.filter(p=>p.side===side).map(p=>p.task?.type);
      assert.ok(tasks.filter(t=>['press','counterPress'].includes(t)).length<=1);
      assert.ok(tasks.filter(t=>t==='screen').length<=1);
      assert.ok(!m.state.players.some(p=>p.side===side&&p.role==='CB'&&['screen','pressCover'].includes(p.task?.type)),'the press group preserves centre-back marking responsibilities');
    }
  }
});

test('overlap cover persists through turnover and is released only when the runner physically returns',()=>{
  const m=createScenario('overlapLoss',{duration:10}),s=m.state;
  let groups=planCoordination(s),tasks=planTasks(s,groups);
  assert.equal(groups[0].overlap.phase,'returning');assert.equal(tasks.get('0:p2').type,'recoverOverlap');
  assert.equal(tasks.get('0:p6').type,'coverOverlap');assert.deepEqual(tasks.get('0:p6').partners,['0:p2']);
  commitTasks(s,tasks);advanceMatch(m,2);
  assert.ok(playerByKey(s,'0:p2').x>70);assert.ok(s.coordination[0].overlap,'no instant return or cover release');
  const runner=playerByKey(s,'0:p2');Object.assign(runner,worldPoint(runner.anchor,0));
  groups=planCoordination(s);assert.equal(groups[0].overlap,null);
});

test('a nearby second ball does not cancel overlap recovery or pull its cover out of position',()=>{
  const m=createScenario('overlapLoss',{duration:10}),s=m.state;
  const cover=playerByKey(s,'0:p6');
  s.ball={mode:'loose',holder:null,flight:null,x:cover.x+1,y:cover.y,z:0,vx:2,vy:0};
  const groups=planCoordination(s),tasks=planTasks(s,groups);
  assert.equal(tasks.get('0:p6').type,'coverOverlap');
  assert.equal(tasks.get('0:p2').type,'recoverOverlap');
  assert.ok(!['0:p2','0:p6'].includes(groups[0].secondBall.primary));
  assert.ok(!['0:p2','0:p6'].includes(groups[0].secondBall.backup));
  assert.ok(groups.every(g=>g.secondBall.primary),'both teams still assign a contesting player');
});

test('possession is not assigned on a parry; counterpress expires into regroup and same-owner control is idempotent',()=>{
  const m=createMatch(demoInput({home:'press',away:'balanced',duration:10})),s=m.state;
  setHolder(s,'1:p7',60,34);s.lastOwner=0;
  Object.assign(playerByKey(s,'0:p7'),{x:59,y:31});Object.assign(playerByKey(s,'0:p8'),{x:57,y:36});
  const tr=changePossession(s,1,0,'test');assert.equal(tr.lossMode,'counterPress');assert.equal(tr.until,5);
  let groups=planCoordination(s);assert.equal(groups[0].transition,'counterPress');
  assert.equal(changePossession(s,1,.2,'same'),null);assert.equal(s.transitionSerial,1);
  s.time=3.2;s.tick=16;groups=planCoordination(s);assert.equal(groups[0].transition,'regroup');assert.equal(groups[0].press,null);
  s.time=5;s.tick=25;assert.equal(planCoordination(s)[0].transition,null);
});

test('loss of possession immediately cancels attacking tasks even inside their previous commitment window',()=>{
  const m=createScenario('support',{duration:10}),s=m.state;
  for(const p of s.players.filter(p=>p.side===0))p.task={type:'run',target:{x:100,y:34},since:0,until:100};
  setHolder(s,'1:p8',52,28);s.lastOwner=0;changePossession(s,1,0,'test');
  const groups=planCoordination(s);commitTasks(s,planTasks(s,groups));
  assert.ok(!s.players.some(p=>p.side===0&&p.task.type==='run'));
  assert.ok(s.players.some(p=>p.side===1&&p.task.type==='outlet'));
});

test('control quality responds to first touch, ball speed, facing, pressure and keeper skill',()=>{
  const m=createScenario('firstTouch',{duration:10}),s=m.state,p=structuredClone(playerByKey(s,'0:p10'));
  const ball={mode:'flight',vx:29,vy:0,flight:{kind:'pass'}};p.facing=Math.PI;
  const base=controlProfile(s,p,ball);
  const skilled=structuredClone(p);skilled.attributes.firstTouch=95;
  assert.ok(controlProfile(s,skilled,ball).probability>base.probability);
  assert.ok(controlProfile(s,p,{...ball,vx:10}).probability>base.probability);
  assert.ok(controlProfile(s,{...p,facing:0},ball).probability<base.probability);
  const pressed=structuredClone(s);Object.assign(pressed.players.find(q=>q.side!==p.side),{x:p.x+.8,y:p.y});
  assert.ok(controlProfile(pressed,p,ball).probability<base.probability);
});

test('a pressured fast pass can miscontrol into a moving loose ball without completing the pass',()=>{
  const m=createScenario('firstTouch',{seed:'v4-scene-2',duration:10});
  until(m,m=>m.events.some(e=>e.type==='miscontrol'),10);
  const e=m.events.find(e=>e.type==='miscontrol');assert.equal(e.actor,'0:p10');assert.ok(e.contact);assert.equal(e.outcome,'loose');
  assert.equal(m.state.ball.mode,'loose');assert.equal(m.state.ball.holder,null);assert.ok(Math.hypot(m.state.ball.vx,m.state.ball.vy)>0);
  assert.equal(m.state.stats[0].completed,0);
  const touched=m.events.filter(x=>x.actor===e.actor&&x.contact&&x.time<e.time+.45);assert.equal(touched.length,1,'failed receiver cannot instantly recover');
});

test('parry starts a physical rebound and second-ball race with no automatic keeper ownership',()=>{
  const m=createScenario('parry',{seed:'v4-scene-1',duration:20});
  until(m,m=>m.events.some(e=>e.type==='parry'),10);
  const e=m.events.find(e=>e.type==='parry');assert.equal(e.actor,'1:p1');assert.equal(m.state.lastOwner,0);
  assert.equal(m.state.ball.mode,'loose');assert.equal(m.state.ball.holder,null);assert.ok(e.rebound.vx<0);
  const group=planCoordination(m.state);assert.ok(group.every(g=>g.secondBall?.primary));
  until(m,m=>m.events.some(x=>x.intent==='clearance'&&x.contest?.id===e.contest.id));
  const clearance=m.events.find(x=>x.intent==='clearance'&&x.contest?.id===e.contest.id);
  assert.ok(clearance.time>e.time);assert.ok(clearance.contact);assert.equal(clearance.contest.originEventId,e.id);
  until(m,m=>m.events.some(x=>x.type==='interception'&&x.side!==clearance.side));
});

function race(nearSide,seed='race') {
  const m=createMatch(demoInput({seed,duration:10})),s=m.state;
  for(const p of s.players)Object.assign(p,{x:15,y:60,vx:0,vy:0,nextDecision:100,nextTouch:0});
  Object.assign(playerByKey(s,'0:p10'),{x:nearSide===0?50.5:55,y:34});
  Object.assign(playerByKey(s,'1:p10'),{x:nearSide===1?50.5:55,y:34});
  s.ball={mode:'loose',holder:null,flight:null,x:50,y:34,z:0,vx:0,vy:0,lastTouch:'0:p7',contest:{id:++s.contestSerial,kind:'unclaimed',createdAt:0,originEventId:1,touches:0}};
  return m;
}
test('either team can win a second ball based on actual arrival, independent of prior possession',()=>{
  for(const side of [0,1]){const m=race(side);until(m,m=>m.events.some(e=>e.type==='secondBall'),20);const e=m.events.find(e=>e.type==='secondBall');assert.equal(e.side,side);assert.ok(e.contact);}
});

test('truly simultaneous contacts use a documented contest, not a home-team key tie-break',()=>{
  const sides=new Set();
  for(let n=0;n<20;n++){
    const m=race(0,`tie-${n}`);Object.assign(playerByKey(m.state,'1:p10'),{x:50.5,y:34});
    advanceMatch(m);const event=m.events.find(e=>e.duel);
    assert.ok(event);assert.equal(event.duel.candidates.length,2);sides.add(event.side);
  }
  assert.equal(sides.size,2);
});

test('checkpoint during rebound, persistent cover and conversion state resumes the same future',()=>{
  for(const scenario of ['parry','overlapLoss']){
    const a=createScenario(scenario,{seed:'v4-scene-1',duration:30});
    if(scenario==='parry')until(a,m=>m.state.ball.mode==='loose',10);else advanceMatch(a,2);
    const b=restoreCheckpoint(exportCheckpoint(a));advanceMatch(a,1000);advanceMatch(b,1000);
    assert.deepEqual(b,a);assertWorld(b.state);
  }
});

test('rebound replay uses recorded velocities/contact points and does not expose later control',()=>{
  const m=createScenario('parry',{seed:'v4-scene-1',duration:20});
  // The attacker reaches this rebound first, giving the replay a later control frame.
  Object.assign(playerByKey(m.state,'1:p3'),{x:96,y:38});advanceMatch(m,100);
  const parry=m.events.find(e=>e.type==='parry'),recovery=m.events.find(e=>e.type==='secondBall'&&e.contest.id===parry.contest.id);
  assert.equal(recovery.actor,'0:p8');
  const frame=sampleReplay(m.frames,parry.time);assert.equal(frame.ball.mode,'loose');assert.ok(frame.ball.vx<0);
  assert.equal(frame.ball.contest.originEventId,parry.id);
  assert.ok(!eventsAt(m.events,parry.time).some(e=>e.id===recovery.id));
  assert.equal(playbackRate(m.events,parry.time+.1,8,true),.6);
});

test('new coordination and ball contests remain deterministic when recording is disabled',()=>{
  // Longer dead-ball preparation can occupy much of the old 90-second fixture.
  const input=demoInput({seed:'stage2-repro',duration:180});
  const a=simulateMatch(input),b=simulateMatch(input,{recording:false});
  assert.deepEqual(a.state,b.state);assert.deepEqual(a.events,b.events);
  assert.ok(a.events.some(e=>e.type==='miscontrol'));assert.ok(a.events.some(e=>e.type==='transition'));
});

for(const [seed,defendingSide,deliveryTime] of [[5,1,1288],[7,0,224.4]]){
  test('the inside marker retains goal-side cover on the wide entry in seed '+seed,()=>{
    const input=demoInput({seed:'idsse-defense-'+seed,home:'left',away:'balanced',duration:1500});
    for(const team of input.teams)team.instructions={crossing:'increase'};
    const match=createMatch(input,{recording:false});
    // Reproduce the observed entry before enabling the new marking policy.
    match.state.legacyCrossCover=true;
    match.state.legacyCrossApproach=true;
    advanceMatch(match,Math.round((deliveryTime-7)*5));
    delete match.state.legacyCrossCover;
    delete match.state.legacyCrossApproach;
    advanceMatch(match,35);
    const s=match.state,marker=playerByKey(s,defendingSide+':p3'),runner=playerByKey(s,(1-defendingSide)+':p10');
    const {localPoint}=coordinates(s);
    assert.equal(marker.task.targetPlayer,runner.key);
    assert.ok(localPoint(marker,defendingSide).x<=localPoint(runner,defendingSide).x);
    assert.ok(distance(marker,runner)<4);
  });
}
for(const period of [1,2])test('keeper reads a playable cross and retains the near post on a goal-bound delivery, period '+period,()=>{
  const s=createMatch(demoInput({home:'balanced',away:'balanced'})).state;
  s.clock.period=period;
  const {worldPoint,localPoint,direction}=coordinates(s),dir=direction(0);
  const at=(x,y)=>worldPoint({x,y},0);
  for(const p of s.players)Object.assign(p,at(45,55),{vx:0,vy:0});
  Object.assign(playerByKey(s,'0:p1'),at(2.5,30));
  Object.assign(playerByKey(s,'1:p10'),at(9,32));
  const start=at(10,22);
  setHolder(s,'1:p9',start.x,start.y);
  function keeperTarget(){
    const groups=planCoordination(s);
    return localPoint(planTasks(s,groups).get('0:p1').target,0);
  }
  function compare(){
    s.legacyCrossApproach=true;
    const before=keeperTarget();
    delete s.legacyCrossApproach;
    return {before,after:keeperTarget()};
  }
  const held=compare();
  // The near-post shooting ray at the keeper's depth passes within reach.
  const nearRay=y=>30.34+(22-30.34)*y/10;
  assert.ok(Math.abs(held.after.y-nearRay(held.after.x))<=Math.abs(held.before.y-nearRay(held.before.x))+.01);
  const target=at(8,42);
  s.ball={...start,mode:'flight',holder:null,airborne:true,z:1.8,vz:3,vx:-2*dir,vy:20*dir,
    flight:{kind:'pass',intent:'cross',trajectory:'loft',side:1,from:'1:p9',to:'1:p10',
      start,target,receivePoint:target,startedAt:s.time,endsAt:s.time+1}};
  const cross=compare();
  assert.ok(cross.after.y>cross.before.y+.5);
  // Both trajectories pass a reachable attacker. Only this one continues into the near post.
  s.ball.vx=-20*dir;s.ball.vy=18*dir;
  Object.assign(playerByKey(s,'1:p10'),at(6,25.6));
  const near=compare();
  assert.deepEqual(near.after,near.before);
});
test('a closing defender reduces the crossing option only when he occupies the departure lane',()=>{
  const s=createMatch(demoInput({home:'left'})).state;
  for(const p of s.players)Object.assign(p,{x:50,y:57,vx:0,vy:0});
  setHolder(s,'0:p9',91,12);
  const winger=playerByKey(s,'0:p9'),striker=playerByKey(s,'0:p10'),back=playerByKey(s,'1:p2');
  Object.assign(striker,{x:91,y:34});
  const option=()=>actionCandidates(s,winger).find(c=>c.intent==='cross'&&c.to===striker.key);
  function changeAt(x,y){
    Object.assign(back,{x,y});s.legacyCrossApproach=true;
    const before=option();delete s.legacyCrossApproach;
    return option().utility-before.utility;
  }
  assert.ok(changeAt(91,14)<-.5);
  assert.equal(changeAt(93,12),0);
});

test('a goal-side centre-back brakes against a checking runner while keeping recovery pace when beaten',()=>{
  const run=(gap,legacy)=>{
    const s=createMatch(demoInput()).state;
    for(const p of s.players)Object.assign(p,{x:50,y:55,vx:0,vy:0});
    const cb=playerByKey(s,'0:p3'),runner=playerByKey(s,'1:p10');
    Object.assign(cb,{x:12,y:33,vx:-3});
    Object.assign(runner,{x:12+gap,y:35,vx:-1});
    const tasks=planTasks(s);
    tasks.set(cb.key,{type:'mark',target:{x:7,y:33},targetPlayer:runner.key,guardInsideRun:true});
    s.legacyCrossApproach=legacy;
    movePlayers(s,tasks);
    return playerByKey(s,cb.key).vx;
  };
  assert.ok(run(3,false)>run(3,true));
  assert.equal(run(-6,false),run(-6,true));
});

test('an acute-angle carrier leaves the keeper within playing reach of either near-post shot',()=>{
  const s=createMatch(demoInput()).state;
  const g=playerByKey(s,'0:p1');
  for(const p of s.players)Object.assign(p,{x:40,y:34,vx:0,vy:0});
  for(const y of [8,60]){
    setHolder(s,'1:p9',5,y);
    const post=y<34?30.34:37.66;
    const target=planTasks(s).get(g.key).target;
    const miss=Math.abs(5*(target.y-post)-(y-post)*target.x)/Math.hypot(5,y-post);
    assert.ok(target.x>0&&target.x<2);
    assert.ok(miss<1.2);
    assert.ok(Math.sign(target.y-34)===Math.sign(y-34));
  }
});
test('a point-blank near-post shot has finite lift after hitting the frame',()=>{
  const m=createMatch(demoInput({seed:'near-frame-87',duration:20})),s=m.state;
  for(const p of s.players)Object.assign(p,{x:74,y:53,vx:0,vy:0,nextDecision:100,nextTouch:10});
  setHolder(s,'0:p10',104.65,37.75);
  Object.assign(playerByKey(s,'0:p10'),{nextDecision:0,nextTouch:0,facing:0});
  s.phase='playing';s.restart=null;s.rules.restartTouch=null;
  advanceMatch(m);
  const frame=m.events.find(e=>e.type==='woodwork');
  assert.ok(frame);
  assert.ok(Math.abs(frame.rebound.vz)<31);
  advanceMatch(m,50);assertWorld(s);
});
test('the keeper holds the near post while a teammate at the byline is still under pressure',()=>{
  const s=createMatch(demoInput()).state;
  for(const p of s.players)Object.assign(p,{x:45,y:34,vx:0,vy:0});
  setHolder(s,'0:p2',4,52);
  const rival=playerByKey(s,'1:p9');
  Object.assign(rival,{x:5,y:53});
  const covered=planTasks(s).get('0:p1').target;
  Object.assign(rival,{x:20,y:53});
  const outlet=planTasks(s).get('0:p1').target;
  assert.ok(covered.x<1.5);
  assert.ok(covered.y>=37&&covered.y<39);
  assert.ok(outlet.x>covered.x+2);
});
