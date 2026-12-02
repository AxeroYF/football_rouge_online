import {FIELD,clamp,distance,localPoint,coordinates,scoringSideAt,direction,round} from './world.js';
import {effectiveTactics} from './tactical-plan.js';

export const RESTART_NAMES=Object.freeze({kickoff:'中圈开球',throwIn:'界外球',goalKick:'球门球',corner:'角球',directFreeKick:'直接任意球',indirectFreeKick:'间接任意球',penalty:'点球'});
export const activePlayers=state=>state.players.filter(p=>p.active!==false);
export const inPenaltyArea=(point,defendingSide,state)=>{const p=localPoint(point,defendingSide,state);return p.x<=16.5&&Math.abs(p.y-34)<=20.16;};

// Point-player representation: equal is onside; all opponents, not just defenders, count.
export function offsideSnapshot(state,kicker,time=state.time,restartType=null) {
  const {localPoint}=coordinates(state);
  if(['throwIn','goalKick','corner'].includes(restartType))return null;
  const opponents=activePlayers(state).filter(p=>p.side!==kicker.side).map(p=>localPoint(p,kicker.side).x).sort((a,b)=>b-a);
  const line=Math.max(52.5,localPoint(state.ball,kicker.side).x,opponents[1]??105);
  return {side:kicker.side,attackDirection:direction(kicker.side,state),kicker:kicker.key,at:round(time),line,ballX:localPoint(state.ball,kicker.side).x,
    secondLastX:opponents[1]??105,candidates:activePlayers(state).filter(p=>p.side===kicker.side&&p.key!==kicker.key&&localPoint(p,kicker.side).x>line+1e-7).map(p=>p.key)};
}
export function offsideInvolvement(state,contactPlayer,point) {
  const offside=state.rules.offside;if(!offside)return null;
  if(offside.candidates.includes(contactPlayer.key))return {player:contactPlayer,kind:'touch',snapshot:offside};
  if(contactPlayer.side!==offside.side){
    const challenger=activePlayers(state).find(p=>offside.candidates.includes(p.key)&&distance(p,point)<1.2&&distance(p,contactPlayer)<1.5);
    if(challenger)return {player:challenger,kind:'challenge',snapshot:offside};
  }
  return null;
}
export function opponentDeliberatePlay(profile,controlled) {
  // A save is never a new offside phase. A failed but controlled opportunity to play a pass can be.
  return !profile.shot&&(controlled||profile.relativeSpeed<24&&profile.alignment>.6&&profile.pressureDistance>1);
}
export function outRestart(point,lastSide,state) {
  const {worldPoint}=coordinates(state);
  if(point.y<=1e-7||point.y>=68-1e-7)return {type:'throwIn',side:1-lastSide,spot:{x:clamp(point.x,.1,104.9),y:point.y<34?0:68}};
  const defendingSide=1-scoringSideAt(state,point.x);
  return lastSide===defendingSide
    ?{type:'corner',side:1-defendingSide,spot:{x:point.x<52.5?.1:104.9,y:point.y<34?.1:67.9}}
    :{type:'goalKick',side:defendingSide,spot:worldPoint({x:5.5,y:34},defendingSide)};
}
export function freeKickSpot(point,side,type,state) {
  const {localPoint,worldPoint}=coordinates(state);
  if(type==='penalty')return worldPoint({x:94,y:34},side);
  const own=localPoint(point,side),other=localPoint(point,1-side);
  if(own.x<5.5&&Math.abs(own.y-34)<9.16)return worldPoint({x:5.5,y:clamp(own.y,24.84,43.16)},side);
  if(type==='indirectFreeKick'&&other.x<5.5&&Math.abs(other.y-34)<9.16)return worldPoint({x:5.5,y:clamp(other.y,24.84,43.16)},1-side);
  return {x:clamp(point.x,.1,104.9),y:clamp(point.y,.1,67.9)};
}
export function foulProfile(state,defender,carrier) {
  const {localPoint,worldPoint,direction}=coordinates(state);
  const speed=Math.hypot(defender.vx-carrier.vx,defender.vy-carrier.vy);
  const approach=Math.atan2(defender.y-carrier.y,defender.x-carrier.x);
  const behind=Math.cos(approach-carrier.facing)<-.4;
  const probability=clamp((.025+(100-defender.attributes.tackling)*.001+speed*.008+(behind?.055:0))*(1+(75-defender.attributes.discipline)*.006),.02,.25);
  const goal=worldPoint({x:105,y:34},carrier.side),local=localPoint(carrier,carrier.side);
  if(state.legacyDiscipline){
    const covered=activePlayers(state).some(p=>p.side===defender.side&&p.key!==defender.key&&p.role!=='GK'&&
      (localPoint(p,carrier.side).x>local.x&&Math.abs(p.y-carrier.y)<12||distance(p,carrier)<9));
    const dogso=distance(carrier,goal)<22&&Math.abs(local.y-34)<10&&!covered&&Math.cos(carrier.facing)*direction(carrier.side)>.7;
    return {probability,speed:round(speed),behind,dogso,penalty:inPenaltyArea(carrier,defender.side,state)};
  }
  const players=activePlayers(state),depth=105-local.x,range=distance(carrier,goal);
  const lane=players.filter(p=>p!==defender&&p.key!==carrier.key&&p.active!==false).filter(p=>{
    const at=localPoint(p,carrier.side),ahead=at.x-local.x;
    if(ahead<0||ahead>depth)return false;
    const lineY=local.y+(34-local.y)*ahead/Math.max(.1,depth);
    return Math.abs(at.y-lineY)<3+Math.min(3,ahead*.16);
  });
  const covering=lane.filter(p=>p.side===defender.side&&p.role!=='GK').length;
  const support=lane.filter(p=>p.side===carrier.side&&distance(p,carrier)<16&&
    localPoint(p,carrier.side).x<=local.x+2).length;
  const moving=Math.hypot(carrier.vx,carrier.vy)>1.5;
  const heading=moving?Math.atan2(carrier.vy,carrier.vx):carrier.facing;
  const toward=Math.cos(heading-Math.atan2(goal.y-carrier.y,goal.x-carrier.x));
  const control=state.ball.holder===carrier.key||distance(carrier,state.ball)<1.45;
  // A covering defender may block the carrier's shot while leaving an onside
  // teammate a clear finish across goal. Require an open pass as well.
  const openSquareOption=control&&range<24&&covering===1&&players.some(p=>{
    if(p.side!==carrier.side||p===carrier||p.role==='GK')return false;
    const at=localPoint(p,carrier.side),gap=distance(carrier,p);
    if(at.x<90||at.x>local.x||Math.abs(at.y-34)>9||gap<4||gap>15)return false;
    return !players.some(q=>{
      if(q.side===carrier.side||q===defender)return false;
      const dx=p.x-carrier.x,dy=p.y-carrier.y;
      const t=clamp(((q.x-carrier.x)*dx+(q.y-carrier.y)*dy)/(gap*gap),0,1);
      return distance(q,p)<3||Math.hypot(q.x-carrier.x-t*dx,q.y-carrier.y-t*dy)<1.8;
    });
  });
  const breakaway=range>20&&toward>.8&&moving&&!players.some(p=>{
    if(p.side!==defender.side||p===defender||p.role==='GK')return false;
    const at=localPoint(p,carrier.side);
    return at.x>=local.x-2&&Math.abs(at.y-local.y)<8;
  });
  const opportunity=control&&toward>.55&&(range<=20||range<32&&breakaway)&&Math.abs(local.y-34)<Math.min(16,depth*.6+4)&&(covering===0||openSquareOption);
  // Can a second defender challenge before the next shot? A chaser losing ground cannot provide cover.
  const horizon=clamp((range-8)/16,.25,.95);
  const recovering=!state.legacyBackpassAndFouls&&opportunity&&players.some(p=>{
    if(p.side!==defender.side||p===defender||p.role==='GK')return false;
    const dx=p.x-carrier.x,dy=p.y-carrier.y;
    if(Math.hypot(dx,dy)>7)return false;
    const vx=p.vx-carrier.vx,vy=p.vy-carrier.vy;
    const t=clamp(-(dx*vx+dy*vy)/(vx*vx+vy*vy||1),0,horizon);
    return Math.hypot(dx+vx*t,dy+vy*t)<=1.45||Math.hypot(dx+vx*horizon,dy+vy*horizon)<=1.45+2*horizon*horizon;
  });
  const dogso=opportunity&&!recovering;
  const promising=state.legacyBackpassAndFouls?control&&toward>.35&&range<42&&covering<=Math.min(2,1+support):
    control&&toward>.6&&range<34&&Math.abs(local.y-34)<19&&(covering===0||covering===1&&(range<23||support>0));
  return {probability,speed:round(speed),behind,dogso,promising,goalDistance:round(range),covering,support,openSquareOption,control,
    penalty:inPenaltyArea(carrier,defender.side,state)};
}
export function foulSanction(profile,severityRoll) {
  const rough=profile.roughPlay,ballChallenge=profile.ballChallenge!==false;
  const excessive=(ballChallenge?(profile.speed>11.5?.01:0)+(rough?.009:0):(rough?.07:.035))*(profile.directRedMultiplier??1);
  const reckless=(.09+Math.min(14,profile.speed)*.006+(profile.behind?.04:0)+(rough?.12:0))*(profile.cardMultiplier??1);
  const severity=severityRoll<excessive?'excessive':severityRoll<reckless?'reckless':'careless';
  const penaltyMitigation=profile.penalty&&ballChallenge;
  const card=severity==='excessive'?'red':profile.dogso?(penaltyMitigation?'yellow':'red'):
    severity==='reckless'||profile.promising&&!penaltyMitigation?'yellow':null;
  return {severity,card};
}

