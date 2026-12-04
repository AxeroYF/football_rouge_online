const mix=(a,b,u)=>a+(b-a)*u;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

// Reconstruct the visible ball from public replay packets and exact contact events.
export function planReplayBall(q,motion,radius){
  const shot=q.shot,end=q.end,goal=['goal','shootoutGoal'].includes(end.type);
  const pairs=[...(q.buildup??[]),{pass:q.pass,receive:q.receive}];
  const lofts=pairs.filter(({pass})=>pass?.loft)
    .map(({pass,receive})=>[pass.time,receive?.time??shot.time]);
  const keys=new Map(q.frames.map(f=>[f.t,{t:f.t,x:f.b[0],y:f.b[1],z:f.b[2],owner:f.h}]));
  const phases=new Map(q.squad.map((s,i)=>[s.key,i*.137]));
  function carry(owner,t){
    const p=owner&&motion.pose(owner,t);
    if(!p)return null;
    const context=motion.dribble.at(owner,t),pressure=context?.pressure??0;
    const phase=(p.phase+(phases.get(owner)??0))*2*Math.PI;
    const swing=(1-Math.cos(phase*2))*.5;
    const lead=.24+Math.min(p.speed,7)*mix(.095,.033,pressure)*swing;
    const lateral=.17*(context?.shield??0)+.105*Math.cos(phase)*(1-pressure);
    let face=p.facing;
    const receipt=motion.byActor.get(owner)?.find(e=>e.exitAngle!=null&&e.time<=t&&t-e.time<.42);
    if(receipt)face+=Math.atan2(Math.sin(receipt.exitAngle-face),Math.cos(receipt.exitAngle-face))*(1-(t-receipt.time)/.42);
    return {x:p.x+lead*Math.cos(face)-lateral*Math.sin(face),y:p.y+lead*Math.sin(face)+lateral*Math.cos(face)};
  }
  for(const k of keys.values())Object.assign(k,carry(k.owner,k.t));
  for(const e of [...(q.control??[]),...(q.deflections??[])]){
    if(!e.position)continue;
    const {x,y,z}=e.position;
    const a=q.frames.findLast(f=>f.t<=e.time)??q.frames[0],b=q.frames.find(f=>f.t>=e.time)??q.frames.at(-1);
    keys.set(e.time,{t:e.time,x,y,z:z??mix(a.b[2],b.b[2],clamp((e.time-a.t)/(b.t-a.t||1),0,1))});
  }
  if(q.kind!=='red')for(const e of [...pairs.flatMap(p=>[p.pass,p.receive]),shot,end]){
    if(!e?.position)continue;
    const a=q.frames.findLast(f=>f.t<=e.time)??q.frames[0],b=q.frames.find(f=>f.t>=e.time)??q.frames.at(-1);
    const sampled=mix(a.b[2],b.b[2],clamp((e.time-a.t)/(b.t-a.t||1),0,1));
    const release=e===shot||pairs.some(({pass})=>pass===e);
    const headed=e.bodyPart==='head'||q.head&&e===shot;
    const z=e.position.z??(headed?clamp(sampled,1.65,2.45):release?0:sampled);
    keys.set(e.time,{t:e.time,x:e.position.x,y:e.position.y,z});
  }
  const knots=[...keys.values()].sort((a,b)=>a.t-b.t);
  // A reset or the next possession can be present in the packet after a penalty.
  // Only reconstruct a rebound through positions recorded while the ball is loose.
  if(end.type==='parry'){
    let last=knots.find(k=>k.t===end.time);
    let cutoff=end.time+.58;
    for(const k of knots.filter(k=>k.t>end.time)){
      if(!last||k.owner!=null||Math.hypot(k.x-last.x,k.y-last.y)>32*(k.t-last.t)+.25){
        cutoff=Math.min(cutoff,k.t);knots.splice(knots.indexOf(k));break;
      }
      last=k;
    }
    if(last?.t===end.time&&end.reboundVelocity){
      const dt=cutoff-end.time,{vx,vy}=end.reboundVelocity;
      if(dt>0)knots.push({t:cutoff,x:last.x+vx*dt,y:last.y+vy*dt,z:Math.max(0,last.z-4.905*dt*dt)});
    }
  }
  let rx=0,rz=0;
  for(let i=0;i<knots.length;i++){
    const a=knots[i],b=knots[i+1]??a;
    const span=motion.dribble.spans.find(s=>s.samples.length&&s.from<=a.t&&s.to>=b.t);
    if(span&&b.t>a.t){
      const begin=carry(span.actor,a.t),finish=carry(span.actor,b.t);
      if(begin&&finish){
        a.carrier=span.actor;
        a.enter={x:a.x-begin.x,y:a.y-begin.y};a.leave={x:b.x-finish.x,y:b.y-finish.y};
      }
    }
    a.loft=lofts.some(([from,to])=>a.t>=from&&b.t<=to&&b.t>from);
    a.roll=(a.loft||Math.max(a.z,b.z)>.45?.22:1)/radius;
    a.rx=rx;a.rz=rz;
    rx+=(b.y-a.y)*a.roll;rz-=(b.x-a.x)*a.roll;
  }
  return function sample(t){
    if(q.kind==='penalty'&&t<=shot.time)t=shot.time;
    if(q.kind==='red'||end.type==='save')t=Math.min(t,end.time);
    const dtGoal=goal?Math.max(0,t-end.time):0;
    if(dtGoal)t=end.time;
    // Camera smoothing samples both sides of the visible time window.
    t=clamp(t,knots[0].t,knots.at(-1).t);
    let i=knots.findIndex(k=>k.t>t);if(i<0)i=knots.length;
    const a=knots[Math.max(0,i-1)],b=knots[Math.min(knots.length-1,i)],dt=b.t-a.t;
    const u=clamp((t-a.t)/(dt||1),0,1);
    let x=mix(a.x,b.x,u),y=mix(a.y,b.y,u),z=mix(a.z,b.z,u);
    const p=a.carrier&&carry(a.carrier,t);
    if(p){
      // Settle the first touch, or wind up for release, inside the recorded knots.
      const enter=(1-u)**2,leave=u*u;
      x=p.x+a.enter.x*enter+a.leave.x*leave;
      y=p.y+a.enter.y*enter+a.leave.y*leave;
    }
    // Constant gravity between measured heights preserves both ends of each flight.
    if(a.loft)z+=.5*9.81*Math.min(dt,1.6)**2*u*(1-u);
    if(dtGoal){
      x+=(shot.target.x>50?1:-1)*Math.min(1.5,dtGoal*9);
      z=Math.max(radius,z-4*dtGoal**2);
    }
    return {x,y,z:Math.max(radius,z),rx:a.rx+(y-a.y)*a.roll,rz:a.rz-(x-a.x)*a.roll};
  };
}
