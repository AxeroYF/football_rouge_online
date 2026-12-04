import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {readGoalFile} from '../versus/v4-host/settled-tactical-review.js';
import {planReplayMotion,poseAt,turn} from '../versus/public/replay-3d/motion.js';
import {publicEvent} from '../versus/v4-stream/codec.js';
import {replayMotionEvent,makeSpatialReplay} from '../versus/public/replay-spatial.js';
import {planReplayBall} from '../versus/public/replay-3d/ball-motion.js';
import {planDribbling} from '../versus/public/replay-3d/dribble.js';
import {calibrateContact,kicks} from '../versus/public/replay-3d/contact-ik.js';
import {Vector3} from '../versus/public/replay-3d/vendor/build/three.module.min.js';

const squad=['0:pass','0:finish','1:mark','1:keeper'].map((key,i)=>({key,side:i<2?0:1,role:i===3?'GK':'CM'}));
const frames=[0,1,2,3,4,5].map(t=>({t,b:[80+t,34,0],h:null,p:[
  [75+t,34,t<2?3.1:-3.1,1,0],[84+t,34,0,1,0],[85+t,34.5,3,1,0],[104.5,34,3.1,0,0]]}));
const pass={actor:squad[0].key,time:1.3,position:{x:76.4,y:34},target:{x:87,y:34},loft:true};
const shot={actor:squad[1].key,time:3.3,position:{x:87.4,y:34,z:1.88},target:{x:105,y:36}};
const end={type:'goal',actor:shot.actor,time:3.9,position:{x:105,y:36,z:1.3}};
const clip={kind:'goal',frames,pass,shot,end,head:true,squad};
const raw=readFileSync(new URL('../versus/public/replay-3d/assets/clips.glb',import.meta.url));
const animations=new Set(JSON.parse(raw.toString('utf8',20,20+raw.readUInt32LE(12))).animations.map(a=>a.name));

test('a pass into either net keeps its recorded release, direction and uninterrupted possession',()=>{
  const source=frames.map(f=>({...f,players:squad.map((p,i)=>({...p,pose:f.p[i]}))}));
  const kick={id:1,time:2,side:0,actor:squad[0].key,type:'pass',position:{x:8,y:34},direction:1};
  const goal={...kick,id:3,time:3,type:'goal',ownGoal:true,sourceShotId:1,position:{x:0,y:34}};
  const clip={eventId:'v4-3'};
  const replay=makeSpatialReplay(clip,source,[kick,goal]);
  assert.equal(replay.shot.type,'pass');assert.equal(replay.shot.target.x,0);
  assert.ok(planReplayMotion(replay).byActor.get(kick.actor).some(e=>e.name.startsWith('pass/')));
  const direct={...goal,ownGoal:false,sourceShotId:undefined};
  assert.ok(makeSpatialReplay(clip,source,[kick,{...kick,id:2,type:'loose'},direct]));
  assert.equal(makeSpatialReplay(clip,source,[kick,{...kick,id:2,type:'interception'},direct]),null);
});

test('penalty woodwork must belong to this kick and precede the next release',()=>{
  const source=frames.map(f=>({...f,players:squad.map((p,i)=>({...p,pose:f.p[i]}))}));
  const shot={id:4,time:2,type:'shot',actor:squad[0].key,side:0,restartType:'penalty',position:{x:94,y:34}};
  const post={...shot,id:6,time:2.4,type:'woodwork',position:{x:105,y:37.7,z:0}};
  source.splice(3,0,{...source[2],t:post.time,b:[105,37.7,0]});
  source[4]={...source[4],b:[101,40,0]};
  const clip={eventId:'v4-4'};
  assert.equal(makeSpatialReplay(clip,source,[shot,post]).end.type,'woodwork');
  assert.equal(makeSpatialReplay(clip,source,[shot,post]).frames.at(-1).t,3);
  assert.equal(makeSpatialReplay(clip,source,[shot,{...post,actor:squad[1].key}]),null);
  assert.equal(makeSpatialReplay(clip,source,[shot,{...shot,id:5,type:'pass'},post]),null);
});

