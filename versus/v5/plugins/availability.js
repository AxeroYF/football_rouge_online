import {contactInjuryRisk, rollInjuryRounds, medicalInjuryDelta, finalInjuryRounds} from '../../v4/injury.js';
import {clamp, round, playerByKey, random} from '../../v4/world.js';
import {applyPassiveExit} from '../../v4/availability.js';
import {activePlayers} from '../../v4/rules.js';
import {emit} from '../core/events.js';
import {refreshMatchPlayerEffects} from './traits-bridge.js';

export function resolvePassiveExit(match,departed,cause,time){
  const s=match.state,result=applyPassiveExit(s,departed,cause);
  if(result.status==='ignored')return result;
  const incoming=playerByKey(s,result.incoming),outgoing=playerByKey(s,result.outgoing);
  if(result.status==='substituted')emit(match,'substitution',incoming,{time,text:`${incoming.name}替换${outgoing.name}${cause==='red'?'，接管门将职责':''}`,reason:cause==='red'?'门将被罚下，被动换下一名外场球员；场上仍少一人':'无法继续比赛，按位置匹配和体能选择可用替补',cause,departed:departed.key,outgoing:outgoing.key,used:s.stats[departed.side].substitutions});
  else if(result.status==='emergencyKeeper')emit(match,'emergencyKeeper',incoming,{time,departed:departed.key,text:`${incoming.name}临时担任门将`,reason:'没有可用的门将替补，由场上球员接管；不增加人数、不占换人名额',cause,failure:result.failure});
  else if(result.failure)emit(match,'replacementUnavailable',departed,{time,text:'本次伤退无法完成替补换人',reason:'没有满足名额、位置或体能要求的替补，暂时少一人',failure:result.failure});
  refreshMatchPlayerEffects(match,time);
  return result;
}
export function injurePlayer(match,player,{time=match.state.time,cause='contact',injuryRounds=null,impactSpeed=0,contactLevel,foulId,deferAbandonment=false}={}){
  const s=match.state;
  if(!['restart','halftime'].includes(s.phase))throw new Error('伤退须先进入死球处理');
  if(!player?.active||player.injury)return {status:'ignored'};
  const forcedSelf = cause === "kungfuSelf";
  if(!forcedSelf && player.injuryImmune){emit(match,'traitActivated',player,{time,text:`${player.name}免于本次伤退`,reason:'已生效的伤病免疫特性'});return {status:'immune'};}
  const originalCause=cause;
  const protector=!forcedSelf && activePlayers(s).find(p=>p.side===player.side&&p.key!==player.key&&p.injuryTransfer);
  if(protector){emit(match,'traitActivated',protector,{time,text:`${protector.name}承担队友的伤情`,reason:'已生效的团队伤情转移特性',protectedPlayer:player.key});player=protector;cause='traitTransfer';
    if(player.injuryImmune)return {status:'immune'};}
  const rawInjuryRounds = Number.isFinite(injuryRounds) && injuryRounds > 0
    ? Math.max(1, Math.round(injuryRounds))
    : rollInjuryRounds(player, originalCause, impactSpeed, random(s, 'availability'),contactLevel);
  const coachDelta = medicalInjuryDelta(s.input.teams[player.side].headCoach);
  const rounds = forcedSelf ? 2 : finalInjuryRounds(rawInjuryRounds, coachDelta, player.injuryMaxRounds);
  const severity = rounds === 1 ? 'minor' : rounds === 2 ? 'moderate' : 'severe';
  const severityLabel = {minor:'轻度伤停', moderate:'中度伤停', severe:'重度伤停'}[severity];
  const reducedByMedical = rounds < rawInjuryRounds;
  player.active=false;player.status='injured';player.vx=0;player.vy=0;
  player.injury={time:round(time),cause,injuryRounds:rounds,rawInjuryRounds,severity,severityLabel,...(contactLevel?{contactLevel,foulId}:{}),
    coachDeltaApplied:coachDelta < 0,reducedByMedical,unableToContinue:true};
  s.stats[player.side].injuries++;
  const medicalNote = reducedByMedical ? '（医疗/耐受伤减免）' : '';
  emit(match,'injury',player,{time,text:`${player.name}遭遇${severityLabel}，预计缺阵 ${rounds} 轮${medicalNote}，无法继续比赛`,
    reason:'伤退后按被动换人规则处理',injury:structuredClone(player.injury)});
  const result=resolvePassiveExit(match,player,'injury',time);
  if(s.restart){s.restart.until+=45;s.restart.lossCause='injuryAndRestart';}
  if (!deferAbandonment) checkInjuryAbandonment(match,time);
  return result;
}
export function checkInjuryAbandonment(match,time=match.state.time){
  const s=match.state;
  if([0,1].some(side=>activePlayers(s).filter(p=>p.side===side).length<7)){s.phase='finished';s.abandoned=true;emit(match,'abandoned',null,{time,text:'人数不足，比赛终止',reason:'伤退后不足7人，不自动写入正式赛果'});}
}

export const contactInjuries = {
  id:'contact-injuries',
  hooks:{foulContact(match,{carrier,profile,contactLevel,time,foulEvent}) {
    const baseInjuryChance=contactInjuryRisk(contactLevel,profile.speed??0,carrier.fitness,profile.roughPlay);
    const injuryMultiplier=Number(carrier.injuryRateMultiplier ?? 1);
    const injuryChance=clamp(baseInjuryChance*injuryMultiplier,0,contactLevel?1:.055);
    if(contactLevel)foulEvent.contactInjuryChance=carrier.injuryImmune?0:injuryChance;
    const injuryRoll=carrier.injuryImmune ? 1 : random(match.state,'availability');
    if(!carrier.injuryImmune&&injuryRoll<injuryChance)injurePlayer(match,carrier,{time,impactSpeed:profile.speed,contactLevel,foulId:foulEvent.id});
    else if(!carrier.injuryImmune&&injuryMultiplier<1&&injuryRoll<baseInjuryChance)emit(match,'traitActivated',carrier,{time,text:`${carrier.name}凭借高耐受伤属性硬扛对抗，免于本次伤退`,reason:'耐受伤属性减免伤病'});
  }},
};
