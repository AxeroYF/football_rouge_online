import {VERSUS_REFEREES} from '../../v4/referees.js';
import {STEP, clamp, distance, round, playerByKey, random} from '../../v4/world.js';
import {captainModifiers} from '../../v4/captaincy.js';
import {effectiveTactics} from '../../v4/tactical-plan.js';
import {activePlayers, foulProfile, foulSanction, challengeIntent as tackleIntent, penaltyChallengeFactor} from '../../v4/rules.js';
import {hold, takeControl} from './possession.js';
import {emit} from './events.js';
import {awardRestart} from './restarts.js';
import {caution, checkMinimumPlayers, penalizeFoul} from './discipline.js';

export function heldStep(match) {
  const s=match.state,carrier=playerByKey(s,s.ball.holder);hold(s,carrier);
  if(carrier.control?.keeperHands)return;
  const opponents=activePlayers(s).filter(p=>p.side!==carrier.side&&distance(p,carrier)<1.45&&p.nextTackle<=s.time)
    .sort((a,b)=>distance(a,carrier)-distance(b,carrier)||a.key.localeCompare(b.key));
  const defender=opponents[0];if(!defender)return;
  const intensity=effectiveTactics(s,defender.side).duelIntensity,rough=intensity==='roughPlay';
  const normalChallenge=!rough;
  const cooldown=defender.yellowCards&&!rough?(normalChallenge?4.8:3.2):2;
  defender.nextTackle=round(s.time+cooldown);
  if(defender.yellowCards&&random(s,'decision')>(rough?.30:.15))return;
  const foul=foulProfile(s,defender,carrier);
  if(normalChallenge&&foul.behind&&!defender.yellowCards)defender.nextTackle=round(s.time+3);
  const referee=VERSUS_REFEREES[s.input.environment?.referee]??VERSUS_REFEREES.standard;
  const leadership=captainModifiers(s,defender.side);foul.probability*=leadership.foulMultiplier;
  foul.cardMultiplier=leadership.cardMultiplier;foul.directRedMultiplier=leadership.directRedMultiplier;
  if(carrier.penaltyDraw){foul.drawTraitMultiplier=foul.penalty?carrier.penaltyDraw.penaltyMultiplier:carrier.penaltyDraw.foulMultiplier;foul.probability=clamp(foul.probability*foul.drawTraitMultiplier,.02,.5);}
  foul.roughPlay=rough;
  foul.probability=clamp(foul.probability*(rough?1.35:1)*referee.foul,.01,.55);
  const restraint=(normalChallenge&&!foul.penalty&&foul.behind) ? .48 : 1;
  if(normalChallenge&&!foul.behind)foul.probability*=.72;
  const challengeIntent=restraint*tackleIntent(defender,foul)*(intensity==='cautious'?.65:1)*penaltyChallengeFactor(s,defender,carrier,foul);
  if(challengeIntent<1&&random(s,'decision')>challengeIntent){
    emit(match,'contain',defender,{text:`${defender.name}${foul.penalty?'在禁区内':''}保持压迫`,reason:'近身不等于必须出脚；结合抢断能力、身后接近和相对速度避免高风险争抢',contactDistance:distance(defender,carrier),challengeIntent});return;
  }
  const foulRoll=random(s,'execution');
  if(foulRoll<foul.probability){
    foul.ballChallenge=random(s,'decision')>=(rough?.24:.025);
    const severityRoll=random(s,'execution');
    penalizeFoul(match,defender,carrier,{...foul,roll:foulRoll,severityRoll},foulSanction(foul,severityRoll),s.time+STEP);return;
  }
  if(foul.penalty&&carrier.penaltyDraw?.simulationYellowChance>0&&random(s,'execution')<carrier.penaltyDraw.simulationYellowChance){
    const time=s.time+STEP,reason='跳水王子在禁区内假摔，被裁判识破';
    caution(match,carrier,reason,time,`${carrier.name}触发「跳水王子」，因假摔被出示黄牌`);
    awardRestart(match,'indirectFreeKick',defender.side,carrier,reason,time,carrier.active?'yellow':'red');
    checkMinimumPlayers(match,time);
    return;
  }
  const probability=clamp(.32+(defender.attributes.tackling-carrier.attributes.decisions)/180-(carrier.attributes.dribbling-75)*.002+(defender.attributes.strength-carrier.attributes.strength)*.001,.12,.72);
  if(random(s,'execution')<probability) {
    s.stats[defender.side].tackles++;
    emit(match,'tackle',defender,{time:round(s.time+STEP),text:`${defender.name}近身夺回球权`,from:carrier.key,
      reason:'进入近身争夺范围后，结合抢断与持球判断进行对抗',contactDistance:distance(defender,carrier),probability});
    takeControl(match,defender,s.time+STEP,'tackle');
  }
}