test('the compacted replay supplement only restores an existing matching clip',async t=>{
  const root=await mkdtemp(join(tmpdir(),'v4-recovered-replay-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,'goal-clips.json.gz');
  const fixtureId='v4-cup-1d52a9f7962c07a74900cde5a9c84382-2';
  const inputFingerprint='85be5715a22640c0d5c6791d789d5463cf0d4fc746ecb4c59d99b54c297c5cf8';
  const clip={eventId:'v4-7626',replayTime:6518.4,type:'penaltyKick',frames:[{},{}]};
  async function read(fingerprint,clips){
    const ref={fixtureId,inputFingerprint:fingerprint};
    await writeFile(file,gzipSync(JSON.stringify({version:1,...ref,clips})));
    return readGoalFile(file,ref);
  }
  assert.equal((await read(inputFingerprint,[clip]))[0].spatial.end.type,'woodwork');
  assert.equal((await read('different input',[clip]))[0].spatial,undefined);
  assert.equal((await read(inputFingerprint,[{...clip,replayTime:123}]))[0].spatial,undefined);
  assert.deepEqual(await read(inputFingerprint,[]),[]);
});

test('feet follow distance travelled between two stationary packet velocities',()=>{
  const base={t:0,x:0,y:0,facing:0,vx:0,vy:0,speed:0,phase:0,present:true};
  const track=[base,{...base,t:1,x:2,phase:1}];
  const mid=poseAt(track,.25);
  assert.ok(mid.speed>0 && mid.speed<3);
  assert.equal(mid.phase,mid.x/2);
  assert.equal(poseAt(track,1).speed,0);
});

test('header pass, marker and keeper follow one clock in either sampling order',()=>{
  const m=planReplayMotion({...clip,shot:{...shot,challengers:['1:mark']}}),markers=m.byActor.get('1:mark');
  assert.equal(planReplayMotion(clip).byActor.get('1:mark').length,0);
  assert.equal(markers[0].name,'interfere/idle/000_header_jump');
  assert.equal(m.attention.get('1:mark').length,1);
  assert.equal(m.attention.get(shot.actor).length,1);
  assert.equal(m.byActor.get(shot.actor)[0].part,'head');
  const poses=[1.1,1.6,2.2,3.1].map(t=>m.pose('0:pass',t));
  assert.ok(poses.every((p,i)=>!i||p.phase>=poses[i-1].phase));
  for(const t of [3.1,.1,2.3,1.6])m.pose('0:pass',t);
  assert.deepEqual(m.pose('0:pass',1.1),poses[0]);
  assert.ok(Math.abs(turn(3.1,-3.1))<.1);
  for(const cues of m.byActor.values())for(const c of cues)assert.ok(animations.has(c.name),c.name);
});

test('penalty run-up starts on the spot side of the pre-foul packet and follows recorded keeper choice',()=>{
  const p={...clip,kind:'penalty',pass:null,head:false,shot:{...shot,position:{x:94,y:34}},keeperCommitment:{actor:'1:keeper',sign:-1}};
  const m=planReplayMotion(p);
  const start=m.pose(shot.actor,0);
  assert.ok(start.x>91 && start.x<94);
  assert.deepEqual(m.pose(shot.actor,1).x,start.x);
  const dive=m.byActor.get('1:keeper').at(-1);
  assert.ok(dive.target.y<34);assert.equal(dive.part,null);
  const caught=planReplayMotion({...p,end:{...end,actor:'1:keeper',type:'save'}});
  assert.equal(caught.byActor.get('1:keeper').at(-1).part,'hands');
});

test('red card can retain a removed player and pairs the reaction only for a recorded foul',()=>{
  const sendOff={...end,type:'redCard',actor:'1:mark',time:3,position:{x:88,y:34}};
  const card={...clip,kind:'red',pass:null,shot:sendOff,end:sendOff,
    frames:frames.map(f=>({...f,p:f.p.map((p,i)=>f.t>=3&&i===2?null:p)}))};
  const legacy=planReplayMotion(card);
  assert.ok(legacy.pose('1:mark',4));assert.equal(legacy.byActor.get('0:finish').length,0);
  const foul=planReplayMotion({...card,end:{...sendOff,foulId:19,victim:'0:finish',victimPosition:{x:87.3,y:34}}});
  assert.equal(foul.byActor.get('0:finish').length,1);
  assert.equal(foul.pose('1:mark',4).x,88);
});

test('spectators get measured contact and participant IDs without private duel or keeper information',()=>{
  const e=publicEvent({type:'shot',bodyPart:'head',contact:{point:{x:12,y:34,z:1.926},playerPoint:{x:11.6,y:34},strength:90},
    duel:{candidates:[{key:'1:mark',weight:20}],roll:.1}});
  assert.deepEqual(e.contact,{point:{x:12,y:34,z:1.93},playerPoint:{x:11.6,y:34}});
  assert.deepEqual(e.duel,{candidates:[{key:'1:mark'}]});
  assert.equal(publicEvent({type:'keeperCommitment',direction:1}).direction,undefined);
  assert.equal(Object.hasOwn(publicEvent({type:'pass',contact:{point:{x:1,y:2}}}).contact.point,'z'),false);
});

test('a discontinuity before a foul trims both cameras to the known approach',()=>{
  const foul={...end,type:'redCard',actor:'1:mark',time:3,position:{x:89,y:34},
    foulId:10,victim:'0:finish',victimPosition:{x:88,y:34}};
  const source=frames.map(f=>({...f,p:f.p.map((p,i)=>i===1&&f.t<2?[55,30,0,0,0]:p)}));
  const m=planReplayMotion({...clip,kind:'red',frames:source,pass:null,shot:foul,end:foul});
  assert.equal(m.start,2);assert.equal(m.pose('0:finish',1.5).speed,0);
  assert.equal(m.pose('0:finish',3).x,88);
});

test('a support boot already beside the ball cannot be selected as the striking surface',()=>{
  const marker=kicks.get('shot/walk/010_short_bit_longer');
  assert.deepEqual(marker,[0,.37]);
  for(const name of kicks.keys())assert.ok(animations.has(name),name);
  const boots=[new Vector3(-.35,.13,0),new Vector3(0,.13,0)];
  const legs=boots.map(p=>[{}, {}, {getWorldPosition:v=>v.copy(p)}]);
  const mesh={isSkinnedMesh:true,material:{name:'shoe'},skeleton:{update(){},bones:[{name:'left_ankle'},{name:'right_ankle'}]},
    geometry:{attributes:{position:{count:4},skinWeight:{getComponent:(_,k)=>Number(k===0)},skinIndex:{getComponent:i=>i>>1}}},
    getVertexPosition:(i,v)=>v.copy(boots[i>>1]),localToWorld:v=>v};
  const actor={rig:{updateMatrixWorld(){}},legs,model:{traverse:f=>f(mesh)}};
  const e={part:'shoe',foot:marker[0]};
  calibrateContact(actor,e,boots[1],.135);
  assert.equal(e.plant.foot,0);assert.ok(e.rootOffset.x>.1);
  assert.deepEqual(e.plant.support,boots[1]);
});

test('penalty bystanders hold legal separated positions through the actual kick at either end',()=>{
  for(const dir of [1,-1]){
    const spot={x:dir===1?94:11,y:34};
    const source=frames.map(f=>({...f,p:f.p.map(()=>[spot.x,34,0,0,0])}));
    const kick={...shot,position:spot,target:{x:dir===1?105:0,y:34}};
    const m=planReplayMotion({...clip,kind:'penalty',frames:source,pass:null,shot:kick,head:false});
    for(const actor of ['1:mark','0:pass']){
      const p=m.pose(actor,kick.time);
      assert.ok((spot.x-p.x)*dir>=9.15);
      assert.equal(p.x,m.pose(actor,kick.time-.01).x);
    }
    assert.ok(Math.abs(m.pose('1:mark',1).x-m.pose('0:pass',1).x)>=1);
  }
});

test('loft, carry and stationary penalty seek to the same position and spin',()=>{
  const q={...clip,frames:frames.map(f=>({...f,b:[75+f.t,34,0]}))};
  const m=planReplayMotion(q),ball=planReplayBall(q,m,.135);
  const mid=(q.pass.time+2)/2;
  assert.ok(ball(mid).z>.4);
  assert.equal(ball(q.shot.time).z,q.shot.position.z);
  const strike=ball(q.shot.time);ball(0);assert.deepEqual(ball(q.shot.time),strike);
  const pen={...q,kind:'penalty',pass:null};
  const pk=planReplayBall(pen,planReplayMotion(pen),.135);
  assert.deepEqual(pk(0),pk(shot.time));
  const dribble={...q,pass:null,frames:frames.map(f=>({...f,h:'0:pass'}))};
  const run=planReplayMotion(dribble),carry=planReplayBall(dribble,run,.135);
  assert.deepEqual(carry(-.3),carry(0));
  assert.notEqual(carry(.4).x-run.pose('0:pass',.4).x,carry(.7).x-run.pose('0:pass',.7).x);
});

test('scorer slows and reacts after a goal, with a nearby teammate joining later',()=>{
  const m=planReplayMotion(clip),scorer=m.byActor.get(shot.actor).at(-1);
  assert.match(scorer.name,/celebration/);assert.ok(scorer.time>end.time);
  assert.equal(m.pose(shot.actor,end.time+.6).speed,0);
  const partner=m.byActor.get('0:pass').at(-1);
  assert.match(partner.name,/celebration/);assert.ok(partner.time>scorer.time);
  const miss=planReplayMotion({...clip,end:{...end,type:'out'}});
  assert.ok(![...miss.byActor.values()].flat().some(c=>c.name.startsWith('celebration')));
});

test('pair a cut with the beaten marker only across uninterrupted, close possession',()=>{
  const actor='0:pass',marker='1:mark';
  const replay={...clip,pass:null,shot:{time:2.2,actor},frames:[0,.5,1,1.5,2].map(t=>({t,h:actor})),
    squad:squad.filter(s=>[actor,marker].includes(s.key))};
  function plan({bend=2,x=3,y=1,control}={}){
    return planDribbling({...replay,control},(key,t)=>key===actor?
      {x:3*t,y:Math.max(0,t-1)*bend,facing:0,speed:3}:{x,y,facing:Math.PI,speed:0});
  }
  const successful=m=>m.moves.filter(a=>a.defender);
  const m=plan();
  assert.deepEqual(successful(m).map(a=>a.defender),[marker]);
  assert.ok(m.at(actor,1).pressure>.9&&m.at(actor,1).shield<0);
  assert.equal(plan({y:9}).at(actor,1).pressure,0);
  for(const failed of [plan({bend:0}),plan({x:9}),plan({y:9}),
    plan({control:[{type:'pass',actor,time:.95},{type:'receive',actor,time:1.12}]})]){
    assert.deepEqual(successful(failed),[]);
  }
});

test('first touch opens to the recorded run, with exact ball positions at receipt and release',()=>{
  const receive={actor:'0:finish',time:1,position:{x:85,y:34,z:0}};
  const q={...clip,head:false,pass:{...pass,time:.5,position:{x:85,y:28},target:receive.position},receive,
    frames:frames.map(f=>({...f,h:f.t>=1&&f.t<=3?receive.actor:null}))};
  const m=planReplayMotion(q);
  const trap=m.byActor.get(receive.actor).find(e=>e.time===1);
  assert.equal(trap.name,'trap/walk/000_D000_IB090');
  assert.ok(Math.abs(trap.exitAngle)<.05);
  const ball=planReplayBall(q,m,.135);
  const touch=ball(1);assert.equal(touch.x,85);assert.equal(touch.y,34);
  const settle=ball(1.2);assert.ok(settle.x>85);
  assert.equal(ball(q.shot.time).x,q.shot.position.x);
  assert.deepEqual(ball(1.2),settle);
});

test('directional passes preserve approach facing and choose the opposite boot when mirrored',()=>{
  for(const [degrees,length,loft,expected] of [[45,12,false,'pass/walk/045'],[90,6,false,'pass/walk/090_short'],
    [90,26,true,'highpass/walk/090_long'],[5,26,true,'highpass/walk/000_long']]){
    for(const sign of [-1,1]){
      const angle=sign*degrees*Math.PI/180;
      const kick={...pass,position:{x:76,y:34},target:{x:76+length*Math.cos(angle),y:34+length*Math.sin(angle)},loft};
      const q={...clip,pass:kick,frames:frames.map(f=>({...f,p:f.p.map((p,i)=>i===0?[p[0],p[1],0,1,0]:p)}))};
      const e=planReplayMotion(q).byActor.get(kick.actor)[0];
      assert.equal(e.name,expected);assert.ok(animations.has(e.name));
      if(degrees>5){assert.equal(e.facing,0);assert.equal(e.mirror,sign<0);}
    }
  }
});

test('a slowing side reception selects the deceleration clip; a headed layoff uses the head',()=>{
  const receive={time:1,actor:'0:finish',position:{x:85,y:34}};
  const q={...clip,head:false,receive,pass:{...pass,time:.6,position:{x:85,y:29},target:receive.position,loft:false},
    frames:frames.map(f=>({...f,p:f.p.map((p,i)=>i===1?[f.t===0?82:85,34,0,f.t===0?3:0,0]:p)}))};
  const trap=planReplayMotion(q).byActor.get(receive.actor).find(e=>e.time===1);
  assert.equal(trap.name,'trap/walk/000_D000_IB090_decel_decel');
  const headed={...q,pass:{...q.pass,bodyPart:'head'}};
  const motion=planReplayMotion(headed),e=motion.byActor.get(pass.actor)[0];
  assert.equal(e.name,'pass/idle/nonbase/000_header');assert.equal(e.part,'head');
  assert.ok(planReplayBall(headed,motion,.135)(e.time).z>=1.65);
});

test('running attackers and recorded challengers reach a header at distinct times',()=>{
  const quick=frames.map(f=>({...f,p:f.p.map((p,i)=>[1,2].includes(i)?[74+4*f.t,34+i*.1,0,4,0]:p)}));
  const q={...clip,frames:quick,shot:{...shot,challengers:['1:mark']}};
  const motion=planReplayMotion(q),a=motion.byActor.get(shot.actor)[0],b=motion.byActor.get('1:mark')[0];
  assert.equal(a.name,'pass/sprint/nonbase/000_header_jump');assert.equal(b.name,'interfere/sprint/000_header_jump');
  assert.ok(b.time>a.time);assert.equal(planReplayMotion({...q,shot}).byActor.get('1:mark').length,0);
});

test('keeper catch heights, a saved penalty and its loose rebound use distinct poses and paths',()=>{
  for(const [type,y,z,name] of [['save',34,.2,'000_ground_holdball'],['save',34,1.8,'000_high_holdball'],
    ['parry',36,1,'090_midheight_deflect_far']]){
    const result={...end,type,actor:'1:keeper',position:{x:104,y,z},reboundVelocity:{vx:-6,vy:2}};
    const q={...clip,kind:'penalty',pass:null,head:false,end:result};
    const m=planReplayMotion(q),keeper=m.byActor.get('1:keeper').at(-1),ball=planReplayBall(q,m,.135);
    assert.equal(keeper.name,'deflect/idle/'+name);assert.equal(keeper.hold,type==='save');
    if(type==='parry'){assert.ok(ball(end.time+.05).x<104);assert.ok(ball(end.time+.05).y>36);}
    else assert.deepEqual(ball(end.time+.3),ball(end.time));
  }
});

test('red card reactions use the recorded victim and the side of the approach',()=>{
  const foul={...end,type:'redCard',actor:'1:mark',time:3,foulId:14,victim:'0:finish',victimPosition:{x:87,y:34}};
  for(const [x,y,name] of [[86,34,'idle/000_protectback'],[87,35,'walk/028_D045_sidebump']]){
    const e={...foul,position:{x,y}},source=frames.map(f=>({...f,p:f.p.map((p,i)=>i===2?[x,y,0,0,0]:p)}));
    const m=planReplayMotion({...clip,kind:'red',frames:source,shot:e,end:e,pass:null});
    assert.equal(m.byActor.get(e.victim)[0].name,'trip/trip_t1/'+name);
  }
});

test('turn shots need a measured turn; special techniques require a recorded event',()=>{
  const seq=[0,2.65,2.85,3.1,3.3,3.9,4.5].map(t=>({t,b:[85,34,0],h:null,
    p:frames[0].p.map((p,i)=>i===1?[87,34,t<=2.85?3:t<=3.1?2.4:.3,0,0]:p)}));
  const q={...clip,frames:seq,head:false,pass:null};
  const name=p=>planReplayMotion(p).byActor.get(shot.actor).find(e=>e.part)?.name;
  assert.equal(name(q),'shot/walk/180_turn');
  assert.notEqual(name({...q,frames:seq.map(f=>({...f,p:f.p.map(p=>[p[0],p[1],3,0,0])}))}),'shot/walk/180_turn');
  for(const [head,technique,asset] of [[false,'bicycle','shot/idle/180_bicycle'],[true,'divingHeader','shot/sprint/000_headerdive']]){
    assert.equal(publicEvent({type:'shot',technique}).technique,technique);
    assert.equal(name({...q,head,shot:{...shot,technique}}),asset);assert.ok(animations.has(asset));
  }
  for(const technique of [undefined,'slide']){
    const tackle={type:'tackle',technique,actor:'1:mark',time:1,position:{x:86,y:34}};
    const slides=planReplayMotion({...q,control:[tackle]}).byActor.get(tackle.actor).filter(e=>e.name.startsWith('sliding/'));
    assert.equal(slides.length,technique?1:0);assert.ok(slides.every(e=>animations.has(e.name)));
  }
});

test('a first-time headed layoff survives spectator projection and only animates once',()=>{
  const p='0:pass',r='0:finish';
  const events=[['pass',p],['pass',r],['receive',p],['shot',p],['goal',p]].map(([type,actor],i)=>{
    const position={x:80+i,y:34,z:i===1?1.8:0};
    return replayMotionEvent(publicEvent({id:i+1,time:i+.3,type,actor,side:0,position,
      ...(i===1?{bodyPart:'head',contact:{point:position,playerPoint:position}}:{}),
      ...(type==='goal'?{decisionId:4}:{})}));
  });
  const source=frames.map(f=>({...f,players:squad.map((s,i)=>({...s,pose:f.p[i]}))}));
  const q=makeSpatialReplay({eventId:'v4-5'},source,events);
  assert.equal(q.buildup[0].receive.bodyPart,'head');assert.equal(q.pass.bodyPart,'head');
  const cues=planReplayMotion(q).byActor.get(r).filter(c=>c.time===1.3);
  assert.equal(cues.length,1);assert.equal(cues[0].part,'head');
  const parry={type:'parry',rebound:{vx:-6.231,vy:4.123,private:8}};
  assert.deepEqual(replayMotionEvent(publicEvent(parry)).reboundVelocity,{vx:-6.23,vy:4.12});
  const tackle={type:'tackle',from:p,contactDistance:1.14};
  assert.equal(replayMotionEvent(publicEvent(tackle)).opponent,p);
});

// Receive from the flank, take a diagonal first touch, accelerate near a defender,
// then release sideways. The same knots can be sought from either camera.
function flankReplay(){
  const finisher='0:pass',runner='0:finish';
  const receipt={time:1,actor:runner,position:{x:78,y:32,z:0},type:'receive'};
  const lead={time:.45,actor:finisher,position:{x:78,y:23},target:receipt.position,type:'pass'};
  function travel(t){
    const dt=t-1,acc=Math.max(0,Math.min(1,dt-.45));
    return 1.6*dt+2.1*acc*acc+4.2*Math.max(0,dt-1.45);
  }
  function carrier(t){
    if(t<1)return [78+1.6*(t-1),32,0,1.6,0];
    const d=travel(t)/Math.sqrt(2),v=(1.6+4.2*Math.max(0,Math.min(1,t-1.45)))/Math.sqrt(2);
    return [78+d,32+d,Math.PI/4,v,v];
  }
  const [x,y]=carrier(3.35),target={x:x+5,y:y-5,z:0};
  const cross={actor:runner,time:3.35,position:{x,y,z:0},target,type:'pass'};
  const finish={actor:finisher,time:4,position:target,target:{x:105,y:36},type:'shot'};
  const result={time:4.8,type:'goal',actor:finisher,position:{x:105,y:36,z:.5}};
  const source=Array.from({length:53},(_,i)=>{
    const t=i/10,p=carrier(t),u=Math.min(1,Math.max(0,(t-.45)/.55)),out=Math.min(1,Math.max(0,(t-3.35)/.65));
    const v=Math.min(1,Math.max(0,(t-4)/.8));
    const b=t<1?[78,23+9*u,0]:t<3.35?[p[0]+.2,p[1]+.2,0]:
      t<4?[x+5*out,y-5*out,0]:[target.x+(105-target.x)*v,target.y+(36-target.y)*v,.5*v];
    const f=Math.min(1,Math.max(0,(t-.45)/3.55));
    return {t,b,h:t>=1&&t<3.35?runner:null,p:[[78+(target.x-78)*f,23+(target.y-23)*f,0,2,2],
      p,[p[0]-2.4,p[1]+.8,Math.PI/4,p[3],p[4]],[104,34,3,0,0]]};
  });
  return {kind:'goal',squad,frames:source,buildup:[{pass:lead,receive:receipt}],pass:cross,shot:finish,end:result,head:false,
    control:[lead,receipt,cross,finish]};
}

test('a diagonal reception joins a close acceleration and mirrored running pass on one possession',()=>{
  const q=flankReplay(),m=planReplayMotion(q),cues=m.byActor.get(q.pass.actor);
  const find=name=>cues.find(e=>e.name===name);
  const receipt=find('trap/walk/000_D045_IB090'),push=find('ballcontrol/walk/000_accel_close'),pass=find('pass/sprint/090');
  assert.ok(receipt&&push&&pass);assert.ok(receipt.time+.2<push.time&&push.time+.2<pass.time);
  assert.ok(pass.mirror);assert.equal(receipt.part,'shoe');assert.equal(pass.part,'shoe');
  const ball=planReplayBall(q,m,.135);
  for(const e of [q.pass,q.buildup[0].receive,q.pass]){
    const p=ball(e.time);assert.equal(p.x,e.position.x);assert.equal(p.y,e.position.y);
  }
});

test('a fast lateral finish requires space for the approach; a low diving catch requires a save',()=>{
  const q=flankReplay(),key=q.shot.actor;
  function motion(speed){
    const run=q.frames.map(f=>({...f,p:f.p.map((p,i)=>i===0?[91,32+(f.t-4)*speed,Math.PI/2,0,speed]:p)}));
    return planReplayMotion({...q,pass:null,buildup:[],control:[],frames:run,
      shot:{...q.shot,position:{x:91,y:32,z:0}},end:{...q.end,position:{x:105,y:32,z:.4}}});
  }
  for(const [speed,expected] of [[0,'shot/walk/010_short'],[2,'shot/walk/090_2step'],[5,'shot/sprint/090_2step']]){
    const e=motion(speed).byActor.get(key).find(e=>e.part==='shoe');
    assert.equal(e.name,expected);if(speed)assert.equal(e.mirror,true);
  }
  for(const y of [32,36])for(const type of ['save','parry']){
    const end={...q.end,type,actor:'1:keeper',position:{x:104,y,z:.25}};
    const e=planReplayMotion({...q,kind:'penalty',buildup:[],pass:null,end}).byActor.get(end.actor).at(-1);
    assert.equal(e.hold,type==='save');
    assert.equal(e.name,type==='save'?'deflect/idle/090_ground_holdball_close':'deflect/idle/090_ground_deflect_far');
    if(type==='save')assert.equal(e.mirror,y<34);
  }
});

test('running and standing ground passes follow the signed outgoing lane',()=>{
  const q=flankReplay();
  for(const [speed,degrees,expected] of [[5,45,'pass/sprint/045'],[5,90,'pass/sprint/090'],[0,90,'pass/idle/090']]){
    for(const sign of [-1,1]){
      const angle=degrees*sign*Math.PI/180,pos={x:84,y:34};
      const pass={...q.pass,position:pos,target:{x:84+8*Math.cos(angle),y:34+8*Math.sin(angle)}};
      const source=q.frames.map(f=>({...f,p:f.p.map((p,i)=>i===1?[84+(f.t-pass.time)*speed,34,0,speed,0]:p)}));
      const e=planReplayMotion({...q,buildup:[],frames:source,pass}).byActor.get(pass.actor).find(e=>e.time===pass.time);
      assert.equal(e.name,expected);assert.equal(e.mirror,sign<0);assert.equal(e.facing,0);
      assert.ok(kicks.has(e.name)&&animations.has(e.name));
    }
  }
});

test('braking clips follow the bend of an uninterrupted carry',()=>{
  const q=flankReplay(),actor=q.pass.actor;
  for(const bend of [0,.85,-.85]){
    const sample=(key,t)=>{
      const u=Math.max(0,Math.min(1,(t-1.65)/.52)),facing=bend*u,speed=5.8-3.9*u;
      // Integrate the prescribed velocity to provide consistent approach and exit positions.
      let x=0,y=0;
      for(let i=0;i<50;i++){
        const z=Math.max(0,Math.min(1,(t*(i+.5)/50-1.65)/.52));
        x+=(5.8-3.9*z)*Math.cos(bend*z)*t/50;y+=(5.8-3.9*z)*Math.sin(bend*z)*t/50;
      }
      return key===actor?{x,y,facing,speed}:{x:-10,y:30,facing:0,speed:0};
    };
    const steps=planDribbling(q,sample).moves.filter(e=>e.name.startsWith('ballcontrol/sprint/'));
    assert.equal(steps.length,1);assert.equal(steps[0].mirror,bend<0);
    assert.equal(steps[0].name,bend?'ballcontrol/sprint/045_decel':'ballcontrol/sprint/000_decel');
  }
});

test('off-ball launches use recorded facing and mirror all four sectors without moving the track',()=>{
  for(const degrees of [45,90,135,179])for(const sign of [-1,1]){
    const heading=sign*degrees*Math.PI/180,vx=3*Math.cos(heading),vy=3*Math.sin(heading);
    const source=frames.map(f=>({...f,b:[80,34,0],p:f.p.map((p,i)=>i===0?
      [80+f.t*vx/2,34+f.t*vy/2,f.t?heading:0,f.t?vx:0,f.t?vy:0]:p)}));
    const q={...clip,head:false,pass:null,control:[],frames:source};
    const m=planReplayMotion(q),starts=m.byActor.get('0:pass').filter(e=>e.name.startsWith('movement/idle/'));
    assert.equal(starts.length,1);const [e]=starts;
    assert.equal(e.name,'movement/idle/'+(degrees===179?'180':String(degrees).padStart(3,'0'))+'_accel');
    assert.equal(e.mirror,sign<0);assert.equal(e.facing,0);assert.ok(animations.has(e.name));
    assert.equal(m.pose('0:pass',1).x,source[1].p[0][0]);
    for(const blocked of [
      {...q,frames:source.map((f,i)=>i===0?{...f,h:'0:pass'}:f)},
      {...q,control:[{type:'receive',actor:'0:pass',time:.5}]},
      {...q,frames:source.map((f,i)=>i===1?{...f,p:f.p.map((p,j)=>j===0?null:p)}:f)},
      {...q,kind:'penalty'}]){
      assert.ok(!planReplayMotion(blocked).byActor.get('0:pass').some(e=>e.name.startsWith('movement/idle/')));
    }
  }
});

test('adjacent braking intervals in one off-ball turn produce one cut on the stronger interval',()=>{
  const v=[[9,0],[4.5,4.5],[0,3.6]],xy=[[80,30],[86,32],[88,36]];
  const source=frames.map(f=>{
    const k=Math.min(2,f.t);
    return {...f,b:[85,34,0],p:f.p.map((p,i)=>i===0?[...xy[k],Math.atan2(v[k][1],v[k][0]),...v[k]]:p)};
  });
  const q={...clip,head:false,pass:null,frames:source};
  const cuts=planReplayMotion(q).byActor.get('0:pass').filter(e=>e.name.includes('newangles/'));
  assert.equal(cuts.length,1);assert.equal(cuts[0].time,1.5);
  assert.equal(cuts[0].name,'movement/sprint/newangles/D000_to_D045_decel');
  assert.equal(cuts[0].mirror,false);assert.ok(animations.has(cuts[0].name));
});

test('walking backpasses retain the approach angle, signed kick and measured contact',()=>{
  for(const sign of [-1,1]){
    const angle=135*sign*Math.PI/180,origin={x:78,y:34,z:0};
    const framesIn=frames.map(f=>({...f,p:f.p.map((p,i)=>i===0?[78+2*(f.t-1.3),34,0,2,0]:p)}));
    const kick={...pass,loft:false,position:origin,target:{x:78+7*Math.cos(angle),y:34+7*Math.sin(angle)}};
    const q={...clip,frames:framesIn,pass:kick};
    const m=planReplayMotion(q),action=m.byActor.get(kick.actor).find(e=>e.time===kick.time);
    assert.equal(action.name,'pass/walk/135');assert.equal(action.facing,0);assert.equal(action.mirror,sign<0);
    assert.ok(kicks.has(action.name)&&animations.has(action.name));
    const b=planReplayBall(q,m,.135)(kick.time);assert.equal(b.x,origin.x);assert.equal(b.y,origin.y);
    const loft=planReplayMotion({...q,pass:{...kick,loft:true}});
    assert.notEqual(loft.byActor.get(kick.actor).find(e=>e.time===kick.time).name,action.name);
  }
});

function pressingReplay(){
  const shot={type:'shot',actor:'0:finish',side:0,time:2,position:{x:85,y:34,z:0},target:{x:105,y:34},challengers:['1:mark']};
  const source=Array.from({length:31},(_,i)=>{
    const t=i/10,u=t-2,runner=[84.8+u,34,0,1,0];
    return {t,b:[runner[0]+.2,34,0],h:t<2?shot.actor:null,p:[
      [74,30,0,0,0],runner,[83.9+3*u-u*u,34.35,0,3-2*u,0],[104,34,Math.PI,0,0]]};
  });
  return {kind:'goal',head:false,squad,frames:source,control:[],shot,end:{type:'goal',time:2.8,actor:shot.actor,position:{x:105,y:34,z:.7}}};
}

test('a low rear challenge needs both a named opponent and a reachable ball',()=>{
  const q=pressingReplay(),name='interfere/walk/000_decel_side_behind';
  const reaches=q=>planReplayMotion(q).byActor.get('1:mark').filter(e=>e.name===name);
  assert.equal(reaches(q).length,1);assert.equal(reaches(q)[0].part,null);assert.ok(animations.has(name));
  for(const shot of [{...q.shot,challengers:[]},{...q.shot,position:{x:87,y:34,z:0}},
    {...q.shot,position:{x:85,y:34,z:1.4}}])assert.deepEqual(reaches({...q,shot}),[]);
  const tackle={actor:'1:mark',type:'tackle',opponent:'0:finish',gap:.97,time:2,position:q.shot.position};
  const later={...q,shot:{...q.shot,time:2.5,challengers:[]}};
  assert.equal(reaches({...later,control:[tackle]})[0].part,'shoe');
  for(const change of [{opponent:undefined},{opponent:'1:keeper'},{gap:1.8},{technique:'slide'}])
    assert.deepEqual(reaches({...later,control:[{...tackle,...change}]}),[]);
});

test('small-angle shots use the recorded approach, signed swing and ordinary foot-shot context',()=>{
  for(const speed of [.45,5])for(const sign of [-1,1]){
    const q=pressingReplay(),a=sign*Math.PI/6;
    q.frames=q.frames.map(f=>({...f,p:f.p.map((p,i)=>i===1?
      [85+(f.t-2)*speed*Math.cos(a),34+(f.t-2)*speed*Math.sin(a),a,speed*Math.cos(a),speed*Math.sin(a)]:p)}));
    const strike=q=>planReplayMotion(q).byActor.get(q.shot.actor).find(e=>e.time===q.shot.time);
    const e=strike(q);assert.equal(e.name,speed<1?'shot/idle/020':'shot/sprint/030');
    assert.equal(e.mirror,sign>0);assert.ok(kicks.has(e.name)&&animations.has(e.name));
    assert.notEqual(strike({...q,kind:'penalty'}).name,e.name);
    assert.equal(strike({...q,head:true}).part,'head');
  }
});

test('the wide-inlet first touch and a walking medium cross-field pass retain their measured contacts',()=>{
  const q=flankReplay(),pair=q.buildup[0],who=pair.receive.actor;
  pair.pass={...pair.pass,position:{x:83,y:27,z:0}};
  const plan=planReplayMotion(q),e=plan.byActor.get(who).find(e=>e.time===pair.receive.time);
  assert.equal(e.name,'trap/walk/000_D045_IB135');assert.ok(animations.has(e.name));
  assert.equal(planReplayBall(q,plan,.135)(e.time).x,pair.receive.position.x);
  const target={x:78,y:54},release={...q.pass,position:{x:78,y:34},target,loft:false};
  const frames=q.frames.map(f=>({...f,p:f.p.map((p,i)=>i===1?[78+(f.t-release.time)*2,34,0,2,0]:p)}));
  function passAt(target,loft=false){
    const take=planReplayMotion({...q,buildup:[],frames,pass:{...release,target,loft}});
    return take.byActor.get(who).find(e=>e.time===release.time);
  }
  assert.equal(passAt(target).name,'pass/walk/090');assert.equal(passAt({x:78,y:14}).mirror,true);
  assert.equal(passAt({x:78,y:44}).name,'pass/walk/090_short');assert.notEqual(passAt(target,true).name,'pass/walk/090');
});

test('a walking stop needs uninterrupted ownership and confirmation in two recorded poses',()=>{
  const q=pressingReplay(),actor=q.shot.actor;
  const source=[0,.5,1,1.5,2,2.5,3].map((t,i)=>{
    const p=q.frames[5*i],x=[80,81,82,82.45,82.5,82.5,82.5][i],vx=[2,2,1.8,.4,.2,0,0][i];
    return {...p,h:t<2.5?actor:null,p:p.p.map((v,j)=>j===1?[x,34,0,vx,0]:v)};
  });
  const stops=(frames,control=[])=>planReplayMotion({...q,frames,control,shot:{...q.shot,time:2.5}})
    .dribble.moves.filter(m=>m.name==='ballcontrol/walk/000_decel_decel');
  assert.equal(stops(source).length,1);
  assert.equal(stops(source,[{type:'pass',actor,time:1.2},{type:'receive',actor,time:1.45}]).length,0);
  assert.equal(stops(source.map(f=>({...f,p:f.p.map((p,j)=>j===1?[p[0],34,0,2,0]:p)}))).length,0);
});
