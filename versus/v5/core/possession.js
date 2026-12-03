import {distance, round} from '../../v4/world.js';
import {controlPlan} from '../ai/tempo.js';
import {changePossession} from '../ai/phase-machine.js';
import {emit} from './events.js';

export function hold(state,p) {
  const previous=state.ball;
  state.ball={mode:'held',holder:p.key,x:p.x,y:p.y,z:0,vx:p.vx,vy:p.vy,flight:null};
  if(previous?.holder===p.key && previous.carryTarget)state.ball.carryTarget=previous.carryTarget;
  if(previous?.mode==='held'&&previous.holder===p.key&&previous.carryMark){
    state.ball.carryMark=previous.carryMark;
    if(previous.carryTurn&&distance(p,previous.carryTurn)>.75)state.ball.carryTurn=previous.carryTurn;
  }
  state.lastOwner=p.side;
}
export function takeControl(match,p,time,cause) {
  const s=match.state,previous=s.transition;
  const flight=s.ball.flight;
  if (cause==='receive' && flight?.kind==='pass' && flight.side===p.side) {
    s.lastReception={from:flight.from,to:p.key,decisionId:flight.decisionId,at:round(time),restart:s.restartSerial};
  } else s.lastReception=null;
  s.rules.offside=null;
  const transition=changePossession(s,p.side,time,cause);
  if(transition) {
    s.stats[p.side].transitions++;
    if(previous?.from===p.side&&previous.lossMode==='counterPress'&&time<=previous.at+(previous.counterPressSeconds??3))s.stats[p.side].counterPressRecoveries++;
    emit(match,'transition',p,{time:round(time),text:`${s.input.teams[p.side].name}获得控制，攻守转换`,
      reason:transition.lossMode==='counterPress'?'丢球方附近有队友支援，启动'+(transition.counterPressSeconds??3)+'秒反抢，得球方寻找出口':'丢球方先回撤恢复结构，得球方寻找向前出口',transition:structuredClone(transition)});
  }
  hold(s,p);p.control=controlPlan(s,p,time);
  if(cause==='save'){
    p.control.keeperHands=true;
    p.control.target={x:p.x,y:p.y};
    p.control.until=round(time+Math.max(2.4,p.control.duration));
  }
  p.nextDecision=p.control.until;
}
