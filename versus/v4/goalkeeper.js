import {clamp,coordinates,distance,STEP} from './world.js';
import {tacticalMode} from './tactical-plan.js';

export function distributionStyle(state,side,tactics){
  const plan=state.input.teams[side].sourcePlans?.[tacticalMode(state,side)];
  const style=plan?.possessionStyle??plan?.style;
  const instruction=!plan?.tacticalModelVersion?plan?.inPossession:null;
  if(['longBall','vertical'].includes(style)||['longBall','vertical'].includes(instruction))return 'direct';
  if(style==='possession'||instruction==='shortPassing')return 'short';
  return tactics.directness>=.64?'direct':tactics.directness<=.38?'short':'balanced';
}

// Interpolate continuously between a short combination and a long kick.
export function keeperPassSkill(attributes,range){
  const short=attributes.shortPassing??attributes.passing;
  const long=attributes.longPassing??attributes.passing;
  const kick=attributes.goalkeeperKicking??attributes.passing;
  const weight=clamp((range-22)/22,0,1);
  return short*(1-weight)+(long*.72+kick*.28)*weight;
}

// Use the same ground speed when leading a moving keeper and when kicking to him.
export function groundPassSpeed(skill,range,toKeeper){
  const speed=22+skill*.035;
  return toKeeper?Math.min(speed,10+range*.34):speed;
}

function arrival(player,point){
  const d=distance(player,point);
  if(d<.7)return 0;
  const speed=(3.4+player.attributes.pace*.043)*(.65+.35*player.fitness/100);
  const accel=2+player.attributes.acceleration*.045;
  const toward=clamp(((point.x-player.x)*player.vx+(point.y-player.y)*player.vy)/d,-speed,speed);
  const accelerate=(speed-toward)/accel,travel=(speed+toward)*accelerate/2;
  return d<=travel?(Math.sqrt(toward*toward+2*accel*d)-toward)/accel:accelerate+(d-travel)/speed;
}

// One decision for keeper and back line. Results are targets only; the physics
// step still decides contact, possession and whether a shot beats the keeper.
export function sweeperIntervention(state,keeper,backs,opponents,holder,tactics,previous){
  const {localPoint,worldPoint,direction}=coordinates(state),side=keeper.side;
  const ball=state.ball,at=localPoint(ball,side),flight=ball.flight;
  const limit=18+8*tactics.lineHeight+3*tactics.press;
  if(state.shootout||flight?.restartType||flight?.kind==='shot'||holder?.side===side||flight?.side===side)return null;
  if(holder){
    if(at.x<2||at.x>limit||Math.abs(at.y-34)>15||holder.role==='GK')return null;
    const stop={x:clamp(at.x*.62,2.2,16),y:34+(at.y-34)*.65};
    const point=worldPoint(stop,side),keeperTime=arrival(keeper,point);
    // A defender on the shooting line or close enough to challenge keeps the job.
    if(backs.some(p=>{
      const q=localPoint(p,side);
      const laneY=34+(at.y-34)*q.x/at.x;
      return distance(p,holder)<4||q.x<=at.x&&Math.abs(q.y-laneY)<3.5||
        arrival(p,holder)<Math.min(1.8,keeperTime+.35);
    }))return null;
    return {kind:'contain',keeper:keeper.key,threat:holder.key,target:point};
  }
  if(ball.mode!=='loose'&&flight?.trajectory!=='ground')return null;
  if(at.x>limit+35||Math.abs(at.y-34)>26||flight&&ball.vx*direction(side)>-1)return null;
  const horizon=Math.min(2.4,flight?flight.endsAt-state.time:2.4);
  for(let t=STEP;t<=horizon+.001;t+=STEP){
    const travel=ball.mode==='loose'&&!ball.airborne?(1-Math.exp(-1.5*t))*STEP/(1-Math.exp(-1.5*STEP)):t;
    const point={x:ball.x+ball.vx*travel,y:ball.y+ball.vy*travel},local=localPoint(point,side);
    if(local.x<.5||local.x>104.5||local.y<.5||local.y>67.5)break;
    // A teammate or striker able to touch an earlier part of the flight
    // invalidates a race to a later point, even if the keeper wins there.
    const first=Math.min(...backs.map(p=>arrival(p,point)));
    const rival=Math.min(...opponents.filter(p=>p.key!==flight?.from).map(p=>arrival(p,point)));
    // On an uncontested second ball a recovering defender can collect while the keeper screens.
    if(ball.mode==='loose'&&local.x>8&&first<2.5&&first+.5<rival)return null;
    const eta=arrival(keeper,point),margin=previous?.kind==='intercept'?.1:.3;
    if(local.x<=limit&&Math.abs(local.y-34)<19&&eta<=t+.08&&eta+margin<Math.min(first,rival))
      return {kind:'intercept',keeper:keeper.key,threat:flight?.to??null,target:point};
    if(Math.min(first,rival)<=t)break;
  }
  return null;
}
