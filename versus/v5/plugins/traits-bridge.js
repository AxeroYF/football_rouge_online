import {refreshPlayerEffects} from '../../v4/player-effects.js';
import {emit} from '../core/events.js';

function traitAnnouncer(match,time){
  return (player,text,level)=>emit(match,'traitActivated',player,{time,text,level,traitOpening:true});
}
export function refreshEffectsWithBroadcast(match,time){
  const state=match.state,previous=state.activeBonds?.slice();
  const changes=refreshPlayerEffects(state,traitAnnouncer(match,time));
  for(const {side} of changes){
    const team=state.input.teams[side];
    for(const bond of state.activeBonds[side]){
      if(previous?.[side]?.some(old=>old.id===bond.id))continue;
      const label=bond.name ?? bond.id;
      const text=state.nextEventId%2
        ? `羁绊亮灯！${team.name}在场激活战术羁绊【${label}】，全队攻防默契度拉满！`
        : `化学反应生效！${team.name}凑齐【${label}】联动配置，场上配合明显提速！`;
      emit(match,'bondActive',null,{time,side,text});
    }
  }
  return changes;
}
export function announceTrailingCaptain(match,side,time){
  const state=match.state,team=state.input.teams[side];
  const deficit=state.score[1-side]-state.score[side];
  const inspiring=team.captainStyle==='inspiring';
  if(deficit<(inspiring?1:2))return;
  const captain=state.players.find(p=>p.side===side && p.id===team.captainId && p.active && !p.injury);
  if(!captain || captain.captainBossAnnounced || captain.encouragedTeam)return;
  captain.encouragedTeam=true;
  const text=inspiring
    ? `队长开启吹风机！落后中的 ${captain.name}怒吼一声「激情鼓舞」，${team.name}全队打满鸡血发起反扑！`
    : `定海神针！逆境之下队长 ${captain.name}频频挥手稳定军心，号召${team.name}重整阵脚！`;
  emit(match,'captainBoost',captain,{time,text});
}
export function refreshMatchPlayerEffects(match,time=match.state.time){
  for(const effects of refreshEffectsWithBroadcast(match,time)){
    emit(match,'playerEffectsChanged',null,{time,side:effects.side,text:'球员特性与在场羁绊更新',reason:'按当前打法、人数与场上位置重新计算',effects});
  }
}
