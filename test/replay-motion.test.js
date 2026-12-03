import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {planReplayMotion,poseAt,turn} from '../versus/public/replay-3d/motion.js';
import {publicEvent} from '../versus/v4-stream/codec.js';

const squad=['0:pass','0:finish','1:mark','1:keeper'].map((key,i)=>({key,side:i<2?0:1,role:i===3?'GK':'CM'}));
const frames=[0,1,2,3,4,5].map(t=>({t,b:[80+t,34,0],h:null,p:[
  [75+t,34,t<2?3.1:-3.1,1,0],[84+t,34,0,1,0],[85+t,34.5,3,1,0],[104.5,34,3.1,0,0]]}));
const pass={actor:squad[0].key,time:1.3,position:{x:76.4,y:34},target:{x:87,y:34},loft:true};
const shot={actor:squad[1].key,time:3.3,position:{x:87.4,y:34,z:1.88},target:{x:105,y:36}};
const end={type:'goal',actor:shot.actor,time:3.9,position:{x:105,y:36,z:1.3}};
const clip={kind:'goal',frames,pass,shot,end,head:true,squad};
const raw=readFileSync(new URL('../versus/public/replay-3d/assets/clips.glb',import.meta.url));
const animations=new Set(JSON.parse(raw.toString('utf8',20,20+raw.readUInt32LE(12))).animations.map(a=>a.name));

test('feet follow distance travelled between two stationary packet velocities',()=>{
  const base={t:0,x:0,y:0,facing:0,vx:0,vy:0,speed:0,phase:0,present:true};
  const track=[base,{...base,t:1,x:2,phase:1}];
  const mid=poseAt(track,.25);
  assert.ok(mid.speed>0 && mid.speed<3);
  assert.equal(mid.phase,mid.x/2);
  assert.equal(poseAt(track,1).speed,0);
});

test('header pass, marker and keeper follow one clock in either sampling order',()=>{
  const m=planReplayMotion(clip),markers=m.byActor.get('1:mark');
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
