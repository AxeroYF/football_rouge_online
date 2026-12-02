import test from 'node:test';
import assert from 'node:assert/strict';
import {demoInput} from '../versus/v4/fixtures.js';
import {createMatch,advanceMatch,awardRestart} from '../versus/v4/engine.js';
import {planCoordination} from '../versus/v4/coordination.js';
import {planTasks,actionCandidates,movePlayers} from '../versus/v4/tasks.js';
import {foulProfile} from '../versus/v4/rules.js';
import {playerByKey,coordinates} from '../versus/v4/world.js';
import {captainModifiers} from '../versus/v4/captaincy.js';
import {passIntentBonus} from '../versus/v4/execution.js';
import {controlPlan,noteCarry} from '../versus/v4/tempo.js';

function dutyScene(period=1,instructions={}){
  const input=demoInput({home:'balanced',away:'balanced'});
  input.teams[0].instructions={marking:'zonal',...instructions};
  const s=createMatch(input).state;s.clock.period=period;s.coordination=[{},{}];s.transition=null;
  const {worldPoint,localPoint}=coordinates(s);
  const place=(key,x,y)=>{
    const p=playerByKey(s,key);Object.assign(p,worldPoint({x,y},0),{vx:0,vy:0,control:null});return p;
  };
  for(const p of s.players)place(p.key,85,56);
  const hold=(key,x,y)=>{
    const p=place(key,x,y);s.ball={x:p.x,y:p.y,z:0,vx:0,vy:0,holder:key,mode:'held',flight:null};s.lastOwner=p.side;
  };
  const duty=(key,value)=>{playerByKey(s,key).dutyPlans={normal:value};};
  const task=key=>planTasks(s).get(key);
  const point=key=>localPoint(task(key).target,0);
  return {s,place,hold,duty,task,point};
}

for(const period of [1,2])test('a byline winger reassesses a stationary carry and turns infield without an outlet, half '+period,()=>{
  const {s,place,hold,duty,point}=dutyScene(period);
  const key='0:p9',winger=playerByKey(s,key);
  for(const p of s.players)place(p.key,25,38);
  hold(key,96,4);duty(key,'bylineWinger');
  const carry=()=>actionCandidates(s,winger).find(candidate=>candidate.type==='carry').utility;
  const moving=carry();
  noteCarry(s,winger);s.time+=4.8;
  // Normal progress on either axis starts a fresh observation.
  place(key,96,6);Object.assign(s.ball,{x:winger.x,y:winger.y});
  assert.equal(carry(),moving);
  assert.deepEqual(point(key),{x:101,y:6});
  noteCarry(s,winger);
  place(key,101,4);Object.assign(s.ball,{x:winger.x,y:winger.y});noteCarry(s,winger);
  const before=carry();s.time+=2.4;
  assert.ok(Math.abs(carry()-before)<1e-8);
  s.time+=3;
  assert.ok(carry()<before-2.9);
  assert.deepEqual(point(key),{x:101,y:4});
  noteCarry(s,winger);
  assert.deepEqual(point(key),{x:98,y:9});
  hold(key,101,4);
  assert.equal(carry(),before);
  assert.deepEqual(point(key),{x:101,y:4});
});

for(const period of [1,2])test('a striker prepares an open close-range finish after a real touch, half '+period,()=>{
  const {s,place,hold,duty}=dutyScene(period);
  for(const p of s.players)place(p.key,51,60);
  hold('0:p10',93,34);place('1:p1',104,37);
  const striker=playerByKey(s,'0:p10');
  striker.facing=period===1?0:Math.PI;
  const prep=()=>controlPlan(s,striker,3).duration;
  const shotBias=()=>actionCandidates(s,striker).find(c=>c.type==='shot').tacticalBias;
  const ordinary=prep(),defaultShot=shotBias();
  duty(striker.key,'advancedForward');
  assert.ok(prep()>=.55&&prep()<ordinary);const prepared=prep();
  assert.ok(shotBias()>defaultShot+.4);
  striker.facing+=Math.PI;assert.ok(prep()>prepared);
  hold(striker.key,77,34);const distanceBias=shotBias();duty(striker.key,null);
  assert.ok(Math.abs(distanceBias-shotBias()-.15)<1e-6);
});

