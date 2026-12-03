const mix=(a,b,u)=>a+(b-a)*u;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

// Reconstruct the visible ball from public replay packets and exact contact events.
export function planReplayBall(q,motion,radius){
  const shot=q.shot,end=q.end,goal=['goal','shootoutGoal'].includes(end.type);
  const pairs=[...(q.buildup??[]),{pass:q.pass,receive:q.receive}];
  const lofts=pairs.filter(({pass})=>pass?.loft)
    .map(({pass,receive})=>[pass.time,receive?.time??shot.time]);
  const keys=new Map(q.frames.map(f=>[f.t,{t:f.t,x:f.b[0],y:f.b[1],z:f.b[2],owner:f.h}]));
  function carry(owner,t){
    const p=owner&&motion.pose(owner,t);
    if(!p)return null;
    const swing=(1-Math.cos(4*Math.PI*p.phase))*.5;
    const lead=.24+Math.min(p.speed,7)*.055*swing;
    return {x:p.x+lead*Math.cos(p.facing),y:p.y+lead*Math.sin(p.facing)};
  }
  for(const k of keys.values())Object.assign(k,carry(k.owner,k.t));
  if(q.kind!=='red')for(const e of [...pairs.flatMap(p=>[p.pass,p.receive]),shot,end]){
    if(!e?.position)continue;
    const a=q.frames.findLast(f=>f.t<=e.time)??q.frames[0],b=q.frames.find(f=>f.t>=e.time)??q.frames.at(-1);
    const sampled=mix(a.b[2],b.b[2],clamp((e.time-a.t)/(b.t-a.t||1),0,1));
    const release=e===shot||pairs.some(({pass})=>pass===e);
    const z=e.position.z??(q.head&&e===shot?clamp(sampled,1.65,2.45):release?0:sampled);
    keys.set(e.time,{t:e.time,x:e.position.x,y:e.position.y,z});
  }
  const knots=[...keys.values()].sort((a,b)=>a.t-b.t);
  let rx=0,rz=0;
  for(let i=0;i<knots.length;i++){
    const a=knots[i],b=knots[i+1]??a;
    a.loft=lofts.some(([from,to])=>a.t>=from&&b.t<=to&&b.t>from);
    a.roll=(a.loft||Math.max(a.z,b.z)>.45?.22:1)/radius;
    a.rx=rx;a.rz=rz;
    rx+=(b.y-a.y)*a.roll;rz-=(b.x-a.x)*a.roll;
  }
  return function sample(t){
    if(q.kind==='penalty'&&t<=shot.time)t=shot.time;
    if(q.kind==='red')t=Math.min(t,end.time);
    const dtGoal=goal?Math.max(0,t-end.time):0;
    if(dtGoal)t=end.time;
    let i=knots.findIndex(k=>k.t>t);if(i<0)i=knots.length;
    const a=knots[Math.max(0,i-1)],b=knots[Math.min(knots.length-1,i)],dt=b.t-a.t;
    const u=clamp((t-a.t)/(dt||1),0,1);
    let x=mix(a.x,b.x,u),y=mix(a.y,b.y,u),z=mix(a.z,b.z,u);
    if(a.owner&&a.owner===b.owner){
      const p=carry(a.owner,t);if(p){x=p.x;y=p.y;}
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
