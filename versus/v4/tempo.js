import {clamp,distance,round,coordinates} from './world.js';
import {dutyFor} from './execution.js';
import {activePlayers,offsideSnapshot} from './rules.js';
import {effectiveTactics,tacticalMode} from './tactical-plan.js';
import {hasWideMidfield,openShortPass} from './coordination.js';

function canReleaseUnderPressure(state,player,opponents){
  if(opponents.filter(q=>distance(player,q)<14).length<2)return true;
  const offside=offsideSnapshot(state,player).candidates;
  return activePlayers(state).some(q=>{
    if(q.side!==player.side||q===player||q.role==='GK'||offside.includes(q.key))return false;
    const d=distance(player,q);
    if(d<4||d>21||opponents.some(p=>distance(p,q)<3.5))return false;
    const facing=Math.cos(player.facing-Math.atan2(q.y-player.y,q.x-player.x));
    return facing>.2&&openShortPass(player,q,opponents);
  });
}

export function controlPlan(state,player,time){
  const opponents=activePlayers(state).filter(p=>p.side!==player.side);
  const nearest=Math.min(...opponents.map(p=>distance(p,player)));
  const tactics=effectiveTactics(state,player.side);
  let duration=(nearest<3?1.0:2.0+(1-tactics.directness)*1.8)*(tactics.clockManagement==='quick'?.8:tactics.clockManagement==='slow'?1.25:1)*(1+(.5-tactics.tempo)*.8);
  const {worldPoint,localPoint}=coordinates(state),local=localPoint(player,player.side);
  // A supporting receiver can prepare a short release before the marker arrives.
  // Keep the normal hold time for keepers, deliberate time-wasting and open space.
  if(!state.legacyMidfieldSupport&&player.role!=='GK'&&tactics.clockManagement!=='slow'&&
     local.x>25&&nearest<10&&(tactics.chanceCreation==='patient'||
     hasWideMidfield(state.input.teams[player.side],tacticalMode(state,player.side)))&&
     canReleaseUnderPressure(state,player,opponents)){
    const touch=clamp(1.55-(player.attributes.firstTouch-65)*.012,.85,1.8);
    duration=Math.min(duration,touch+clamp((nearest-3)/7,0,1)*.65);
  }
  if(dutyFor(state,player)==='advancedForward'&&local.x>=84&&Math.abs(local.y-34)<14){
    // After a successful touch, reassess before the shooting lane closes.
    // A striker receiving with their back to goal still needs time to turn.
    const goal=worldPoint({x:105,y:34},player.side);
    const facing=Math.cos(player.facing-Math.atan2(goal.y-player.y,goal.x-player.x));
    const settle=clamp(1.0-(player.attributes.firstTouch-65)*.009,.55,1.2);
    duration=Math.min(duration,settle+.45*(1-facing));
  }
  return {at:round(time),until:round(time+duration),duration:round(duration),pressureDistance:round(nearest),
    target:worldPoint({x:Math.min(101,local.x+.8),y:local.y},player.side)};
}
export function readyToDecide(state,player){
  if(player.nextDecision<=state.time)return true;
  // Pressure permits a quick outlet after a real first touch, not instantaneous repeated passing.
  if(!player.control||player.control.keeperHands||state.time<player.control.at+.8)return false;
  return activePlayers(state).some(p=>p.side!==player.side&&distance(p,player)<2);
}
// Measure displacement from a chosen carry, including lateral and backward movement.
export function stationaryCarryTime(state,player){
  const mark=state.ball.carryMark;
  if(!mark||state.ball.mode!=='held'||state.ball.holder!==player.key||distance(player,mark)>=1)return 0;
  return state.time-mark.at;
}
export function noteCarry(state,player){
  if(state.legacyStationaryCarry||player.role==='GK')return;
  const ball=state.ball;
  if(!ball.carryMark||distance(player,ball.carryMark)>=1){
    ball.carryMark={x:player.x,y:player.y,at:state.time};
  }else if(stationaryCarryTime(state,player)>=4.8&&!ball.carryTurn){
    // No outlet won the decision. Step back and across to open a new passing angle.
    const {localPoint,worldPoint}=coordinates(state),p=localPoint(player,player.side);
    ball.carryTurn=worldPoint({x:clamp(p.x-3,4,101),y:p.y+(p.y<=34?5:-5)},player.side);
  }
}
export function updateProgress(state){
  const holder=state.players.find(p=>p.key===state.ball.holder);if(!holder)return;
  const x=coordinates(state).localPoint(holder,holder.side).x,old=state.progress;
  if(!old||old.side!==holder.side||old.restartSerial!==state.restartSerial)state.progress={side:holder.side,maxX:x,at:state.time,restartSerial:state.restartSerial};
  else if(x>old.maxX+3){old.maxX=x;old.at=state.time;}
  if(state.legacyDeepBuildUp)return;
  const progress=state.progress;
  if(x>15){
    if(progress.deepBuildUp)delete progress.deepBuildUp;
    return;
  }
  const run=progress.deepBuildUp??={since:state.time,receptions:0,lastPassAt:null};
  // Count a completed pass once, even if the receiver holds it for many ticks.
  const pass=state.lastPass;
  if(pass?.side===holder.side && pass.to===holder.key && pass.at>=run.since && pass.at!==run.lastPassAt){
    run.receptions++;
    run.lastPassAt=pass.at;
  }
}
// Retreating from midfield starts a new wait. A just-completed backpass on
// its own should never change how the next receiver builds from the back.
export function deepBuildUpBonus(state,side,pressureDistance,tactics){
  const progress=state.progress;
  const run=progress?.deepBuildUp;
  if(state.legacyDeepBuildUp || progress?.side!==side || !run || run.receptions<8 ||
     tactics.clockManagement==='slow' || pressureDistance<=7)return 0;
  const secondsWithoutProgress=state.time-Math.max(progress.at,run.since);
  return clamp((secondsWithoutProgress-20)/30,0,1)*clamp((pressureDistance-7)/3,0,1);
}
export function progressUrgency(state,side){
  const p=state.progress;if(!p||p.side!==side)return 0;
  const tactics=effectiveTactics(state,side),patience=tactics.clockManagement==='slow'?1.5:tactics.clockManagement==='quick'?.7:1;
  return Math.max(0,Math.min(1,(state.time-p.at-3*patience)/(6*patience)))*.18;
}
