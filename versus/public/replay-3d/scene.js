import {chooseMatchKits, numberInk} from '../club-kits.js';
import * as T from './vendor/build/three.module.min.js';
import {GLTFLoader} from './vendor/examples/jsm/loaders/GLTFLoader.js';
import {clone} from './vendor/examples/jsm/utils/SkeletonUtils.js';
import {sculpt,kitTexture,doubleStride,isHalfStride} from './model.js';

import {planReplayMotion,smooth,turn} from './motion.js?v=6508e4b8e322';
import {kicks,applyContact,calibrateContact,measureApproach,contactPhase,replayLegs,keeperPalms} from './contact-ik.js?v=05c47af958a0';

import {planReplayBall} from './ball-motion.js?v=715e9b8c6059';

const assetUrl=name=>new URL('./assets/'+name+'.glb',import.meta.url);
async function load(name,signal){
  const response=await fetch(assetUrl(name),{signal});
  if(!response.ok)throw new Error('无法加载回放模型');
  return new GLTFLoader().parseAsync(await response.arrayBuffer(),'');
}
export async function createReplayScene(host,q,signal,onAngleChange,matchKits=chooseMatchKits()){
 const [clips,body]=await Promise.all([load('clips',signal),load('tpose_sculpted',signal)]);
 signal.throwIfAborted();
 const isSave=['save','parry'].includes(q.end.type),isCard=q.kind==='red';
 const isGoal=['goal','shootoutGoal'].includes(q.end.type);
const low=clone(clips.scene);
sculpt(clips,body);
const W=host.clientWidth||640,H=host.clientHeight||360,scene=new T.Scene(),cam=new T.PerspectiveCamera(33,W/H,.15,240);
scene.background=new T.Color(0x9cb5c2);scene.fog=new T.FogExp2(0xc0cfd2,.006);
const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5)); renderer.setSize(W,H,false); host.prepend(renderer.domElement);
scene.add(new T.HemisphereLight(0xfff9e9,0xb0c3a7,1.85));
const sun=new T.DirectionalLight(0xfff0d0,2);sun.position.set(-22,45,17);scene.add(sun);
const V=(x,y,z)=>new T.Vector3(x,y,z),mix=T.MathUtils.lerp,clamp=T.MathUtils.clamp;
function box(x,y,z,w,h,d,color,map){
 const mat=new T.MeshStandardMaterial({color,map:map||null,roughness:.94});
 const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),mat);mesh.position.set(x,y,z);scene.add(mesh);return mesh;
}
function canvasTex(w,h,paint){const c=document.createElement('canvas');c.width=w;c.height=h;paint(c.getContext('2d'),w,h);const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4;return t;}
let seed=538,rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
const turf=canvasTex(1024,512,(c,w,h)=>{
 c.fillStyle='#578c58';c.fillRect(0,0,w,h);
 for(let i=0;i<20;i++){c.fillStyle=i%2?'#66985d':'#619157';c.fillRect(i*w/20,0,w/20+.5,h);}
 for(let i=0;i<90000;i++){c.fillStyle=rand()>.45?'rgba(25,67,39,.065)':'rgba(235,238,186,.065)';c.fillRect(rand()*w,rand()*h,1+rand()*1.3,.65);}
});
const field=new T.Mesh(new T.PlaneGeometry(120,83),new T.MeshStandardMaterial({map:turf,roughness:1}));field.rotation.x=-Math.PI/2;field.position.x=-52.5;scene.add(field);
function lines(points,col=0xefefdf,opacity=1){const g=new T.BufferGeometry().setFromPoints(points);scene.add(new T.Line(g,new T.LineBasicMaterial({color:col,transparent:opacity<1,opacity})));}
function white(x1,z1,x2,z2){const dx=x2-x1,dz=z2-z1;const m=box((x1+x2)/2,.012,(z1+z2)/2,Math.hypot(dx,dz),.018,.125,0xf0f1dd);m.rotation.y=-Math.atan2(dz,dx);}
for(const x of [0,-105]){const dir=x===0?-1:1;white(x,-34,x,34);
 for(const [d,r] of [[16.5,20.16],[5.5,9.16]]){white(x,-r,x+dir*d,-r);white(x,r,x+dir*d,r);white(x+dir*d,-r,x+dir*d,r);}
}
white(0,-34,-105,-34);white(0,34,-105,34);white(-52.5,-34,-52.5,34);
for(const [cx,r,arc] of [[-11,9.15,true],[-52.5,9.15,false]]){let prev;for(let i=0;i<=100;i++){const a=i*Math.PI/50,x=cx+r*Math.cos(a),z=r*Math.sin(a);if(prev&&(!arc||x<=-16.5&&prev[0]<=-16.5))white(prev[0],prev[1],x,z);prev=[x,z];}}
for(const z of [-3.66,3.66]){box(0,1.22,z,.12,2.44,.12,0xffffff);box(.98,2.43,z,1.96,.04,.04,0xc9d4cd);box(1.98,1.2,z,.045,2.4,.045,0xb8c9bb);}
box(0,2.44,0,.12,.12,7.44,0xffffff);
for(let i=0;i<=38;i++){const z=-3.66+i*7.32/38;lines([V(0,2.44,z),V(1.98,2.4,z),V(2,0,z)],0xd4e0dc,.56);}
for(let i=0;i<=13;i++){let y=2.4*i/13;lines([V(2,y,-3.66),V(2,y,3.66)],0xe0e7dc,.6);for(const z of [-3.66,3.66])lines([V(0,y,z),V(2,y,z)],0xe0e7dc,.48);}
for(let i=0;i<12;i++)lines([V(i/6,2.43,-3.66),V(i/6,2.43,3.66)],0xe0e7dc,.4);
const ad=canvasTex(1024,80,(g,w,h)=>{g.fillStyle='#143536';g.fillRect(0,0,w,h);g.fillStyle='#dafa85';g.font='italic 700 35px Arial';for(let i=0;i<3;i++)g.fillText('YFFM1   /   REPLAY',18+i*341,53,300);});
for(let x=-100;x<=0;x+=20)box(x,.62,-36,19.9,1.24,.18,'white',ad);
for(let z=-31;z<=31;z+=14)box(4,.64,z,.16,1.28,13.9,'white',ad);
function shadow(){
 const material=new T.MeshBasicMaterial({map:shade,transparent:true,depthWrite:false});
 const m=new T.Mesh(new T.PlaneGeometry(2.1,1.24),material);m.rotation.x=-Math.PI/2;scene.add(m);return m;
}
const shade=canvasTex(64,64,(g,w,h)=>{let grad=g.createRadialGradient(32,32,0,32,32,32);grad.addColorStop(0,'rgba(10,30,27,.49)');grad.addColorStop(.45,'rgba(10,30,27,.29)');grad.addColorStop(1,'rgba(10,30,27,0)');g.fillStyle=grad;g.fillRect(0,0,w,h);});
const radius=.135;
const ball=new T.Mesh(new T.IcosahedronGeometry(radius,2),new T.MeshStandardMaterial({vertexColors:true,roughness:.53}));
const a=ball.geometry.attributes.position,colors=[];for(let i=0;i<a.count;i+=3){let color=new T.Color((Math.floor(i/3)*7%19)<4?0x152637:0xfff9e4);for(let j=0;j<3;j++)colors.push(color.r,color.g,color.b);}
ball.geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));scene.add(ball);const ballShade=shadow();
const D=q.shot.target.x>50?1:-1;
const point=(x,y,h=0)=>V(D===1?x-105:-x,h,(y-34)*D);
const clipsBy=new Map(clips.animations.map(c=>[c.name,c]));
for(const c of clips.animations)for(const t of c.tracks)if(t.name==='player.position')for(let i=0;i<t.values.length;i+=3)t.values[i]=t.values[i+1]=0;
const motion=planReplayMotion(q);
const idle=clipsBy.get('movement/idle/000_idlelevel1');
function cycle(name){
 const clip=clipsBy.get(name);return isHalfStride(clip)?doubleStride(clip):clip;
}
const gaits={walk:cycle('movement/walk/045'),carry:cycle('ballcontrol/walk/000'),
 run:cycle('movement/sprint/000_idlelevel1'),side:cycle('movement/walk/090_left_decel'),back:cycle('movement/walk/135_decel')};