test('a second pivot can cover a fullback while the anchor stays and the playmaker is available',()=>{
  const {s,place,hold,duty,task}=dutyScene(1,{overlap:true,route:'left'});
  const pivot=place('0:p6',43,30),partner=place('0:p7',41,20);
  partner.role='DM';duty(pivot.key,'anchor');duty(partner.key,'deepLyingPlaymaker');
  hold('0:p9',59,10);
  const groups=planCoordination(s)[0];
  assert.equal(groups.overlap.cover,partner.key);
  assert.ok(groups.restDefense.includes(pivot.key));assert.equal(task(pivot.key).type,'hold');
  hold('0:p11',63,54);
  assert.ok(planCoordination(s)[0].support.includes(partner.key));
});

for(const period of [1,2])test('central runners have distinct markers before a final pass and through its flight, half '+period,()=>{
  const {s,place,hold}=dutyScene(period);
  const keeper=place('0:p1',3,34),cb=place('0:p3',11,32),mid=place('0:p6',15,39);
  const runner=place('1:p9',13,32),late=place('1:p10',16,40);
  const carrier=place('1:p8',32,34);hold(carrier.key,32,34);
  const planned=planCoordination(s);s.coordination=planned;
  assert.ok(planned[0].centralMarks.some(m=>m.runner===runner.key&&m.marker===cb.key));
  assert.ok(planned[0].centralMarks.some(m=>m.runner===late.key&&m.marker===mid.key));
  const point=coordinates(s).worldPoint({x:14,y:41},0);
  s.ball={...s.ball,mode:'flight',holder:null,flight:{kind:'pass',trajectory:'ground',side:1,
    from:carrier.key,to:late.key,start:{x:carrier.x,y:carrier.y},target:point,receivePoint:point}};
  const tasks=planTasks(s);
  assert.equal(tasks.get(cb.key).targetPlayer,runner.key);assert.equal(tasks.get(mid.key).targetPlayer,late.key);
  assert.equal(tasks.get(keeper.key).type,'keeper');
});

for(const period of [1,2])test('cover shades the stepping centre-back, retains a separate runner and respects the offside line, half '+period,()=>{
  const setup=(options={})=>{
    const scene=dutyScene(period,options);
    scene.hold('1:p10',38,34);scene.place('0:p3',33,31);scene.place('0:p4',36,35);
    scene.duty('0:p3','stopper');scene.duty('0:p4','coverDefender');
    return scene;
  };
  const scene=setup();
  const first=scene.point('0:p4');
  assert.deepEqual(scene.task('0:p4').partners,['0:p3']);
  scene.place('0:p3',33,43);
  assert.ok(scene.point('0:p4').y>first.y+3);
  scene.place('0:p1',4,34);scene.place('0:p4',19,35);
  scene.place('1:p9',21,33);scene.place('1:p11',12,34);
  assert.equal(scene.task('0:p4').targetPlayer,'1:p9');
  scene.place('0:p5',21,34);
  assert.deepEqual(scene.task('0:p4').partners,['0:p3']);
  const line=setup({lineStrategy:'offside'});
  const depth=line.point('0:p4').x;
  line.duty('0:p4',null);assert.equal(line.point('0:p4').x,depth);
  const marked=setup({marking:'man'});
  marked.place('1:p9',34,38);
  const t=marked.task('0:p4');
  assert.equal(t.targetPlayer,'1:p9');assert.equal(t.type,'mark');
  marked.duty('0:p4',null);assert.deepEqual(t.target,marked.task('0:p4').target);
});

