import {round, worldPoint, coordinates, playerByKey} from '../../v4/world.js';
import {restartTiming} from '../../v4/period-clock.js';
import {dutyFor} from '../../v4/execution.js';
import {shotOpportunity} from '../../v4/opportunity.js';
import {effectiveTactics} from '../../v4/tactical-plan.js';
import {actionCandidates} from '../ai/utility-scorer.js';
import {activePlayers, freeKickSpot, arrangeRestart, RESTART_NAMES} from '../../v4/rules.js';
import {hold} from './possession.js';
import {emit, record} from './events.js';
import {syncTacticalPlans} from '../tactics/plans.js';
import {release} from './kicking.js';

export function awardRestart(match,type,side,spot,reason,time=match.state.time,card=null) {
  if(!RESTART_NAMES[type])throw new Error('未知定位球');
  const s=match.state,timing=restartTiming(type,card);s.phase='restart';s.restart={type,side,reason,spot:freeKickSpot(spot,side,type,s),startedAt:time,
    until:round(time+timing.delay),lossStart:round(time+timing.normal),lossAccrued:0,lossCause:timing.cause};
  s.pendingPenalty=type==='penalty'?{side,kicker:null,kicked:false}:null;
  s.transition=null;s.coordination=[{},{}];
  s.rules={offside:null,restartTouch:null};
  s.ball={...s.ball,mode:'dead',holder:null,flight:null,z:0,vz:0,airborne:false,vx:0,vy:0};
  emit(match,'stoppage',null,{time:round(time),text:RESTART_NAMES[type],reason,side,restartType:type,spot:s.restart.spot});
}
export function beginRestart(match) {
  const s=match.state,r=s.restart;s.restartSerial++;
  syncTacticalPlans(match);
  const {worldPoint}=coordinates(s);
  const carrier=arrangeRestart(s,r);
  hold(s,carrier);s.phase='playing';s.restart=null;
  s.rules.restartTouch={type:r.type,kicker:carrier.key,side:r.side};
  emit(match,'restart',carrier,{text:`${s.input.teams[carrier.side].name}执行${RESTART_NAMES[r.type]}`,reason:r.reason,restartType:r.type,spot:r.spot,lostSeconds:r.lossAccrued??0});
  if(r.type==='penalty')s.pendingPenalty={side:r.side,kicker:carrier.key,kicked:true};
  const candidates=actionCandidates(s,carrier,{goalKick:r.type==='goalKick',allowTargetBall:r.type==='goalKick'&&dutyFor(s,carrier)==='ballPlayingGoalkeeper'});
  const shot=r.type==='penalty'||r.type==='directFreeKick'&&candidates[0].type==='shot';
  const opportunity=shot?shotOpportunity(s,carrier):null;
  let choice=shot?{type:'shot',utility:opportunity.utility,target:opportunity.target,opportunity:opportunity.evidence,reason:`${RESTART_NAMES[r.type]}直接射门：${opportunity.reason}`}:
    candidates.find(c=>c.type==='pass')??(()=>{const receiver=activePlayers(s).find(p=>p.side===r.side&&p.key!==carrier.key);return {type:'pass',to:receiver.key,target:{x:receiver.x,y:receiver.y},utility:0,reason:'定位球交给队友'};})();
  if(r.cornerTarget){const receiver=playerByKey(s,r.cornerTarget);choice={type:'pass',to:receiver.key,target:{x:receiver.x,y:receiver.y},trajectory:'loft',intent:'cross',utility:choice.utility,
    reason:`执行赛前${effectiveTactics(s,r.side).setPieceRoutine==='far'?'远点':'近点'}角球套路；按实际高球触球争顶，其他队员保留二点与反击保护`};}
  const legal=candidates.filter(c=>r.type==='penalty'?c.type==='shot':c.type==='pass'||r.type==='directFreeKick'&&c.type==='shot');
  release(match,carrier,choice,[choice,...legal.filter(c=>c!==choice)],r.type);
  record(match);
}