gaits.close=cycle('ballcontrol/walk/000_close');
gaits.push=cycle('ballcontrol/sprint/000');
gaits.tightRun=cycle('ballcontrol/sprint/000_close');
const mirrors=new Map();
function mirrored(clip){
 if(mirrors.has(clip))return mirrors.get(clip);
 const mirror=clip.clone();mirror.name+='#mirror';
 for(const track of mirror.tracks){
   track.name=track.name.replace(/^(left_|right_)/,side=>side==='left_'?'right_':'left_');
   const stride=track.getValueSize();
   if(stride===4)for(let j=0;j<track.values.length;j+=4){track.values[j+1]*=-1;track.values[j+2]*=-1;}
   if(stride===3)for(let j=0;j<track.values.length;j+=3)track.values[j]*=-1;
 }
 mirrors.set(clip,mirror);return mirror;
}
gaits.mirrorSide=mirrored(gaits.side);
const heroes=new Set([q.pass?.actor,q.shot.actor,q.end.actor]);for(const s of q.squad)if(s.role==='GK')heroes.add(s.key);
const actors=q.squad.map((s,i)=>{
 const model=clone(heroes.has(s.key)?clips.scene:low);
 const gk=s.role==='GK';
 const design=gk?matchKits[s.side].keeper:matchKits[s.side];
 const {shirt,shorts,socks}=design;
 model.traverse(o=>{if(!o.isMesh)return;o.frustumCulled=false;const n=o.material.name;if(['kit','hands'].includes(n)){o.material=o.material.clone();o.material.color.set(0xffffff);o.material.map=kitTexture(shirt,shorts,socks,gk?'#dbf4db':'#a97962',String(s.number),numberInk(shirt),design);o.material.roughness=.9;}});
 const rig=new T.Group();rig.add(model);scene.add(rig);const mixer=new T.AnimationMixer(model);
 return {rig,mixer,model,shadow:shadow(),s,i,head:model.getObjectByName('neck'),chest:model.getObjectByName('middle'),
   legs:replayLegs(model),palms:gk&&q.end.type==='save'&&q.end.actor===s.key?keeperPalms(model):null,
   playing:new Map(),cues:motion.byActor.get(s.key)};
});
const phases=new Map(),cues=[];
for(const actor of actors)for(const e of actor.cues){
 e.clip=e.mirror?mirrored(clipsBy.get(e.name)):clipsBy.get(e.name);
 const strike=e.part==='shoe'&&kicks.get(e.name);
 if(strike){e.foot=e.mirror?1-strike[0]:strike[0];e.contactFraction=strike[1];}
 else if(e.part){
   const key=e.clip.name+'/'+e.part;
   if(!phases.has(key))phases.set(key,contactPhase(actor,e.clip,e.part,e.contactFraction));
   e.contactFraction=phases.get(key);
 }
 cues.push(e);
}
let calibrating=null;
const start=motion.start,fin=q.end.time+(isGoal?1.95:isCard?1:.58),startClose=Math.max(start,q.shot.time-1.15);
const duration1=(fin-start)/.70,duration2=(q.end.time+(isCard?1:.58)-startClose)/.32,total=duration1+duration2;
function sample(t){let n=q.frames.findIndex(f=>f.t>t);if(n<0)n=q.frames.length;const a=q.frames[Math.max(0,n-1)],b=q.frames[Math.min(n,q.frames.length-1)];return [a,b,clamp((t-a.t)/(b.t-a.t||1),0,1)];}
const sampleBallState=planReplayBall(q,motion,radius);
function sampleBall(t){const p=sampleBallState(t);return point(p.x,p.y,p.z);}
const byKey=k=>q.squad.find(s=>s.key===k)?.name||'';
const hud=document.createElement('div');
hud.className='replay-3d-caption';
const names=document.createElement('b'),angle=document.createElement('span');
names.textContent=isCard?byKey(q.end.actor)+' 红牌':[q.pass && byKey(q.pass.actor)+(q.pass.loft?' 长传':' 传球'),
 byKey(q.shot.actor)+(q.kind==='penalty'?' 点球':q.shot.type==='pass'?' 传球':q.head?' 头球':' 射门'),
 q.end.ownGoal&&byKey(q.end.actor)+' 乌龙',q.end.type==='woodwork'&&'击中门框',isSave && byKey(q.end.actor)+' 扑救'].filter(Boolean).join('　→　');