test('wingers use their designated lane on the ball and a far-side winger still attacks the back post',()=>{
  const {s,place,hold,duty,point}=dutyScene();
  hold('0:p9',73,10);
  duty('0:p9','bylineWinger');const wide=point('0:p9');
  duty('0:p9','insideForward');assert.ok(point('0:p9').y>wide.y+4);
  place('0:p11',72,53);hold('0:p9',80,9);
  const post=point('0:p11');
  duty('0:p11','bylineWinger');assert.deepEqual(point('0:p11'),post);
  place('0:p10',76,32);duty('0:p10','advancedForward');
  assert.ok(point('0:p10').x<=78,'striker remains available behind a wide carrier');
  assert.equal(s.players.find(p=>p.key==='0:p11').role,'RW');
});

test('a marked target can offer a direct outlet and a short layoff; a playmaker prefers progression',()=>{
  const {s,hold,place,duty}=dutyScene();
  hold('0:p7',31,34);place('1:p5',32,34);place('0:p10',74,34);
  const carrier=playerByKey(s,'0:p7');
  const targetBall=()=>actionCandidates(s,carrier).some(c=>c.intent==='targetBall'&&c.to==='0:p10');
  assert.equal(targetBall(),false);duty('0:p10','targetForward');assert.equal(targetBall(),true);
  const t=s.input.teams[0].tactics;
  const bias=(d,x,pressure=3)=>passIntentBonus(t,carrier,carrier,{x,y:34},{x:55,y:34},pressure,d);
  assert.ok(bias('targetForward',50)>bias('targetForward',50,10));
  for(const d of ['ballPlayingDefender','deepLyingPlaymaker','advancedPlaymaker'])assert.ok(bias(d,65)>bias(d,50));
  hold('0:p7',55,34);place('1:p5',82,57);duty('0:p10',null);
  const feed=()=>actionCandidates(s,carrier).find(c=>c.to==='0:p10'&&!c.trajectory);
  const open=feed();duty('0:p10','advancedForward');
  assert.ok(open.onside&&open.margin>0&&feed().utility>open.utility);
  place('0:p10',92,34);const offside=feed();
  duty('0:p10',null);assert.ok(!offside.onside);assert.equal(feed().utility,offside.utility);
});

test('anchor yields a routine press to a nearby midfielder, inverted fullback keeps the inside job',()=>{
  const {s,hold,place,duty,task}=dutyScene(1,{overlap:true,route:'left'});
  hold('1:p10',38,34);place('0:p6',36,34);place('0:p7',38,38);
  assert.equal(planCoordination(s)[0].press.presser,'0:p6');
  duty('0:p6','anchor');assert.equal(planCoordination(s)[0].press.presser,'0:p7');
  place('0:p6',15,34);place('0:p7',20,38);hold('1:p10',16,34);
  assert.equal(planCoordination(s)[0].press.presser,'0:p6');
  hold('0:p9',58,12);duty('0:p2','invertedFullback');
  assert.equal(planCoordination(s)[0].overlap,null);
  assert.equal(task('0:p2').type,'hold');
});

