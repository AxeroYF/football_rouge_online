import * as T from './vendor/build/three.module.min.js';

// Two-bone reach in world space, retaining the animated knee bend and ankle orientation.
const v=()=>new T.Vector3();
function aimBone(bone,from,to){
  const parent=bone.parent.getWorldQuaternion(new T.Quaternion());
  const rotation=new T.Quaternion().setFromUnitVectors(from.normalize(),to.normalize());
  bone.quaternion.premultiply(parent.clone().invert().multiply(rotation).multiply(parent));
  bone.updateWorldMatrix(false,true);
}
function reach(leg,target){
  const [thigh,knee,ankle]=leg;
  const a=thigh.getWorldPosition(v()),b=knee.getWorldPosition(v()),c=ankle.getWorldPosition(v());
  const ankleRotation=ankle.getWorldQuaternion(new T.Quaternion());
  const upper=a.distanceTo(b),lower=b.distanceTo(c),axis=target.clone().sub(a);
  if(axis.lengthSq()<1e-6||Math.min(upper,lower)<.01)return;
  const length=T.MathUtils.clamp(axis.length(),Math.abs(upper-lower)+.001,upper+lower-.001);
  axis.normalize();
  const bend=b.clone().sub(a);bend.addScaledVector(axis,-bend.dot(axis));
  if(bend.lengthSq()<1e-7)return;
  const along=(upper*upper-lower*lower+length*length)/(2*length);
  const newKnee=axis.clone().multiplyScalar(along).addScaledVector(bend.normalize(),Math.sqrt(Math.max(0,upper*upper-along*along)));
  aimBone(thigh,b.clone().sub(a),newKnee);
  knee.getWorldPosition(b);ankle.getWorldPosition(c);
  aimBone(knee,c.sub(b),target.clone().sub(b));
  ankle.quaternion.copy(knee.getWorldQuaternion(new T.Quaternion()).invert().multiply(ankleRotation));
}
export function replayLegs(model){
  return ['left','right'].map(side=>['thigh','knee','ankle'].map(name=>model.getObjectByName(side+'_'+name)));
}
// Contact on the authored swing, measured from the ankle tracks in clips.glb.
// Leg indices match replayLegs. Receipts keep their separate trap calibration.
export const kicks=new Map([
  ['shot/walk/010_short_bit_longer',[0,.37]],['shot/walk/010_short',[0,.27]],
  ['shot/sprint/010_close',[0,.28]],['pass/sprint/000',[0,.41]],['pass/walk/000',[0,.41]],
  ['pass/idle/000',[1,.39]],['pass/walk/000_short',[1,.32]],
  ['highpass/walk/000',[1,.26]],['highpass/walk/000_long',[1,.60]],
  ['pass/walk/045',[0,.46]],['pass/walk/090_short',[1,.36]],
  ['highpass/walk/090_long',[0,.33]],['shot/walk/180_turn',[0,.30]],['shot/idle/180_bicycle',[0,.52]],
  ['pass/idle/090',[0,.55]],['pass/sprint/045',[0,.46]],['pass/sprint/090',[0,.44]],['pass/walk/135',[0,.30]],
  ['shot/walk/090_2step',[0,.36]],['shot/sprint/090_2step',[0,.32]],
  ['pass/walk/090',[0,.38]],['shot/idle/020',[0,.35]],['shot/sprint/030',[0,.28]]
]);
// Bind each palm centre to its forearm once, then sample both animated palms on any seek.
export function keeperPalms(model){
  let palms=null;
  model.updateMatrixWorld(true);
  model.traverse(mesh=>{
    if(!mesh.isSkinnedMesh||mesh.material.name!=='hands')return;
    const {skinIndex,skinWeight,position}=mesh.geometry.attributes;
    const bones=['left_elbow','right_elbow'].map(n=>model.getObjectByName(n));
    if(!bones.every(Boolean))return;
    const sums=[v(),v()],counts=[0,0],point=v();
    mesh.skeleton.update();
    for(let i=0;i<position.count;i++){
      let k=0;
      for(let j=1;j<4;j++)if(skinWeight.getComponent(i,j)>skinWeight.getComponent(i,k))k=j;
      const side=bones.indexOf(mesh.skeleton.bones[skinIndex.getComponent(i,k)]);
      if(side<0)continue;
      mesh.getVertexPosition(i,point);
      sums[side].add(bones[side].worldToLocal(mesh.localToWorld(point)));counts[side]++;
    }
    if(counts.every(Boolean))palms=bones.map((bone,i)=>({bone,point:sums[i].divideScalar(counts[i])}));
  });
  return palms;
}
// Refine the authored contact marker on the actual skeleton within its strike window.
export function contactPhase(actor,clip,part,mark){
  const nodes=({shoe:actor.legs.map(l=>l[2]),head:[actor.model.getObjectByName('neck')],
    hands:['left_elbow','right_elbow'].map(n=>actor.model.getObjectByName(n))})[part];
  if(!nodes?.every(Boolean))return mark;
  const action=actor.mixer.clipAction(clip);
  action.reset().play();let best=mark,score=-Infinity;
  for(let i=-4;i<=4;i++){
    const fraction=mark+i*.028;
    action.time=clip.duration*fraction;actor.mixer.update(0);
    const points=nodes.map(n=>n.getWorldPosition(v()));
    const extension=part==='head'?points[0].y:Math.max(...points.map(p=>part==='shoe'?p.z:Math.hypot(p.x,p.z)));
    const value=extension-.003*Math.abs(i);
    if(value>score){score=value;best=fraction;}
  }
  action.stop();return best;
}
function surfaceGap(actor,event,ball,radius){
  // SkinnedMesh refreshes its inverse bind matrix in updateMatrixWorld.
  // Calibration runs before rendering, including on the first camera pass.
  actor.rig.updateMatrixWorld(true);
  const material={shoe:'shoe',head:'skin',hands:'hands',chest:'kit',knee:'kit'}[event.part];
  let best=null,dist=Infinity;
  const vertex=v();
  actor.model.traverse(mesh=>{
    if(!mesh.isSkinnedMesh || mesh.material.name!==material)return;
    mesh.skeleton.update();
    const side=event.foot===0?'left_':'right_';
    const {skinIndex,skinWeight}=mesh.geometry.attributes;
    for(let i=0;i<mesh.geometry.attributes.position.count;i+=2){
      if(event.foot!=null){
        let strongest=0;
        for(let k=1;k<4;k++)if(skinWeight.getComponent(i,k)>skinWeight.getComponent(i,strongest))strongest=k;
        if(!mesh.skeleton.bones[skinIndex.getComponent(i,strongest)].name.startsWith(side))continue;
      }
      mesh.getVertexPosition(i,vertex);mesh.localToWorld(vertex);
      if(event.part==='head'&&vertex.y<(event.name==='shot/sprint/000_headerdive'?.75:1.45))continue;
      const d=vertex.distanceTo(ball);
      if(d<dist){best=vertex.clone();dist=d;}
    }
  });
  if(!best)return null;
  const delta=ball.clone().sub(best).multiplyScalar(Math.max(0,dist-radius*.86)/Math.max(.001,dist));
  return {best,delta};
}
export function calibrateContact(actor,event,ball,radius){
  const hit=surfaceGap(actor,event,ball,radius);if(!hit)return;
  const {best,delta}=hit;
  if(event.part!=='shoe'||event.name==='shot/idle/180_bicycle'||!actor.legs.every(l=>l.every(Boolean))){
    event.rootOffset=delta.clampLength(0,event.part==='hands'?.32:.16);return;
  }
  const ankles=actor.legs.map(l=>l[2].getWorldPosition(v()));
  const foot=event.foot??(ankles[0].distanceTo(best)<=ankles[1].distanceTo(best)?0:1);
  const rootOffset=delta.clone().setY(0).clampLength(0,.12);
  event.rootOffset=rootOffset;
  event.plant={foot,support:ankles[1-foot],reach:delta.sub(rootOffset).clampLength(0,.32)};
}
// A sparse root sample can put the whole body a stride behind the contact.
// Spread that final approach over the run-in and let aerial clips gain height.
export function measureApproach(actor,event,ball,radius){
  const hit=surfaceGap(actor,event,ball,radius);if(!hit)return;
  const rise=event.part==='head'||event.part==='hands'?.48:.06;
  const delta=hit.delta;
  delta.y=T.MathUtils.clamp(delta.y,-rise,rise);
  event.approachOffset=delta.clampLength(0,event.part==='hands'?1.55:1.12);
}
export function applyContact(actor,event,weight){
  if(event.rootOffset)actor.rig.position.addScaledVector(event.rootOffset,weight);
  if(!event.plant)return;
  const {foot,support,reach:delta}=event.plant;
  const planted=actor.legs[1-foot],striking=actor.legs[foot];
  const ankle=planted[2].getWorldPosition(v());
  reach(planted,ankle.clone().addScaledVector(support.clone().sub(ankle).clampLength(0,.17),weight));
  reach(striking,striking[2].getWorldPosition(v()).addScaledVector(delta,weight));
}