const cardMarker=isCard?box(0,2.7,0,.28,.40,.055,0xec293e):null;
if(cardMarker){const p=point(q.end.position.x,q.end.position.y,2.65);cardMarker.position.copy(p);}
hud.append(names,angle);host.append(hud);

function sampleFrame(sec){
 const close=sec>=duration1,t=close?startClose+(sec-duration1)*.32:start+sec*.70;
 const [a,b,u]=sample(t),ballState=sampleBallState(t),pb=point(ballState.x,ballState.y,ballState.z);
 let gathered=null;
 if(cardMarker)cardMarker.visible=t>=q.end.time;
 for(const pl of actors){
   if(calibrating && calibrating.actor!==pl.s.key)continue;
   const p=motion.pose(pl.s.key,t);
   pl.rig.visible=pl.shadow.visible=Boolean(p);if(!p)continue;
   pl.rig.position.copy(point(p.x,p.y));
   // Three caches the last sampled value. Undo procedural IK before a repeated seek.
   if(pl.beforeIK)for(const [bone,rotation] of pl.beforeIK)bone.quaternion.copy(rotation);
   pl.beforeIK=null;
   let facing=p.facing;
   const ballX=D===1?pb.x+105:-pb.x,ballY=34+pb.z*D;
   const distanceToBall=Math.hypot(ballX-p.x,ballY-p.y);
   const tracking=pl.s.role==='GK'||(a.h && a.h!==pl.s.key && !a.h.startsWith(pl.s.side+':'));
   let focus=tracking?(1-smooth(4,13,distanceToBall))*(1-smooth(2.5,5.5,p.speed)):0;
   for(const watch of motion.attention.get(pl.s.key)){
     const anticipation=smooth(watch.from,watch.from+.24,t)*(1-smooth(watch.to-.2,watch.to,t));
     focus=Math.max(focus,anticipation*(1-.6*smooth(2,6,p.speed)));
   }
   const watch=distanceToBall>.6&&t<=q.end.time?
     turn(facing,Math.atan2(ballY-p.y,ballX-p.x))*focus:0;
   facing+=watch*(pl.s.role==='GK'?.58:.24);
   const active=[];
   for(const e of pl.cues){
     let local=t-e.time+e.contactFraction*e.clip.duration;
     const gathering=e.hold&&t>=e.time;
     if(gathering)local=Math.min(local,e.clip.duration-.001);
     if(local<0||local>=e.clip.duration)continue;
     const retained=e.from==null?1:smooth(e.from,e.from+.12,t)*(1-smooth(e.to-.12,e.to,t));
     const weight=retained*smooth(0,Math.min(.14,e.clip.duration*.25),local)*
       (gathering?1:smooth(0,Math.min(.19,e.clip.duration*.3),e.clip.duration-local));
     if(e.facing!=null||e.target){
       const direction=e.facing??Math.atan2(e.target.y-p.y,e.target.x-p.x)+e.yawOffset;
       // Actual positions coincide at some contacts. Use the approach direction then.
       if(e.facing!=null||Math.hypot(e.target.x-p.x,e.target.y-p.y)>.12)facing+=turn(facing,direction)*weight;
     }
     active.push({e,local,weight});
   }
   pl.rig.rotation.y=Math.atan2(D*Math.cos(facing),D*Math.sin(facing));
   const pending=new Map();
   function layer(clip,weight,time){
     if(weight<=.0001)return;
     const prior=pending.get(clip);
     pending.set(clip,{weight:weight+(prior?.weight??0),time:prior&&prior.weight>weight?prior.time:time});
   }
   const sum=active.reduce((n,c)=>n+c.weight,0),base=1-Math.min(1,sum);
   const last=motion.tracks.get(pl.s.key).at(-1);
   const speed=p.speed*(1-smooth(last.t,last.t+.32,t));
   const moving=smooth(.12,1.35,speed),fast=smooth(4.3,7.1,speed);
   const slip=turn(facing,Math.atan2(p.vy,p.vx));
   const sideways=smooth(.5,1.35,Math.abs(slip))*(1-fast);
   const carry=motion.dribble.at(pl.s.key,t),tight=carry?.pressure??0;
   const walk=carry?gaits.carry:gaits.walk,run=carry?gaits.push:gaits.run;
   const side=Math.abs(slip)>2.25?gaits.back:slip>0?gaits.side:gaits.mirrorSide;
   const phase=(p.phase+pl.i*.137)%1;
   layer(idle,base*(1-moving),((t*.65+pl.i*.21)%idle.duration+idle.duration)%idle.duration);
   for(const [clip,w] of [[walk,(1-fast)*(1-sideways)*(1-tight)],[gaits.close,(1-fast)*(1-sideways)*tight],
      [side,(1-fast)*sideways],[run,fast*(1-tight)],[gaits.tightRun,fast*tight]]){
     layer(clip,base*moving*w,phase*clip.duration);
   }
   for(const {e,weight,local} of active)layer(e.clip,weight/Math.max(1,sum),local);
   for(const clip of pl.playing.keys())if(!pending.has(clip))pl.mixer.clipAction(clip).stop();
   for(const [clip,{time,weight}] of pending){
     const action=pl.mixer.clipAction(clip);action.play().setEffectiveWeight(weight);action.time=time;
   }
   if(pl.lookPose){
     for(const [bone,original] of pl.lookPose)bone.quaternion.copy(original);
     pl.lookPose=null;
   }
   pl.playing=pending;pl.mixer.update(0);
   const glance=clamp(watch,-1.1,1.1)*base;
   if(glance&&pl.head&&pl.chest){
     pl.lookPose=[[pl.head,pl.head.quaternion.clone()],[pl.chest,pl.chest.quaternion.clone()]];
     pl.chest.rotateZ(-glance*.25);pl.head.rotateZ(-glance*.5);
   }
   if(calibrating?.actor===pl.s.key)calibrateContact(pl,calibrating,pb,radius);
   for(const {e,weight} of active){
     if(!e.part)continue;
     const window=t<e.time?.25:.32;
     if(e.plant&&!pl.beforeIK)pl.beforeIK=pl.legs.flat().map(bone=>[bone,bone.quaternion.clone()]);
     applyContact(pl,e,weight*(1-smooth(0,window,Math.abs(t-e.time))));
   }
   for(const e of pl.cues){
     if(!e.approachOffset)continue;
     const envelope=1-smooth(0,t<e.time?.72:.61,Math.abs(t-e.time));
     pl.rig.position.addScaledVector(e.approachOffset,envelope);
   }
   if(calibrating?.actor===pl.s.key)measureApproach(pl,calibrating,pb,radius);
   if(pl.palms&&t>q.end.time){
     const [left,right]=pl.palms.map(({bone,point})=>bone.localToWorld(point.clone()));
     gathered=left.lerp(right,.5);
   }
   if(cardMarker&&pl.s.key===q.end.actor){
     cardMarker.position.copy(pl.rig.position);cardMarker.position.y=2.65;
   }
   pl.shadow.position.set(pl.rig.position.x-.18,.035,pl.rig.position.z-.14);
 }
 if(gathered)pb.lerp(gathered,smooth(0,.16,t-q.end.time));
 ball.position.copy(pb);ball.rotation.set(D*ballState.rx,0,D*ballState.rz);ballShade.position.set(pb.x,.04,pb.z);
 ballShade.scale.setScalar(.25+.06*pb.y);ballShade.material.opacity=1/(1+.45*pb.y);
 const shot=point(q.shot.position.x,q.shot.position.y),result=point(q.end.position.x,q.end.position.y);
 const aim=V(0,0,0);for(let k=-3;k<=3;k++)aim.add(sampleBall(t+k*.10));aim.multiplyScalar(1/7);
 if(close){
   const blend=clamp((t-q.shot.time+.10)/.65,0,1),ease=blend*blend*(3-2*blend);
   const target=shot.clone().lerp(result,ease*.82);target.y=1.05;
   cam.fov=31;cam.position.copy(target).add(V(6.8,4.4,11.5));cam.lookAt(target);
 }else{
   const goalWeight=.28*clamp((t-q.shot.time+3)/3,0,1);
   aim.x=mix(aim.x,-10,goalWeight);aim.z*=1-goalWeight*.78;aim.y=.5;
   if(isCard)aim.lerp(result,clamp((t-q.end.time+3)/3,0,1));
   if(isGoal&&t>q.end.time){
     const scorer=motion.pose(q.shot.actor,t);
     if(scorer)aim.lerp(point(scorer.x,scorer.y,.85),smooth(q.end.time,q.end.time+1,t)*.85);
   }
   cam.fov=35;cam.position.copy(aim).add(V(-10,14,25));cam.lookAt(aim);
 }
 cam.updateProjectionMatrix();if(!calibrating)renderer.render(scene,cam);
 const label=close?'近景慢放　0.32×':'转播机位　0.70×';
 if(angle.textContent!==label){
   angle.textContent=label;
   onAngleChange?.(label,names.textContent);
 }
}

function fit(){
  const w=host.clientWidth,h=host.clientHeight;
  if(w&&h){renderer.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();}
}
const resize=new ResizeObserver(fit);resize.observe(host);
function dispose(){
  resize.disconnect();
  const geometry=new Set(), materials=new Set(),textures=new Set(),skeletons=new Set();
  for(const tree of [scene,clips.scene,body.scene,low])tree.traverse(o=>{
    if(o.geometry)geometry.add(o.geometry);
    if(o.skeleton)skeletons.add(o.skeleton);
    for(const m of Array.isArray(o.material)?o.material:[o.material])if(m){
      materials.add(m);
      for(const value of Object.values(m))if(value?.isTexture)textures.add(value);
    }
  });
  for(const actor of actors){actor.mixer.stopAllAction();actor.mixer.uncacheRoot(actor.model);}
  for(const item of [...geometry,...materials,...textures,...skeletons])item.dispose();
  for(const t of textures)t.source?.data?.close?.();
  renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();hud.remove();
}
try {
  for(const e of cues.filter(c=>c.part)){calibrating=e;sampleFrame((e.time-start)/.70);}
  calibrating=null;
  sampleFrame(0);
} catch(error){dispose();throw error;}
return {duration:total,paint:sampleFrame,dispose};
}
