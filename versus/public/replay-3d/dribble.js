const limit=(v,a,b)=>Math.max(a,Math.min(b,v));
const mix=(a,b,u)=>a+(b-a)*u;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const bearing=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
const angle=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));

// Each span must have possession evidence at both ends. Releases, recoveries,
// dead balls and missing packets split a run, even if the same player gets it back.
function possessionSpans(q){
  const marks=new Map(q.frames.map(f=>[f.t,{t:f.t,before:f.h,after:f.h}]));
  const pairs=[...(q.buildup??[]),{pass:q.pass,receive:q.receive}];
  const events=q.control??[...pairs.flatMap(p=>[p.pass&&{...p.pass,type:'pass'},p.receive&&{...p.receive,type:'receive'}]),{...q.shot,type:'shot'}].filter(Boolean);
  for(const e of events){
    const gain=['receive','carry','tackle','interception'].includes(e.type);
    const before=['pass','shot','carry'].includes(e.type)?e.actor:null;
    const old=marks.get(e.time);
    marks.set(e.time,{t:e.time,before:old?.event?old.before:before,after:gain?e.actor:null,event:true,
      split:e.type!=='carry'||old?.split});
  }
  const times=[...marks.values()].sort((a,b)=>a.t-b.t),spans=[];
  for(let i=1;i<times.length;i++){
    const a=times[i-1],b=times[i],last=spans.at(-1);
    if(!a.after||a.after!==b.before||b.t-a.t>1.55||b.t>q.shot.time)continue;
    if(last?.actor===a.after && last.to===a.t&&!a.split)last.to=b.t;
    else spans.push({actor:a.after,from:a.t,to:b.t,samples:[]});
  }
  return spans;
}