function heldMatch(instructions={}){
  const input=demoInput({home:'balanced',away:'balanced',duration:180});input.teams[1].instructions=instructions;
  const m=createMatch(input),s=m.state,p=playerByKey(s,'0:p7');Object.assign(p,{x:45,y:34,vx:0,vy:0,nextDecision:1e6});
  s.ball={mode:'held',holder:p.key,x:p.x,y:p.y,z:0,vx:0,vy:0,flight:null};s.lastOwner=0;s.transition=null;s.lastPass=null;return m;
}
test('specific pressing triggers wait for the actual zone or a recent opponent back pass',()=>{
  const m=heldMatch({press:.95,pressTrigger:'ownHalf'}),s=m.state;
  assert.equal(planCoordination(s)[1].press,null);
  s.players.find(p=>p.key===s.ball.holder).x=70;s.ball.x=70;assert.ok(planCoordination(s)[1].press);
  const n=heldMatch({press:.95,pressTrigger:'backPass'});assert.equal(planCoordination(n.state)[1].press,null);
  n.state.lastPass={side:0,at:0,backward:true};assert.ok(planCoordination(n.state)[1].press);
  n.state.time=5;assert.equal(planCoordination(n.state)[1].press,null);
});
test('screen-first pressing maintains a goal-side gap instead of using the close-down target',()=>{
  const a=heldMatch({press:.95,pressAssignment:'closeDown'}),b=heldMatch({press:.95,pressAssignment:'screen'});
  for(const m of [a,b]){m.state.players.find(p=>p.key===m.state.ball.holder).x=70;m.state.ball.x=70;}
  const ga=planCoordination(a.state),gb=planCoordination(b.state),ka=ga[1].press.presser,kb=gb[1].press.presser;
  const ta=planTasks(a.state,ga).get(ka),tb=planTasks(b.state,gb).get(kb);
  assert.equal(ta.target.x,70);assert.equal(tb.target.x,73);
});
test('near/far corners produce different actual lofted targets, and crossing skill changes execution error',()=>{
  const kick=(routine,crossing)=>{
    const input=demoInput({duration:180});input.teams[0].instructions={setPieceRoutine:routine};for(const p of input.teams[0].players)p.attributes.crossing=crossing;
    const m=createMatch(input);awardRestart(m,'corner',0,{x:104.9,y:.1},'test');
    for(let i=0;i<300&&!m.events.some(e=>e.type==='pass'&&e.restartType==='corner');i++)advanceMatch(m);
    const e=m.events.find(e=>e.type==='pass'&&e.restartType==='corner');assert.equal(e.trajectory,'loft');assert.equal(e.intent,'cross');return e;
  };
  const near=kick('near',90),far=kick('far',90),poor=kick('far',40);
  assert.ok(near.target.y<far.target.y);assert.ok(poor.execution.errorRange>far.execution.errorRange);assert.ok(far.execution.skill>poor.execution.skill);
});
test('discipline affects contact-foul risk and agility affects a physical change of direction',()=>{
  const s=heldMatch().state,carrier=playerByKey(s,'0:p7'),defender=playerByKey(s,'1:p7');
  defender.attributes.discipline=40;const low=foulProfile(s,defender,carrier).probability;defender.attributes.discipline=90;assert.ok(foulProfile(s,defender,carrier).probability<low);
  const run=agility=>{const m=heldMatch(),s=m.state,p=playerByKey(s,'0:p7');p.attributes.agility=agility;const tasks=planTasks(s);tasks.set(p.key,{type:'run',target:{x:p.x+10,y:p.y},reason:'test',partners:[]});const x=p.x;movePlayers(s,tasks);return playerByKey(s,p.key).x-x;};
  assert.ok(run(90)>run(40));
});
test('vision can reveal a distant pass, while a departed captain loses the locked leadership effect',()=>{
  const m=heldMatch(),s=m.state,p=playerByKey(s,'0:p7'),receiver=playerByKey(s,'0:p10');Object.assign(p,{x:30,y:34});s.ball.x=30;Object.assign(receiver,{x:77.5,y:34});
  p.attributes.vision=40;assert.ok(!actionCandidates(s,p).some(c=>c.to===receiver.key));p.attributes.vision=95;assert.ok(actionCandidates(s,p).some(c=>c.to===receiver.key));
  const input=demoInput();input.teams[0].captainId='p7';input.teams[0].captainPlans={level:{stage:{},foulMultiplier:.9,cardMultiplier:.9,directRedMultiplier:.9}};
  const a=createMatch(input).state;assert.equal(captainModifiers(a,0).foulMultiplier,.9);playerByKey(a,'0:p7').active=false;assert.equal(captainModifiers(a,0).foulMultiplier,1);
});

test('maximum finishing retains physical execution variation and still improves accuracy over lower skill',()=>{
  const kick=finishing=>{
    const input=demoInput({duration:180,seed:'execution-floor'});
    for(const p of input.teams[0].players){p.attributes.finishing=finishing;p.attributes.longShots=finishing;}
    const m=createMatch(input);awardRestart(m,'penalty',0,{x:94,y:34},'test');
    for(let i=0;i<300&&!m.events.some(e=>e.type==='shot');i++)advanceMatch(m);
    return m.events.find(e=>e.type==='shot');
  };
  const elite=kick(100),ordinary=kick(70);
  assert.ok(elite.execution.errorRange>=.3);assert.notEqual(elite.execution.deviation,0);
  assert.ok(elite.execution.errorRange<ordinary.execution.errorRange);
});