export function challengeIntent(defender,profile){
  return profile.penalty?clamp(.45+(defender.attributes.tackling-70)*.004+((defender.attributes.aggression??75)-75)*.002-(profile.behind?.18:0)-Math.max(0,profile.speed-4)*.015,.15,.6):1;
}

export function penaltyChallengeFactor(state,defender,carrier,profile){
  if(!profile.penalty||profile.dogso||state.legacyPenaltyChallenges)return 1;
  const coords=coordinates(state),goal=coords.worldPoint({x:0,y:34},defender.side);
  const goalDistance=distance(carrier,goal);
  const others=activePlayers(state).filter(p=>p.side===defender.side&&p.key!==defender.key&&p.role!=='GK');
  const at=coords.localPoint(carrier,carrier.side);
  // A teammate chasing behind cannot take over an unblocked shot. Keep the
  // normal last-defender decision even when the disciplinary DOGSO test is false.
  if(goalDistance<20&&Math.abs(at.y-34)<13&&Math.cos(carrier.facing)*coords.direction(carrier.side)>.45){
    const blocked=others.some(p=>{
      const q=coords.localPoint(p,carrier.side);
      if(q.x<=at.x)return false;
      const along=(q.x-at.x)/Math.max(.001,FIELD.length-at.x);
      const centre=at.y+(34-at.y)*along;
      return Math.abs(q.y-centre)<=1+FIELD.goalWidth*.5*along;
    });
    if(!blocked)return 1;
  }
  const covered=others.some(p=>distance(p,carrier)<9&&distance(p,goal)<goalDistance);
  const reach=clamp((1.45-distance(defender,carrier))/.8,.2,1);
  const original=reach*(covered?.55:1)*(profile.behind?.65:1);
  if(state.legacyShotSelection)return original;
  // With the shooting lane protected, stay on the feet while chasing a
  // shielded ball or meeting an oncoming carrier at speed.
  const contactRisk=profile.behind?.75:clamp((profile.speed-2)/6,0,1);
  return original*(1-contactRisk*.72);
}