export function planDribbling(q,pose){
  const spans=q.kind==='penalty'?[]:possessionSpans(q),moves=[];
  for(const span of spans){
    const player=q.squad.find(s=>s.key===span.actor);
    if(!player)continue;
    const opponents=q.squad.filter(s=>s.side!==player.side);
    const steps=Math.max(1,Math.ceil((span.to-span.from)*8));
    for(let i=0;i<=steps;i++){
      const t=mix(span.from,span.to,i/steps),p=pose(span.actor,t);
      const last=span.samples.at(-1);
      if(!p||last&&dist(p,last.p)>12*(t-last.t)+.35){span.samples.length=0;break;}
      let gap=Infinity,marker=null,side=0;
      for(const s of opponents){
        const d=pose(s.key,t);if(!d)continue;
        const range=dist(p,d);
        if(range>=gap)continue;
        gap=range;marker=s.role==='GK'?null:s.key;
        const cross=Math.cos(p.facing)*(d.y-p.y)-Math.sin(p.facing)*(d.x-p.x);
        side=-limit(cross/.8,-1,1);
      }
      const pressure=limit((4.6-gap)/2.8,0,1);
      span.samples.push({t,p,gap,marker,pressure,shield:side*pressure});
    }
    const samples=span.samples;
    if(!samples.length)continue;
    const changes=[];
    const firstMove=moves.length;
    // An interpolated tangent can momentarily reach zero even on a continuing run.
    // Confirm the stop on recorded velocities within this uninterrupted carry.
    const index=q.squad.indexOf(player);
    for(let i=1;i<q.frames.length;i++){
      const f=q.frames[i];
      if(f.t<span.from||f.t>span.to||f.h!==span.actor)continue;
      const raw=f.p?.[index];
      if(!raw)continue;
      const speed=Math.hypot(raw[3],raw[4]);
      if(speed>=.7)continue;
      let prior=null;
      for(let j=i-1;j>=0;j--){
        const entry=q.frames[j],p=entry.p?.[index];
        if(entry.t<span.from||f.t-entry.t>1.05||entry.h!==span.actor||!p)break;
        const v=Math.hypot(p[3],p[4]);
        if(v<.7||v>=3)break;
        if(v>=1.2)prior={x:p[0],y:p[1],t:entry.t,speed:v,heading:Math.atan2(p[4],p[3])};
      }
      if(!prior)continue;
      const stop={x:raw[0],y:raw[1]},travel=dist(prior,stop),dt=f.t-prior.t;
      if(dt<=0||travel<=.25||travel>3.5*dt+.1||Math.abs(angle(prior.heading,bearing(prior,stop)))>.7)continue;
      const time=(prior.t+f.t)/2;
      if(time-span.from<.27||span.to-time<.28||q.kind==='red'&&time>q.end.time-.65)continue;
      changes.push({actor:span.actor,time,name:'ballcontrol/walk/000_decel_decel',mirror:false,
        from:span.from,to:span.to,strength:prior.speed-speed});
    }
    let lastMove=-Infinity;
    for(let i=2;i<samples.length-2;i++){
      const mid=samples[i],prior=samples[Math.max(0,i-5)],next=samples[Math.min(samples.length-1,i+5)];
      if(q.kind==='red'&&next.t>q.end.time-.65)continue;
      if(mid.t-lastMove<1.15||dist(prior.p,mid.p)<.38||dist(mid.p,next.p)<.42)continue;
      const entry=bearing(prior.p,mid.p),exit=bearing(mid.p,next.p),bend=angle(entry,exit);
      // Leave room for the receipt and the release on either side of this carry.
      const before=samples[i-2],after=samples[i+2];
      if(mid.t-span.from>=.27&&span.to-mid.t>=.28){
        let change;
        if(before.p.speed>=3&&after.p.speed<before.p.speed*.65&&Math.abs(bend)<1.18)
          change=Math.abs(bend)>.34?'ballcontrol/sprint/045_decel':'ballcontrol/sprint/000_decel';
        else if(mid.marker&&mid.gap<4&&before.p.speed>=.6&&after.p.speed>before.p.speed+1.1&&Math.abs(bend)<.9)
          change='ballcontrol/walk/000_accel_close';
        if(change)changes.push({actor:span.actor,time:mid.t,name:change,mirror:bend<0,from:span.from,to:span.to,
          strength:Math.abs(after.p.speed-before.p.speed)});
      }
      const close=mid.gap<=2.5;
      let beaten=false;
      if(close&&mid.marker){
        const d0=pose(mid.marker,prior.t),d1=pose(mid.marker,next.t);
        if(d0&&d1&&dist(d0,d1)<=11.5*(next.t-prior.t)+.5){
          const heading=bearing(prior.p,next.p);
          const ahead=(a,d)=>(d.x-a.x)*Math.cos(heading)+(d.y-a.y)*Math.sin(heading);
          beaten=ahead(prior.p,d0)>.45&&ahead(next.p,d1)<-.45&&
            ahead(next.p,d0)<-.12&&dist(prior.p,next.p)>1.25&&Math.abs(bend)>.22;
        }
      }
      let name;
      if(beaten)name=Math.abs(bend)>1.02?'ballcontrol/walk/090_strongfoot':'ballcontrol/walk/045_accel_2step';
      else if(Math.abs(bend)>2.35)name='ballcontrol/walk/180_decel';
      else if(prior.p.speed<1.4&&next.p.speed>3.7&&mid.gap>=4)name='ballcontrol/idle/000_accel_far';
      if(!name)continue;
      moves.push({actor:span.actor,time:mid.t,name,mirror:bend<0,defender:beaten?mid.marker:null,
        from:span.from,to:span.to});
      lastMove=mid.t;
    }
    // Preserve a recorded take-on or pivot; pick the clearest change within each stride.
    for(const change of changes.sort((a,b)=>b.strength-a.strength)){
      if(!moves.slice(firstMove).some(m=>Math.abs(m.time-change.time)<.65))moves.push(change);
    }
  }
  function at(actor,t){
    const span=spans.find(s=>s.actor===actor&&s.from<=t&&t<=s.to);
    if(!span?.samples.length)return null;
    const samples=span.samples;
    const index=limit((t-span.from)/(span.to-span.from)*(samples.length-1),0,samples.length-1);
    const i=Math.floor(index),a=samples[i],b=samples[i+1]??a;
    return {pressure:mix(a.pressure,b.pressure,index-i),shield:mix(a.shield,b.shield,index-i)};
  }
  return {spans,moves,at};
}
