import {planDribbling} from './dribble.js?v=b59b8a32ece9';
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

const angledStarts=['movement/idle/045_accel','movement/idle/090_accel',
  'movement/idle/135_accel','movement/idle/180_accel'];
const runningCut='movement/sprint/newangles/D000_to_D045_decel';

function offBallStep(p,r){
  const speed=Math.hypot(p[3],p[4]),after=Math.hypot(r[3],r[4]);
  const launch=speed<1.2&&after>=2.5;
  if(!launch&&!(speed>=4&&after>=1.5&&after<=speed*.8))return null;
  const facing=launch?p[2]:Math.atan2(p[4],p[3]);
  const bend=turn(facing,Math.atan2(r[4],r[3]));
  const sector=Math.round(Math.abs(bend)/(Math.PI/4));
  if(launch?!sector:sector!==1)return null;
  return {name:launch?angledStarts[sector-1]:runningCut,facing,mirror:bend<0,
    strength:launch?after-speed:speed-after};
}

function addOffBallSteps(q,start,byActor,spans){
  if(q.kind==='penalty')return;
  const pairs=[...(q.buildup??[]),{pass:q.pass,receive:q.receive}];
  const events=[...(q.control??[]),...pairs.flatMap(p=>[p.pass,p.receive]),q.shot].filter(Boolean);
  for(const [i,player] of q.squad.entries()){
    if(player.role==='GK')continue;
    const actor=player.key,actions=byActor.get(actor);
    const busy=[...events.filter(e=>e.actor===actor).map(e=>e.time),...actions.map(e=>e.time)];
    const carries=spans.filter(s=>s.actor===actor);
    const candidates=[];
    let cluster=null,j=1;
    for(let k=0;k<q.frames.length-1;k++){
      const a=q.frames[k];
      if(a.t<start)continue;
      j=Math.max(k+1,j);
      while(j<q.frames.length-1&&q.frames[j].t-a.t<.45)j++;
      const b=q.frames[j],dt=b.t-a.t;
      if(b.t>q.shot.time)break;
      const p=a.p[i],r=b.p[i];
      if(!p||!r||dt<.12||dt>1.05||Math.hypot(p[0]-a.b[0],p[1]-a.b[1])>14)continue;
      const step=offBallStep(p,r);
      if(!step||Math.hypot(r[0]-p[0],r[1]-p[1])<.5)continue;
      const blocked=busy.some(t=>t>=a.t-.25&&t<=b.t+.25)||carries.some(s=>s.from<b.t&&s.to>a.t);
      if(blocked)continue;
      // Reject possession changes, missing poses and teleports inside dense packet windows.
      let continuous=true;
      for(let n=k;n<=j;n++){
        const f=q.frames[n],now=f.p[i],prev=n>k?q.frames[n-1].p[i]:null;
        if(f.h===actor||!now||(prev&&Math.hypot(now[0]-prev[0],now[1]-prev[1])>10*(f.t-q.frames[n-1].t)+.05)){
          continuous=false;break;
        }
      }
      if(!continuous)continue;
      const time=(a.t+b.t)/2;
      if(cluster&&a.t<=cluster.to&&step.name===cluster.best.name&&step.mirror===cluster.best.mirror){
        cluster.to=b.t;
        if(step.strength>cluster.best.strength)cluster.best={...step,time};
      }else{
        cluster={to:b.t,best:{...step,time}};candidates.push(cluster);
      }
    }
    let last=-Infinity;
    for(const {best} of candidates){
      const {time,name,facing,mirror}=best;
      if(time-last<.48)continue;
      actions.push({actor,time,name,facing,mirror,contactFraction:.5});
      last=time;
    }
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
  // Classify the recorded approach before contact anchors adjust the rendered track.
  const original=new Map([...tracks].map(([key,track])=>[key,track.slice()]));
  const recorded=(actor,t)=>poseAt(original.get(actor)??[],t);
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
  function touch(e,name,fraction,target,part,approach,facing){
    const p=pose(e.actor,e.time);if(!p)return;
    const angle=target?bearing(e.position,target):p.facing;
    const plant=e.playerPoint??offset(e.position,angle,-(part==='head'?.12:.42));
    anchor(e.actor,e.time,plant,facing??angle,Math.min(p.speed,part==='hands'?2:4));
    const action=cue(e.actor,e.time,name,fraction,target,part);
    action.facing=facing;
    if(approach){
      // Turn towards the incoming ball before opening up for the next pass.
      const at=e.time-.36,previous=pose(e.actor,at);
      if(previous)anchor(e.actor,at,previous,bearing(previous,approach),previous.speed);
    }
    return action;
  }
  function aerialContest(e){
    const rivals=q.squad.filter(s=>s.side!==q.squad.find(p=>p.key===e.actor)?.side&&
      s.role!=='GK'&&e.challengers?.includes(s.key));
    for(const rival of rivals){
      const p=recorded(rival.key,e.time),before=recorded(rival.key,e.time-.22);
      if(!p||distance(p,e.position)>2.4)continue;
      const closing=before&&(distance(before,e.position)-distance(p,e.position))/.22;
      const delay=clamp((distance(p,e.position)-.45)/Math.max(3,closing||0),.025,.16);
      cue(rival.key,e.time+delay,p.speed>=3.5?'interfere/sprint/000_header_jump':'interfere/idle/000_header_jump',.5,e.position);
    }
  }
  function passPair(pass,receive){
    if(!pass)return;
    const approach=recorded(pass.actor,pass.time-.18)??recorded(pass.actor,pass.time);
    const moving=approach?.speed??0,destination=receive?.position??pass.target;
    const length=distance(pass.position,destination);
    const angle=turn(approach?.facing??0,bearing(pass.position,destination)),side=Math.abs(angle);
    const lateral=moving>=.8&&length>=3&&side>=Math.PI/8&&side<=Math.PI*.75;
    let name=pass.loft?(length>22?'highpass/walk/000_long':'highpass/walk/000'):
      moving>5?'pass/sprint/000':moving<.8?'pass/idle/000':length<9?'pass/walk/000_short':'pass/walk/000';
    let authoredSide=false;
    if(pass.bodyPart==='head'){
      name=moving>=3.5?'pass/sprint/nonbase/000_header_jump':'pass/idle/nonbase/000_header';
      touch(pass,name,.5,destination,'head');
      aerialContest(pass);
    }else{
      if(!pass.loft&&approach&&moving<.8&&length>=3&&side>=Math.PI/3&&side<=2*Math.PI/3){
        name='pass/idle/090';authoredSide=true;
      }else if(!pass.loft&&lateral&&moving>=4&&side<=2*Math.PI/3){
        name=side>=Math.PI*.375?'pass/sprint/090':'pass/sprint/045';authoredSide=true;
      }else if(!pass.loft&&moving>=.8&&moving<4&&length>=3&&side>=110*Math.PI/180&&side<160*Math.PI/180){
        name='pass/walk/135';authoredSide=true;
      }else if(!pass.loft&&moving>=.8&&moving<4&&length>16&&length<=32&&side>=Math.PI*.375&&side<110*Math.PI/180){
        name='pass/walk/090';authoredSide=true;
      }else if(lateral&&!pass.loft&&(side<Math.PI*.375||length<=16)){
        name=side>=Math.PI*.375?'pass/walk/090_short':'pass/walk/045';authoredSide=true;
      }else if(lateral&&pass.loft&&length>=22&&side>=Math.PI*.375){
        name='highpass/walk/090_long';authoredSide=true;
      }
      const kick=touch(pass,name,pass.loft?.33:.52,destination,'shoe',null,authoredSide?approach.facing:undefined);
      if(kick&&authoredSide)kick.mirror=angle<0;
    }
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
    if(!receive || receive.bodyPart==='head'&&receive.type==='pass' ||
      (q.head&&receive.actor===shot.actor&&Math.abs(receive.time-shot.time)<.25))return;
    const before=q.frames.findLast(f=>f.t<=receive.time),after=q.frames.find(f=>f.t>=receive.time);
    const height=pass.loft&&before&&after?mix(before.b[2],after.b[2],(receive.time-before.t)/(after.t-before.t||1)):0;
    const z=receive.position.z??height;
    const next=[...(q.buildup??[]).map(pair=>pair.pass),q.pass,shot].find(e=>e?.actor===receive.actor&&e.time>receive.time);
    const span=dribble.spans.find(s=>s.actor===receive.actor&&s.from<=receive.time&&s.to>receive.time&&s.samples.length);
    const here=span?.samples[0].p;
    const run=span?.samples.findLast(s=>s.t<=receive.time+.55)?.p;
    const runsOn=here&&run&&distance(here,run)>.24;
    const into=recorded(receive.actor,receive.time-.26),away=recorded(receive.actor,receive.time+.26);
    const slows=into&&away&&receive.time+.26<=q.frames.at(-1).t&&into.speed>1.5&&away.speed<.55*into.speed;
    const target=runsOn?offset(receive.position,bearing(here,run),2):slows?offset(receive.position,away.facing,2):next?.target??pass.position;
    const incoming=bearing(pass.position,receive.position),out=bearing(receive.position,target);
    const change=turn(incoming,out),sideOn=Math.abs(change)>.66&&Math.abs(change)<2.5;
    let nameIn=z>1.1?(runsOn&&here.speed>4?'trap/sprint/highballs/000_chest':'trap/idle/highballs/000_chest'):
      z>.55?(runsOn&&sideOn&&here.speed>4?'trap/sprint/highballs/000_fromside_kneeheight':'trap/walk/highballs/000_knee'):sideOn?(slows?'trap/walk/000_D000_IB090_decel_decel':'trap/walk/000_D000_IB090'):
      runsOn?'trap/walk/000_D000_IB000_short':'trap/idle/000_IB000';
    const exitTurn=into?turn(into.facing,out):0;
    const inlet=into?turn(incoming,into.facing):0;
    const diagonal=runsOn&&Math.abs(exitTurn)>=Math.PI/9&&Math.abs(exitTurn)<=Math.PI*.36;
    const wideInlet=diagonal&&Math.abs(inlet)>=110*Math.PI/180&&Math.abs(inlet)<=160*Math.PI/180;
    if(z<=.55){
      if(wideInlet)nameIn='trap/walk/000_D045_IB135';
      else if(slows&&sideOn&&into.speed>=4)nameIn='trap/sprint/000_D000_IB090_decel';
      else if(slows&&Math.abs(change)<.66)nameIn='trap/walk/000_D000_IB000_decel_decel';
      else if(diagonal&&!slows&&Math.abs(inlet)>=Math.PI/3&&Math.abs(inlet)<=2*Math.PI/3)nameIn='trap/walk/000_D045_IB090';
    }
    if(next&&next.time-receive.time<.15)return;
    const angled=nameIn==='trap/walk/000_D045_IB090'||nameIn==='trap/walk/000_D045_IB135';
    touch(receive,nameIn,.48,target,z>1.1?'chest':z>.55?'knee':'shoe',pass.position,angled?into.facing:undefined);
    const reception=byActor.get(receive.actor)?.at(-1);
    if(reception?.time===receive.time){
      reception.mirror=angled?exitTurn<0:sideOn&&z<=.55&&change<0;
      reception.exitAngle=out;
    }
  }
  for(const pair of q.buildup??[])passPair(pair.pass,pair.receive);
  passPair(q.pass,q.receive);
  function sideReach(e,defender,carrier){
    const rival=q.squad.find(s=>s.key===defender),owner=q.squad.find(s=>s.key===carrier);
    if(!owner||!rival||rival.role==='GK'||rival.side===owner.side)return false;
    const now=recorded(defender,e.time),before=recorded(defender,e.time-.30);
    const other=recorded(carrier,e.time),prior=recorded(carrier,e.time-.30);
    if(!now||!before||!other||!prior||distance(now,e.position)>1.45)return false;
    if([defender,carrier].some(key=>original.get(key).some(k=>k.t>e.time-.30&&k.t<=e.time&&(k.cut||!k.present))))return false;
    const gap=distance(now,other);
    if(gap>1.45||distance(before,prior)<gap+.08||before.speed<1.5||now.speed>before.speed-.25)return false;
    if(Math.abs(turn(other.facing,bearing(other,now)))<65*Math.PI/180)return false;
    const a=q.frames.findLast(f=>f.t<=e.time),b=q.frames.find(f=>f.t>=e.time);
    if(!a||!b||b.t-a.t>1.05)return false;
    const z=e.position.z??mix(a.b[2],b.b[2],(e.time-a.t)/(b.t-a.t||1));
    if(!Number.isFinite(z)||z>.55)return false;
    const action=cue(defender,e.time,'interfere/walk/000_decel_side_behind',.42,e.position,e.type==='tackle'?'shoe':null);
    action.facing=now.facing;action.mirror=turn(now.facing,bearing(now,e.position))<0;
    return true;
  }
  for(const e of q.control??[]){
    if(e.type!=='tackle'||!e.position)continue;
    const p=recorded(e.actor,e.time-.18);
    if(!p)continue;
    const victim=recorded(e.opponent,e.time-.18),gap=victim&&distance(p,victim);
    const closing=gap?((victim.x-p.x)*(p.vx-victim.vx)+(victim.y-p.y)*(p.vy-victim.vy))/gap:0;
    // A successful tackle at full reach, closed quickly from in front of the carrier.
    const extended=victim&&e.gap>1.05&&e.gap<1.46&&gap<3&&p.speed>4&&closing>3&&
      Math.abs(turn(victim.facing,bearing(victim,p)))<Math.PI*.6;
    if(e.technique==='slide'||extended)cue(e.actor,e.time,p.speed>=3.5?'sliding/sprint/000_ballside':'sliding/walk/000',.48,e.position);
    else if(e.opponent&&Number.isFinite(e.gap)&&e.gap<=1.45)sideReach(e,e.actor,e.opponent);
  }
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
      const victim=recorded(end.victim,end.time-.20)??contact;
      const offender=recorded(end.actor,end.time-.20)??p;
      const impact=turn(victim.facing,bearing(victim,offender));
      const behind=Math.abs(impact)>Math.PI*.72;
      const name=behind?'trip/trip_t1/idle/000_protectback':victim.speed>=4.5?
        'trip/trip_t1/sprint/000_sidebump':'trip/trip_t1/walk/028_D045_sidebump';
      const reaction=cue(end.victim,end.time+.06,name,.25);
      reaction.mirror=!behind&&impact<0;
    }
  }else if(shot.type==='pass'){
    passPair({...shot,target:end.position},null);
  }else{
    const dir=bearing(shot.position,end.position);
    if(penalty){
      const behind=offset(shot.position,dir,-2.4);
      anchor(shot.actor,Math.max(q.frames[0].t,shot.time-1.1),behind,dir,1.1);
      anchor(shot.actor,shot.time-.28,offset(shot.position,dir,-1.05),dir,2.8);
    }
    const run=recorded(shot.actor,shot.time-.18),early=recorded(shot.actor,shot.time-.52);
    const release=recorded(shot.actor,shot.time);
    const error=p=>Math.abs(turn(p.facing,dir));
    const turns=!penalty&&!q.head&&early&&run&&release&&error(early)>2.3&&error(run)>1.15&&error(early)-error(release)>.55;
    const sideShot=!penalty&&!q.head&&!turns&&early&&run&&release&&run.speed>=.8&&
      error(run)>=Math.PI/3&&error(run)<=2*Math.PI/3&&Math.abs(turn(early.facing,run.facing))<.8&&
      distance(early,run)>.24&&distance(run,release)>.09&&(shot.position.z??0)<.55;
    let finish=q.head?(run?.speed>=3.5?'pass/sprint/nonbase/000_header_jump':'pass/idle/nonbase/000_header_jump_forwards'):
      penalty?'shot/walk/010_short_bit_longer':turns?'shot/walk/180_turn':
      sideShot?(run.speed>=4?'shot/sprint/090_2step':'shot/walk/090_2step'):run?.speed>5?'shot/sprint/010_close':'shot/walk/010_short';
    const oblique=!penalty&&!q.head&&early&&run&&release&&(shot.position.z??0)<.55&&
      error(run)>=Math.PI/12&&error(run)<=Math.PI/4&&Math.abs(turn(early.facing,run.facing))<=Math.PI/6&&
      Math.abs(turn(run.facing,release.facing))<=35*Math.PI/180;
    if(oblique){
      const travel=distance(early,release);
      if(run.speed<1&&travel<.45)finish='shot/idle/020';
      else if(run.speed>=4&&travel>.6)finish='shot/sprint/030';
    }
    const at=shot.playerPoint;
    const reachAhead=at&&run?.speed>0?((shot.position.x-at.x)*run.vx+(shot.position.y-at.y)*run.vy)/run.speed:0;
    const lowHeader=shot.position.z>1.15&&shot.position.z<=1.42&&run?.speed>=4&&reachAhead>.42;
    if(!penalty&&q.head&&(shot.technique==='divingHeader'||lowHeader))finish='shot/sprint/000_headerdive';
    const overhead=shot.bodyPart==='foot'&&shot.position.z>=1.55&&at&&distance(at,shot.position)<.85&&
      run&&run.speed<2&&release&&error(run)>2.55&&error(release)>2.55;
    if(!penalty&&!q.head&&(shot.technique==='bicycle'||overhead))finish='shot/idle/180_bicycle';
    const angledShot=finish==='shot/idle/020'||finish==='shot/sprint/030';
    const facing=finish==='shot/idle/180_bicycle'?dir+Math.PI:turns?early.facing:sideShot||angledShot?run.facing:undefined;
    const strike=touch(shot,finish,q.head?.50:penalty?.41:.34,end.position,q.head?'head':'shoe',null,facing);
    if(turns&&strike&&finish==='shot/walk/180_turn')strike.mirror=turn(early.facing,release.facing)<0;
    if(strike&&(angledShot||finish.endsWith('/090_2step')))strike.mirror=turn(run.facing,dir)<0;
    if(q.head)aerialContest(shot);
    const attackersSide=q.squad.find(s=>s.key===shot.actor)?.side;
    const opponents=q.squad.filter(s=>s.side!==attackersSide);
    const keeper=opponents.find(s=>s.role==='GK'&&pose(s.key,shot.time));
    if(keeper){
      const saved=['save','parry'].includes(end.type)&&end.actor===keeper.key;
      const p=pose(keeper.key,shot.time);
      const z=end.position.z??.6,sign=penalty&&q.keeperCommitment?.actor===keeper.key?q.keeperCommitment.sign:null;
      const target=saved||sign==null?end.position:{x:p.x+(shot.target.x>50?-1:1)*.3,y:p.y+sign*2};
      cue(keeper.key,shot.time-.22,'interfere/idle/000_front',.42,shot.position);
      const lateral=Math.abs(target.y-p.y)>.75;
      const dive=lateral?(z>.95?'deflect/idle/090_high_deflect_far':'deflect/idle/090_ground_deflect_far'):
        z>1.3?'deflect/idle/000_high_deflect_close':'interfere/idle/000_front';
      const catchBall=saved&&end.type==='save';
      const sideCatch=z<.55?'deflect/idle/090_ground_holdball_close':'deflect/idle/090_midheight_holdball_close';
      const name=catchBall?(lateral?sideCatch:z<.55?'deflect/idle/000_ground_holdball':
        z>1.45?'deflect/idle/000_high_holdball':'deflect/idle/000_trunk_holdball'):
        saved&&lateral&&z>=.55&&z<=1.45?'deflect/idle/090_midheight_deflect_far':dive;
      const save=cue(keeper.key,end.time,name,.54,lateral?target:shot.position,saved?'hands':null,lateral?-Math.PI/2:0);
      if(name==='deflect/idle/090_ground_holdball_close'){
        // This catch reaches to the keeper's right. Mirror the limbs for the other post.
        save.facing=bearing(p,shot.position);
        save.mirror=turn(save.facing,bearing(p,target))>0;
      }
      save.hold=catchBall;
      if(saved&&end.playerPoint)anchor(keeper.key,end.time,end.playerPoint,p.facing,p.speed);
    }
    const defenders=opponents.filter(s=>s.role!=='GK').map(s=>({key:s.key,p:pose(s.key,shot.time)}))
      .filter(({p})=>p).sort((a,b)=>distance(a.p,shot.position)-distance(b.p,shot.position));
    const challenger=defenders.find(d=>shot.challengers?.includes(d.key))??defenders[0];
    if(!penalty&&!q.head&&challenger&&distance(challenger.p,shot.position)<2){
      const reached=shot.challengers?.includes(challenger.key)&&sideReach(shot,challenger.key,shot.actor);
      if(!reached)cue(challenger.key,shot.time+.04,'interfere/walk/000_stretch',.5,shot.position);
    }
  }
  if(!end.ownGoal && ['goal','shootoutGoal'].includes(end.type)){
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
  addOffBallSteps(q,start,byActor,dribble.spans);
  return {tracks,byActor,attention,pose,start,dribble};
}