// Explicit dead-ball arrangement, never interpolated as normal running. The actual kick uses normal ball physics.
export function arrangeRestart(state,restart) {
  const {localPoint,worldPoint,direction}=coordinates(state);
  const players=activePlayers(state),own=players.filter(p=>p.side===restart.side);
  const spot=restart.spot,side=restart.side;
  const taker=restart.type==='goalKick'?own.find(p=>p.role==='GK'):
    [...own].filter(p=>p.role!=='GK').sort((a,b)=>restart.type==='penalty'?b.attributes.finishing-a.attributes.finishing:distance(a,spot)-distance(b,spot)||a.key.localeCompare(b.key))[0];
  for(const p of players){p.vx=0;p.vy=0;p.task=null;p.nextTouch=state.time;p.nextTackle=state.time+.5;}
  if(restart.type==='kickoff')for(const p of players){Object.assign(p,worldPoint({...p.anchor,x:Math.min(p.anchor.x,49)},p.side));}
  if(restart.type==='penalty') {
    let i=0;
    for(const p of players){
      if(p.key===taker.key)continue;
      if(p.side!==side&&p.role==='GK')Object.assign(p,worldPoint({x:105,y:34},side));
      else if(p.side===side&&p.role==='GK')Object.assign(p,worldPoint({x:5,y:34},side));
      else {Object.assign(p,worldPoint({x:82-(i%3)*2,y:12+Math.floor(i/3)*7},side));i++;}
    }
  }
  // Provide short options for ground-only restarts (no invented aerial corner outcome).
  const receivers=own.filter(p=>p.key!==taker.key&&p.role!=='GK').sort((a,b)=>distance(a,spot)-distance(b,spot)).slice(0,2);
  if(restart.type!=='penalty')receivers.forEach((p,i)=>{
    const local=localPoint(spot,side);Object.assign(p,worldPoint({x:restart.type==='kickoff'?42+i*5:clamp(local.x+(local.x>82?-10:10+i*5),5,100),y:clamp(local.y+(local.y<34?1:-1)*(6+i*7),4,64)},side));
  });
  if(restart.type==='corner'){
    const tactics=effectiveTactics(state,side);
    if(['near','far'].includes(tactics.setPieceRoutine)||tactics.setPieceCommitment!=='balanced'){
      const count=tactics.setPieceCommitment==='protect'?2:tactics.setPieceCommitment==='attack'?5:3;
      const runners=own.filter(p=>p.role!=='GK'&&p.key!==taker.key).sort((a,b)=>b.attributes.heading+b.attributes.jumping-a.attributes.heading-a.attributes.jumping||a.key.localeCompare(b.key)).slice(0,count);
      const corner=localPoint(spot,side),near=corner.y<34?29:39,far=corner.y<34?39:29;
      runners.forEach((p,i)=>Object.assign(p,worldPoint({x:98-(i%3)*3,y:i===0?(tactics.setPieceRoutine==='far'?far:near):27+i*3},side)));
      if(['near','far'].includes(tactics.setPieceRoutine))restart.cornerTarget=runners[0]?.key;
      const protect=own.filter(p=>p.role!=='GK'&&p.key!==taker.key&&!runners.includes(p)&&!receivers.includes(p)).sort((a,b)=>a.anchor.x-b.anchor.x);
      protect.forEach((p,i)=>Object.assign(p,worldPoint({x:i<2?55:70,y:clamp(12+i*8,4,64)},side)));
    }
  }
  const clearance=restart.type==='throwIn'?2:9.15;
  for(const p of players.filter(p=>p.side!==side)){
    if(restart.type==='penalty')continue;
    if((restart.type==='goalKick'||inPenaltyArea(spot,side,state))&&inPenaltyArea(p,side,state)){
      const local=localPoint(p,side);Object.assign(p,worldPoint({x:18,y:local.y},side));
    }
    if(restart.type==='kickoff'){const local=localPoint(p,p.side);if(local.x>52.5)Object.assign(p,worldPoint({x:48,y:local.y},p.side));}
    if(distance(p,spot)<clearance+.05){
      let dx=p.x-spot.x,dy=p.y-spot.y;if(Math.hypot(dx,dy)<.01){dx=direction(side);dy=.1;}
      const d=Math.hypot(dx,dy);let target={x:clamp(spot.x+dx/d*(clearance+.2),.1,104.9),y:clamp(spot.y+dy/d*(clearance+.2),.1,67.9)};
      // If clipped at a boundary, use a legal inward offset instead.
      if(distance(target,spot)<clearance)target={x:clamp(spot.x+(spot.x<52.5?1:-1)*(clearance+.2),.1,104.9),y:spot.y};
      Object.assign(p,target);
    }
  }
  Object.assign(taker,spot);
  for(const p of players)p.task={type:'setPiece',target:{x:p.x,y:p.y},partners:[],source:state.input.teams[p.side].preset,
    reason:p.key===taker.key?`主罚${RESTART_NAMES[restart.type]}`:p.role==='GK'?'定位球守门站位':'遵守定位球距离，等待球进入比赛',since:state.time,until:state.time};
  return taker;
}