test('goalkeeper possession recruits staggered midfield outlets from an advanced real-style formation',()=>{
  const input=demoInput();for(const p of input.teams[0].players)if(['CM','DM'].includes(p.role))p.anchor.x+=15;
  const s=createMatch(input).state,gk=playerByKey(s,'0:p1');Object.assign(gk,{x:5,y:34});
  s.ball={mode:'held',holder:gk.key,x:5,y:34,z:0,vx:0,vy:0,flight:null};s.lastOwner=0;s.transition=null;
  const groups=planCoordination(s),tasks=planTasks(s,groups),outlets=groups[0].support.map(key=>tasks.get(key));
  assert.equal(outlets.length,2);assert.ok(outlets.every(task=>task.type==='support'&&task.target.x>=15&&task.target.x<=45));
  assert.ok(Math.abs(outlets[0].target.x-outlets[1].target.x)>=8);assert.ok((outlets[0].target.y-34)*(outlets[1].target.y-34)<0);
});

test('a moving receiver is led according to flight time; stationary receivers keep their actual location',()=>{
  const s=heldMatch().state,p=playerByKey(s,'0:p7'),receiver=playerByKey(s,'0:p10');Object.assign(p,{x:30,y:34});s.ball.x=30;
  Object.assign(receiver,{x:55,y:34,vx:6,vy:0});
  const running=actionCandidates(s,p).find(c=>c.to===receiver.key&&c.trajectory!=='loft');assert.ok(running.target.x>59);assert.ok(running.leadSeconds>.9);
  receiver.vx=0;const stopped=actionCandidates(s,p).find(c=>c.to===receiver.key&&c.trajectory!=='loft');assert.equal(stopped.target.x,55);assert.equal(stopped.target.y,34);
  receiver.vx=-6;const approaching=actionCandidates(s,p).find(c=>c.to===receiver.key&&c.trajectory!=='loft');
  const flight=Math.hypot(approaching.target.x-p.x,approaching.target.y-p.y)/(22+p.attributes.passing*.035);
  assert.ok(Math.abs(flight-approaching.leadSeconds)<1e-9);assert.ok(approaching.leadSeconds<25/(22+p.attributes.passing*.035));
});

test('a receiver brakes into the arrival point without teleporting or oscillating through it at full speed',()=>{
  const s=heldMatch().state,p=playerByKey(s,'0:p7');Object.assign(p,{x:30,y:34,vx:7,vy:0});
  for(const q of s.players)if(q.key!==p.key){q.x=90;q.y=60;}
  const tasks=planTasks(s);tasks.set(p.key,{type:'receive',target:{x:36,y:34},reason:'test',partners:[]});
  for(let i=0;i<15;i++){const before=playerByKey(s,p.key).x;movePlayers(s,tasks);assert.ok(Math.abs(playerByKey(s,p.key).x-before)<1.6);}
  const arrived=playerByKey(s,p.key);assert.ok(Math.abs(arrived.x-36)<.5);assert.ok(Math.hypot(arrived.vx,arrived.vy)<1);
});

