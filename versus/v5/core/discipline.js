import {classifyFoulContact, contactInjuryRisk} from '../../v4/injury.js';
import {chinaTraitLine} from '../../v4/china-trait-commentary.js';
import {clamp, round, clockSnapshot, random} from '../../v4/world.js';
import {snapshot} from './world.js';
import {activePlayers} from '../../v4/rules.js';
import {emit} from './events.js';
import {awardRestart} from './restarts.js';
import {resolvePassiveExit, injurePlayer} from '../plugins/availability.js';

export function dismiss(match,player,reason,time=match.state.time,bookingLine='',discipline={}){
  const s=match.state;player.active=false;player.status='sentOff';player.vx=0;player.vy=0;s.stats[player.side].redCards++;
  emit(match,'redCard',player,{time:round(time),text:player.name+(discipline.cardKind==='secondYellow'?'两黄变红':'被红牌罚下')+bookingLine,
    reason,cardKind:'direct',position:{x:player.x,y:player.y},...discipline,...(bookingLine?{traitNarration:true}:{})});
  resolvePassiveExit(match,player,'red',time);
}
export function caution(match,player,reason,time,text,bookingLine='',discipline={}){
  player.yellowCards++;match.state.stats[player.side].yellowCards++;
  emit(match,'yellowCard',player,{time:round(time),text:(text??`${player.name}被出示黄牌`)+bookingLine,reason,yellowCards:player.yellowCards,...(bookingLine?{traitNarration:true}:{})});
  if(player.yellowCards<2)return;
  if(player.redCardImmune)emit(match,'traitActivated',player,{time,text:`${player.name}累计黄牌后仍留场`,reason:'既有红牌免疫特性阻止两黄升级，黄牌统计保留'});
  else dismiss(match,player,'累计两张黄牌，'+reason,time,'',{...discipline,cardKind:'secondYellow'});
}
export function checkMinimumPlayers(match,time){
  const s=match.state;
  if(s.phase!=='finished'&&[0,1].some(side=>activePlayers(s).filter(p=>p.side===side).length<7)){s.phase='finished';s.abandoned=true;emit(match,'abandoned',null,{time:round(time),text:'人数不足，比赛终止',reason:'一方场上少于7人；不自动写入正式赛果'});}
}
export function penalizeFoul(match,defender,carrier,profile,sanction,time=match.state.time) {
  const s=match.state;s.stats[defender.side].fouls++;
  const contactLevel=classifyFoulContact(profile,random(s,'contact'));
  const coach=s.input.teams[defender.side].headCoach;
  const cardRate=coach?.tacticEnabled ? coach.cardToleranceMultiplier ?? 1 : 1;
  if(cardRate<1 && ['yellow','red'].includes(sanction.card) && random(s,'decision')>=cardRate){
    sanction={...sanction,originalCard:sanction.card,card:sanction.card==='red'?'yellow':null,exception:'coachTolerance'};
  }
  if(defender.redCardImmune&&sanction.card==='red'){sanction={...sanction,card:'yellow',originalCard:'red',exception:'redCardImmune'};emit(match,'traitActivated',defender,{time,text:`${defender.name}的红牌免疫生效`,reason:'既有游戏特性将本次直接红牌降为黄牌；此为特性规则例外'});}
  const action=profile.ballChallenge===false?'非争球接触':'争球犯规';
  const severity=sanction.severity==='excessive'?(profile.ballChallenge===false?'暴力行为':'严重犯规'):sanction.severity==='reckless'?'鲁莽动作':'草率动作';
  const reasons=[action,severity];
  if(profile.dogso)reasons.push('破坏明显进球机会');
  else if(profile.promising)reasons.push('阻止有希望的进攻');
  if(sanction.exception)reasons.push(sanction.exception==='coachTolerance'?'教练特性减轻处罚':'红牌免疫生效');
  const reason=reasons.join('，');
  const foulEvent=emit(match,'foul',defender,{time:round(time),text:`${defender.name}对${carrier.name}犯规`,reason,
    victim:carrier.key,foul:profile,sanction,...(contactLevel?{contactLevel}:{}),position:{x:carrier.x,y:carrier.y}});
  const discipline={foulId:foulEvent.id,victim:carrier.key,victimPosition:{x:carrier.x,y:carrier.y}};
  const bookingLine = defender.redemption && ['yellow','red'].includes(sanction.card)
    ? '。'+chinaTraitLine('booking',s.input.seed,defender.side,defender.id,{player:defender.name}) : '';
  if(sanction.card==='yellow')caution(match,defender,reason,time,undefined,bookingLine,discipline);
  if(sanction.card==='red'){
    dismiss(match,defender,reason,time,bookingLine,discipline);
  }
  const type=profile.penalty?'penalty':'directFreeKick';
  awardRestart(match,type,carrier.side,carrier,profile.penalty?'防守方在本方禁区内接触犯规':'接触犯规，原地直接任意球',time,defender.active===false?'red':sanction.card);
  const baseInjuryChance=contactInjuryRisk(contactLevel,profile.speed??0,carrier.fitness,profile.roughPlay );
  const injuryMultiplier=Number(carrier.injuryRateMultiplier ?? 1);
  const injuryChance=clamp(baseInjuryChance*injuryMultiplier,0,contactLevel?1:.055);
  if(contactLevel)foulEvent.contactInjuryChance=carrier.injuryImmune?0:injuryChance;
  const injuryRoll=carrier.injuryImmune ? 1 : random(s,'availability');
  if(!carrier.injuryImmune&&injuryRoll<injuryChance)injurePlayer(match,carrier,{time,impactSpeed:profile.speed,contactLevel,foulId:foulEvent.id});
  else if(!carrier.injuryImmune&&injuryMultiplier<1&&injuryRoll<baseInjuryChance)emit(match,'traitActivated',carrier,{time,text:`${carrier.name}凭借高耐受伤属性硬扛对抗，免于本次伤退`,reason:'耐受伤属性减免伤病'});
  checkMinimumPlayers(match,time);
  if(match.recording){const frame=snapshot(s);frame.time=round(time);frame.clock=clockSnapshot(s,time);match.frames.push(frame);}
}
