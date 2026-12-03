import {planDribbling} from './dribble.js?v=fbccb26c6f22';
// Sampled in match time, so a seek or a second camera pass produces the same pose.
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const mix=(a,b,u)=>a+(b-a)*u;
export function smooth(a,b,n){
  const u=clamp((n-a)/(b-a),0,1);
  return u*u*(3-2*u);
}
export const turn=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const bearing=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
const offset=(p,angle,metres)=>({x:p.x+metres*Math.cos(angle),y:p.y+metres*Math.sin(angle)});

// Limit Hermite tangents so sparse packets cannot send a decelerating player past the next knot.
function sampleAxis(a,b,v,w,dt,u){
  const delta=b-a;
  if(!delta)return [a,0];
  const m=clamp(v*dt/delta,0,2),n=clamp(w*dt/delta,0,2);
  const quadratic=3-2*m-n,cubic=m+n-2;
  return [a+delta*u*(m+u*(quadratic+u*cubic)),delta/dt*(m+u*(2*quadratic+3*u*cubic))];
}
function interval(track,t){
  let lo=0,hi=track.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(track[mid].t<=t)lo=mid+1;else hi=mid;}
  return Math.max(0,lo-1);
}
export function poseAt(track,t){
  if(!track.length)return null;
  const i=interval(track,t),a=track[i],b=track[i+1]??a;
  if(!a.present || t<a.t)return null;
  const dt=b.t-a.t,u=dt>0?clamp((t-a.t)/dt,0,1):0;
  if(!b.present||b.cut||!dt)return {...a,speed:0,vx:0,vy:0};
  const [x,vx]=sampleAxis(a.x,b.x,a.vx,b.vx,dt,u);
  const [y,vy]=sampleAxis(a.y,b.y,a.vy,b.vy,dt,u);
  const dx=b.x-a.x,dy=b.y-a.y;
  const travelled=((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1);
  return {x,y,vx,vy,speed:Math.hypot(vx,vy),facing:a.facing+turn(a.facing,b.facing)*smooth(0,1,u),
    phase:mix(a.phase,b.phase,travelled)};
}
function measure(track){
  let phase=0;
  for(let i=0;i<track.length;i++){
    const a=track[i],b=track[i-1];
    if(a.present){
      a.speed=Math.hypot(a.vx,a.vy);
      if(b?.present&&!a.cut){
        const speed=distance(a,b)/Math.max(.001,a.t-b.t);
        // Distances of a complete left/right cycle of the adapted walk and sprint.
        phase+=distance(a,b)/mix(2.52,3.36,smooth(3,7,speed));
      }
    }
    a.phase=phase;
  }
}
function penaltyPositions(q,side){
  const result=new Map(),spot=q.shot.position,dir=q.shot.target.x>50?1:-1;
  const frame=q.frames.findLast(f=>f.t<=q.shot.time)??q.frames[0];
  for(const [i,s] of q.squad.entries()){
    const raw=frame.p[i];
    if(!raw||s.key===q.shot.actor||(s.role==='GK'&&s.side!==side))continue;
    let x=raw[0],y=raw[1];
    if(q.shot.type==='shootoutShot'){
      x=s.role==='GK'?q.shot.target.x:52.5+(i%5-2)*2;
      y=s.role==='GK'?13.4:34+(Math.floor(i/5)-2)*2;
    }else{
      const lateral=Math.abs(y-spot.y);
      const behind=Math.max(.45,lateral<20.55?5.95:0,Math.sqrt(Math.max(0,9.6**2-lateral**2)));
      x=spot.x-dir*Math.max(behind,(spot.x-x)*dir);
      const used=[...result.values()];
      while(used.some(p=>Math.hypot(p.x-x,p.y-y)<1.05)){
        const next=x-dir*1.1;
        if(next>=.2&&next<=104.8)x=next;
        else y+=raw[1]>34?-1.1:1.1;
      }
    }
    result.set(s.key,{x,y});
  }
  return result;
}
export function planReplayMotion(q){
  const tracks=new Map(),byActor=new Map(),attention=new Map();
  const shot=q.shot,end=q.end,red=q.kind==='red',penalty=q.kind==='penalty';
  const shotSide=shot.side??q.squad.find(s=>s.key===shot.actor)?.side;
  const waiting=penalty?penaltyPositions(q,shotSide):new Map();
  let start=q.frames[0].t;
  for(const [i,player] of q.squad.entries()){
    const track=[];
    for(const f of q.frames){
      let p=f.p[i];
      const previous=track.at(-1);
      if(red && f.t>end.time)break;
      const wait=waiting.get(player.key);
      if(wait&&p){
        const face=bearing(wait,shot.position);
        if(f.t<=shot.time)p=[wait.x,wait.y,face,0,0];
        else if(previous?.present){
          if(previous.t<shot.time)track.push({...previous,t:shot.time});
          const last=track.at(-1),travel=Math.hypot(p[0]-last.x,p[1]-last.y);
          const follow=q.shot.type==='shootoutShot'?0:Math.min(1,4*(f.t-last.t)/Math.max(.001,travel));
          p=[mix(last.x,p[0],follow),mix(last.y,p[1],follow),face,0,0];
        }
      }
      // Periodic packets before the kick may still show the preceding foul.
      if(penalty && p && f.t<=shot.time){
        const dir=bearing(shot.position,end.position);
        if(player.key===shot.actor){
          if(previous)continue;
          const start=offset(shot.position,dir,-2.4);
          p=[start.x,start.y,dir,0,0];
        }else if(player.role==='GK' && player.side!==shotSide){
          const x=shot.target.x+(shot.target.x>50?-.35:.35);
          p=[x,34,bearing({x,y:34},shot.position),0,0];
        }
      }
      // Dead-ball packets can already contain the ensuing kickoff or penalty reset.
      if(f.t>=end.time && previous?.present && (!p || Math.hypot(p[0]-previous.x,p[1]-previous.y)>10*Math.max(.25,f.t-previous.t)+1))break;
      const cut=Boolean(!penalty&&previous?.present&&p&&Math.hypot(p[0]-previous.x,p[1]-previous.y)>11.5*(f.t-previous.t)+.5);
      if(cut&&red&&(player.key===end.actor||player.key===end.victim))start=Math.max(start,f.t);
      track.push(p?{t:f.t,present:true,cut,x:p[0],y:p[1],facing:p[2],vx:p[3],vy:p[4]}:{t:f.t,present:false});
    }
    measure(track);tracks.set(player.key,track);byActor.set(player.key,[]);attention.set(player.key,[]);
  }
  const pose=(actor,t)=>poseAt(tracks.get(actor)??[],t);
  const dribble=planDribbling(q,pose);
  function anchor(actor,t,point,facing,speed){
    const track=tracks.get(actor),p=pose(actor,t);
    if(!p||!point)return;
    const knot={...p,...point,t,present:true,facing,vx:speed*Math.cos(facing),vy:speed*Math.sin(facing)};
    const index=track.findIndex(k=>k.t>=t);
    if(index<0)track.push(knot);else if(track[index].t===t)track[index]=knot;else track.splice(index,0,knot);
    measure(track);
  }
  function cue(actor,t,name,contactFraction,target,part=null,yawOffset=0){
    if(!byActor.has(actor))return;
    const action={actor,time:t,name,contactFraction,target,part,yawOffset};
    byActor.get(actor).push(action);
    return action;
  }
  function touch(e,name,fraction,target,part,approach){
    const p=pose(e.actor,e.time);if(!p)return;
    const angle=target?bearing(e.position,target):p.facing;
    const plant=e.playerPoint??offset(e.position,angle,-(part==='head'?.12:.42));
    anchor(e.actor,e.time,plant,angle,Math.min(p.speed,part==='hands'?2:4));
    cue(e.actor,e.time,name,fraction,target,part);
    if(approach){
      // Turn towards the incoming ball before opening up for the next pass.
      const at=e.time-.36,previous=pose(e.actor,at);
      if(previous)anchor(e.actor,at,previous,bearing(previous,approach),previous.speed);
    }
  }
  function passPair(pass,receive){
    if(!pass)return;
    const moving=pose(pass.actor,pass.time)?.speed??0;
    const length=distance(pass.position,pass.target);
    const name=pass.loft?(length>22?'highpass/walk/000_long':'highpass/walk/000'):
      moving>5?'pass/sprint/000':moving<.8?'pass/idle/000':length<9?'pass/walk/000_short':'pass/walk/000';
    touch(pass,name,pass.loft?.33:.52,pass.target,'shoe');
    // The receiver tracks the flight. A nearby marker opens towards the pass,
    // keeping the recorded defensive run and separation.
    const arrival=receive??(pass===q.pass?shot:null);
    if(arrival && arrival.time>pass.time){
      const watch={from:pass.time-.16,to:arrival.time+.12};
      attention.get(arrival.actor)?.push(watch);
      const side=q.squad.find(s=>s.key===arrival.actor)?.side;
      let marker=null,closest=5;
      for(const s of q.squad){
        if(s.side===side||s.role==='GK')continue;
        const p=pose(s.key,arrival.time);
        const d=p?distance(p,arrival.position):Infinity;
        if(d<closest){closest=d;marker=s.key;}
      }
      if(marker)attention.get(marker).push(watch);
      // A second defender who is already closing watches the passing lane.
      // Keep his recorded run, including when he never reaches the receiver.
      let cover=null,best=10,support=null,supportDistance=14;
      for(const s of q.squad){
        if(s.key===marker||s.key===arrival.actor||s.key===pass.actor||s.role==='GK')continue;
        const p=pose(s.key,arrival.time),prior=pose(s.key,pass.time);
        if(!p||!prior)continue;
        const d=distance(p,arrival.position);
        if(distance(prior,arrival.position)<=d+.6)continue;
        if(s.side===side){
          if(d<supportDistance){support=s.key;supportDistance=d;}
        }else if(d<best){cover=s.key;best=d;}
      }
      if(cover)attention.get(cover).push(watch);
      if(support)attention.get(support).push(watch);
    }
    if(!receive || (q.head&&receive.actor===shot.actor&&Math.abs(receive.time-shot.time)<.25))return;
    const before=q.frames.findLast(f=>f.t<=receive.time),after=q.frames.find(f=>f.t>=receive.time);
    const height=pass.loft&&before&&after?mix(before.b[2],after.b[2],(receive.time-before.t)/(after.t-before.t||1)):0;
    const z=receive.position.z??height;
    const next=[...(q.buildup??[]).map(pair=>pair.pass),q.pass,shot].find(e=>e?.actor===receive.actor&&e.time>receive.time);
    const span=dribble.spans.find(s=>s.actor===receive.actor&&s.from<=receive.time&&s.to>receive.time&&s.samples.length);
    const here=span?.samples[0].p;
    const run=span?.samples.findLast(s=>s.t<=receive.time+.55)?.p;
    const runsOn=here&&run&&distance(here,run)>.24;
    const target=runsOn?offset(receive.position,bearing(here,run),2):next?.target??pass.position;
    const incoming=bearing(pass.position,receive.position),out=bearing(receive.position,target);
    const change=turn(incoming,out),sideOn=Math.abs(change)>.66&&Math.abs(change)<2.5;
    const nameIn=z>1.1?(runsOn&&here.speed>4?'trap/sprint/highballs/000_chest':'trap/idle/highballs/000_chest'):
      z>.55?(runsOn&&sideOn&&here.speed>4?'trap/sprint/highballs/000_fromside_kneeheight':'trap/walk/highballs/000_knee'):sideOn?'trap/walk/000_D000_IB090':
      runsOn?'trap/walk/000_D000_IB000_short':'trap/idle/000_IB000';
    if(next&&next.time-receive.time<.15)return;
    touch(receive,nameIn,.48,target,z>1.1?'chest':z>.55?'knee':'shoe',pass.position);
    const reception=byActor.get(receive.actor)?.at(-1);
    if(reception?.time===receive.time){
      reception.mirror=sideOn&&z<=.55&&change<0;
      reception.exitAngle=out;
    }
  }
  for(const pair of q.buildup??[])passPair(pair.pass,pair.receive);
  passPair(q.pass,q.receive);
  if(red){
    const p=pose(shot.actor,shot.time);
    const contact=end.foulId!=null&&end.victim&&end.victimPosition&&pose(end.victim,end.time);
    if(p){
      const dir=contact?bearing(end.position,end.victimPosition):p.facing;
      anchor(end.actor,end.time,end.position,dir,0);
    }
    if(contact && p){
      anchor(end.victim,end.time,end.victimPosition,contact.facing,0);
      cue(end.actor,end.time,'interfere/idle/000_front',.44,end.victimPosition);
      cue(end.victim,end.time+.06,'trip/trip_t1/sprint/000_sidebump',.25);
    }
  }else{
    const dir=bearing(shot.position,end.position);
    if(penalty){
      const behind=offset(shot.position,dir,-2.4);
      anchor(shot.actor,Math.max(q.frames[0].t,shot.time-1.1),behind,dir,1.1);
      anchor(shot.actor,shot.time-.28,offset(shot.position,dir,-1.05),dir,2.8);
    }
    const fast=(pose(shot.actor,shot.time)?.speed??0)>5;
    touch(shot,q.head?'pass/idle/nonbase/000_header_jump_forwards':penalty?'shot/walk/010_short_bit_longer':
      fast?'shot/sprint/010_close':'shot/walk/010_short',q.head?.50:penalty?.41:.34,end.position,q.head?'head':'shoe');
    const attackersSide=q.squad.find(s=>s.key===shot.actor)?.side;
    const opponents=q.squad.filter(s=>s.side!==attackersSide);
    const keeper=opponents.find(s=>s.role==='GK'&&pose(s.key,shot.time));
    if(keeper){
      const saved=['save','parry'].includes(end.type)&&end.actor===keeper.key;
      const p=pose(keeper.key,shot.time);
      const z=end.position.z??.6,sign=penalty&&q.keeperCommitment?.actor===keeper.key?q.keeperCommitment.sign:null;
      const target=sign==null?end.position:{x:p.x+(shot.target.x>50?-1:1)*.3,y:p.y+sign*2};
      cue(keeper.key,shot.time-.22,'interfere/idle/000_front',.42,shot.position);
      const lateral=Math.abs(target.y-p.y)>.75;
      const dive=lateral?(z>.95?'deflect/idle/090_high_deflect_far':'deflect/idle/090_ground_deflect_far'):
        z>1.3?'deflect/idle/000_high_deflect_close':'interfere/idle/000_front';
      const name=saved&&end.type==='save'?(lateral?'deflect/idle/090_midheight_holdball_close':'deflect/idle/000_trunk_holdball'):dive;
      // Lateral dives in this skeleton extend along local -X.
      cue(keeper.key,end.time,name,.54,lateral?target:shot.position,saved?'hands':null,lateral?-Math.PI/2:0);
      if(saved&&end.playerPoint)anchor(keeper.key,end.time,end.playerPoint,p.facing,p.speed);
    }
    const defenders=opponents.filter(s=>s.role!=='GK').map(s=>({key:s.key,p:pose(s.key,shot.time)}))
      .filter(({p})=>p).sort((a,b)=>distance(a.p,shot.position)-distance(b.p,shot.position));
    const challenger=defenders.find(d=>shot.challengers?.includes(d.key))??defenders[0];
    if(!penalty&&challenger&&distance(challenger.p,shot.position)<(q.head?2.4:2)){
      cue(challenger.key,shot.time+.04,q.head?'interfere/idle/000_header_jump':'interfere/walk/000_stretch',.5,shot.position);
    }
  }
  if(['goal','shootoutGoal'].includes(end.type)){
    const scorer=pose(shot.actor,end.time);
    const team=q.squad.filter(s=>s.side===shotSide&&s.key!==shot.actor&&s.role!=='GK')
      .map(s=>({key:s.key,p:pose(s.key,end.time)})).filter(s=>s.p&&scorer&&distance(s.p,scorer)<20)
      .sort((a,b)=>distance(a.p,scorer)-distance(b.p,scorer));
    for(const actor of [shot.actor,team[0]?.key].filter(Boolean)){
      const p=pose(actor,end.time),track=tracks.get(actor);
      if(!p)continue;
      while(track.at(-1)?.t>end.time)track.pop();
      const facing=p.speed>.5?Math.atan2(p.vy,p.vx):p.facing;
      const speed=Math.min(6,p.speed),stop=offset(p,facing,.24*speed);
      stop.x=clamp(stop.x,.25,104.75);stop.y=clamp(stop.y,.25,67.75);
      anchor(actor,end.time,p,facing,speed);
      anchor(actor,end.time+.48,stop,actor===shot.actor?facing:bearing(stop,scorer),0);
      cue(actor,end.time+(actor===shot.actor?.57:.88),'celebration/happy_normal/000',0);
    }
  }
  for(const m of dribble.moves){
    const action=cue(m.actor,m.time,m.name,.48);
    Object.assign(action,{mirror:m.mirror,from:m.from,to:m.to});
    if(m.defender){
      const defender=pose(m.defender,m.time),runner=pose(m.actor,Math.min(m.to,m.time+.25));
      const side=Math.sin(bearing(defender,runner)-defender.facing);
      const step=cue(m.defender,m.time+.10,'movement/walk/090_left_decel',.45);
      Object.assign(step,{mirror:side>0,from:m.from,to:m.to});
      attention.get(m.defender).push({from:m.time-.28,to:Math.min(m.time+.5,m.to)});
    }
  }
  return {tracks,byActor,attention,pose,start,dribble};
}