test('keeper tracks a released shot after the reflex delay, without anticipating its future destination',()=>{
  const s=heldMatch().state,keeper=playerByKey(s,'1:p1');s.time=10;keeper.attributes.reflexes=90;
  s.ball={mode:'flight',holder:null,x:85,y:30,z:0,vx:28,vy:4,flight:{kind:'shot',side:0,startedAt:10,from:'0:p10',to:null,target:{x:105,y:32.857},endsAt:11}};
  const before=planTasks(s).get(keeper.key),position={x:keeper.x,y:keeper.y};s.time=10.2;
  const after=planTasks(s).get(keeper.key);assert.notEqual(before.target.y,after.target.y);assert.match(after.reason,/反应时间/);
  assert.deepEqual({x:keeper.x,y:keeper.y},position);
});
for(const period of [1,2])test('goalkeeper and back line hand over the striker and protect the far post, half '+period,()=>{
  const {s,place,hold,duty,task,point}=dutyScene(period,{lineHeight:.8,press:.9});
  place('0:p1',9,34);place('0:p3',37,31);place('0:p4',35,45);
  hold('1:p10',19,38);
  const line=point('0:p1').x;
  duty('0:p1','ballPlayingGoalkeeper');assert.equal(point('0:p1').x,line);
  duty('0:p1','sweeperKeeper');
  const plans=()=>planCoordination(s)[0],job=plans().keeperDefense;
  assert.equal(job.kind,'contain');assert.equal(plans().press,null);
  assert.deepEqual(task('0:p1').partners,[job.cover]);assert.deepEqual(task(job.cover).partners,['0:p1']);
  assert.ok(point(job.cover).x<point('0:p1').x&&point('0:p1').x>line+4);
  place('0:p3',17,38);
  assert.equal(plans().keeperDefense,undefined);assert.ok(point('0:p1').x<6);
  place('0:p3',36,34);hold('1:p10',17,45);place('1:p11',9,28);place('0:p4',9,26);
  const team=plans();assert.equal(team.keeperDefense.kind,'contain');
  assert.equal(team.farPost.runner,'1:p11');assert.notEqual(team.farPost.marker,team.keeperDefense.cover);
  assert.equal(task(team.farPost.marker).targetPlayer,'1:p11');
});

for(const period of [1,2])test('sweeper meets the pass only when first to the path, half '+period,()=>{
  const {s,place,hold,duty}=dutyScene(period,{press:.9,lineHeight:.8});
  const c=coordinates(s),reset=()=>{hold('1:p10',33,34);const dest=c.worldPoint({x:4,y:34},0);
    s.ball={...s.ball,holder:null,mode:'flight',vx:-16*c.direction(0),vy:0,flight:{kind:'pass',trajectory:'ground',side:1,from:'1:p10',to:'1:p9',start:{x:s.ball.x,y:s.ball.y},target:dest,receivePoint:dest,endsAt:s.time+1.82}};
    place('1:p10',40,34);place('1:p9',22,45);
  };
  reset();place('0:p1',12,34);place('0:p3',32,44);place('0:p4',35,47);
  duty('0:p1','sweeperKeeper');const read=()=>planCoordination(s)[0].keeperDefense;
  assert.equal(read().kind,'intercept');assert.ok(c.localPoint(read().target,0).x>12);
  place('0:p3',27,34);assert.equal(read(),undefined);
  place('0:p3',32,44);place('1:p9',24,34);assert.equal(read(),undefined);
  reset();s.ball.flight.kind='shot';assert.equal(read(),undefined);
});

for(const period of [1,2])test('line keeper offers a shallow angle and the passer avoids aiming through goal, half '+period,()=>{
  const {s,place,hold,point}=dutyScene(period);
  hold('0:p3',18,34);place('0:p1',4,34);
  const carrier=playerByKey(s,'0:p3');
  const back=()=>actionCandidates(s,carrier).find(c=>c.to==='0:p1');
  const dangerous=back().utility,offer=point('0:p1');
  assert.ok(offer.x<=6&&Math.abs(offer.y-34)>3.66);
  place('0:p1',4,42);
  assert.ok(back().utility>dangerous+2);
  hold('1:p10',18,34);
  assert.ok(Math.abs(point('0:p1').y-34)<1);
});

test('build-up keeper changes the winning outlet with the team plan and offers a safe return',()=>{
  const {s,place,hold,duty,point}=dutyScene(1,{directness:.3});
  hold('0:p1',6,34);place('0:p3',19,24);place('0:p10',63,35);place('0:p9',58,40);place('1:p1',102,34);
  duty('0:p1','ballPlayingGoalkeeper');
  const g=playerByKey(s,'0:p1'),choice=()=>actionCandidates(s,g)[0];
  assert.equal(choice().to,'0:p3');
  // The locked inputs are immutable. Compare the same geometry with a direct plan.
  const direct=structuredClone(s);direct.input.teams[0].tactics.directness=.8;
  const long=actionCandidates(direct,playerByKey(direct,g.key))[0];assert.equal(long.intent,'targetBall');
  hold('0:p3',24,24);assert.ok(point('0:p1').x>8);
  place('1:p9',25,26);const back=()=>actionCandidates(s,playerByKey(s,'0:p3')).find(x=>x.to===g.key);
  const available=back().utility;duty(g.key,null);assert.ok(available>back().utility+.5);
});

test('goal kicks resolve the chosen distance with the actual short or long passing skill',()=>{
  function kick(direct,short,long){
    const input=demoInput({home:'balanced'}),team=input.teams[0];
    team.instructions={directness:direct?.86:.26};
    Object.assign(team.players[0],{dutyPlans:{normal:'ballPlayingGoalkeeper'}});
    Object.assign(team.players[0].attributes,{shortPassing:short,longPassing:long,goalkeeperKicking:75});
    const m=createMatch(input);
    for(const p of m.state.players.filter(p=>p.side===1))Object.assign(p,{x:90,y:55});
    Object.assign(playerByKey(m.state,'1:p9'),{x:32,y:34});
    Object.assign(playerByKey(m.state,'0:p10'),{x:62,y:34});
    Object.assign(playerByKey(m.state,'0:p7'),{x:59,y:38});
    awardRestart(m,'goalKick',0,{x:5.5,y:34},'test');m.state.restart.until=0;
    advanceMatch(m,1);return m.events.find(e=>e.type==='pass'&&e.restartType==='goalKick');
  }
  const short1=kick(false,35,88),short2=kick(false,90,88);
  assert.ok(short1.execution.distance<25);assert.ok(short1.execution.errorRange>short2.execution.errorRange);
  const long1=kick(true,88,35),long2=kick(true,88,90);
  assert.equal(long1.intent,'targetBall');assert.ok(long1.execution.distance>40);
  assert.ok(long1.execution.errorRange>long2.execution.errorRange);assert.equal(long1.offside,null);
});

test('keeper reach follows the ball across the area and uses foot reach on a teammate kick',()=>{
  function contact(x,side){
    const m=createMatch(demoInput({home:'press'})),s=m.state;
    for(const p of s.players)Object.assign(p,{x:55,y:52,vx:0,vy:0});
    const g=playerByKey(s,'0:p1');Object.assign(g,{x:16.4,y:34,dutyPlans:{normal:'sweeperKeeper'}});
    s.ball={x,y:32,z:0,vx:0,vy:17,mode:'flight',holder:null,flight:{kind:'pass',side,trajectory:'ground',
      from:side+':p8',to:side+':p9',startedAt:s.time,endsAt:s.time+1,start:{x,y:32},target:{x,y:49},receivePoint:{x,y:49}}};
    s.rules.offside=null;s.rules.restartTouch=null;m.events.length=0;
    advanceMatch(m,1);
    return m.events.find(e=>e.actor===g.key&&e.contact);
  }
  assert.equal(contact(17.9,1),undefined);
  assert.ok(contact(15,1)?.control.keeper);
  assert.equal(contact(15,0),undefined);
});

test('score plans switch the goalkeeper duty even when the formation stays fixed',()=>{
  const input=demoInput(),plans={normal:'ballPlayingGoalkeeper',leading:null,trailing:'sweeperKeeper'};
  input.teams[0].players[0].dutyPlans=plans;
  const m=createMatch(input),s=m.state;
  for(const [goals,expected] of [[0,'normal'],[1,'leading'],[-1,'trailing'],[0,'normal']]){
    s.score=goals<0?[0,1]:[goals,0];advanceMatch(m,1);
    assert.equal(s.activePlans[0],expected);
    assert.equal(playerByKey(s,'0:p1').dutyPlans[s.activePlans[0]],plans[expected]);
  }
});
