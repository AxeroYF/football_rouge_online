import {roleGroup} from '../shared/football/schema.js';
import {inferElevenBoardRoles} from './public/formation-rules.js';
import {V2_PLAYER_ATTRIBUTE_KEYS,V2_PLAYER_DUTY_ATTRIBUTE_WEIGHTS,v2BestPlayerDuty,v2PlayerDutySuitability} from './public/v2-player-duty-options.js';
import {matchesTraitCondition} from './v4/player-effects.js';
import {V2_MATCH_PARAMETERS} from './v2/match-parameters-v2.js';
import {YDL_V2_WEATHER} from './v2/ydl-league-engine-adapter.js';
import {draftStyleScore} from './team-draft.js';

export function isAiSponsorTrait(trait){
  return trait?.id==='sponsor-entry'||trait?.rules?.some(rule=>rule.hook==='sponsorEntry');
}

const keeperWeights={goalkeeping:.35,reflexes:.25,positioning:.15,decisions:.1,agility:.1,passing:.05};
function playerJob(team,plan,player){
  const preset=plan.positionPreset??'position1',board=team.positionPresets?.[preset]??team.positions??{};
  const roles=inferElevenBoardRoles(Object.entries(board).map(([id,position])=>({id,position})),team.formationLinePresets?.[preset]);
  const role=roles[player.id]??player.role;
  const duties=plan.playerDuties??{};
  let duty=duties[player.id];
  if(!duty&&role!=='GK'){
    // Reserves cover a job this board actually uses when the role is available.
    const alternatives=[...new Set(Object.values(duties))].map(id=>({id,score:v2PlayerDutySuitability(player,role,id)}));
    duty=alternatives.filter(d=>d.score!=null).sort((a,b)=>b.score-a.score)[0]?.id??v2BestPlayerDuty(player,role)?.id;
  }
  return {role,weights:V2_PLAYER_DUTY_ATTRIBUTE_WEIGHTS[duty]??(role==='GK'?keeperWeights:{})};
}

// Representative phases for selection only. The match engine resolves the actual conditions.
const situations=[
  ['level',15,.35],['level',60,.15],['leading',45,.1],['leading',75,.15],
  ['trailing',45,.1],['trailing',75,.15],['level',105,.025],
];
const weatherWeights=Object.entries(V2_MATCH_PARAMETERS.environment.weatherWeights);
const weatherTotal=weatherWeights.reduce((sum,[,weight])=>sum+weight,0);
function availability(when,context,job){
  if(!when)return 1;
  if(!when.weather&&when.precipitationGte==null)return Number(matchesTraitCondition(when,context,job));
  return weatherWeights.reduce((sum,[weather,weight])=>sum+(matchesTraitCondition(when,{...context,weather,
    precipitation:YDL_V2_WEATHER[weather].precipitation},job)?weight/weatherTotal:0),0);
}

function ruleValue(rule,job,player,team,plan){
  const {weights,role}=job;
  switch(rule.hook){
    case 'attribute':{
      const attributes=rule.add??{};
      const dutyGain=Object.entries(attributes).reduce((sum,[key,delta])=>
        sum+delta*(.84*(weights[key]??0)+.16/V2_PLAYER_ATTRIBUTE_KEYS.length),0);
      const possession=({possession:'control',wingPlay:'wing',longBall:'target',vertical:'vertical'})[plan.possessionStyle??plan.style];
      const styles=[possession,plan.defensiveBlock==='highPress'?'press':null,plan.transitionStyle==='counterAttack'?'counter':null].filter(Boolean);
      const styleGain=styles.reduce((sum,style)=>sum+draftStyleScore({role,attributes,overall:0},style),0)/Math.max(1,styles.length);
      return dutyGain+.3*styleGain;
    }
    case 'allAttributes':return player.overall*(rule.multiply-1);
    case 'height':return rule.addCm*((weights.heading??0)+(weights.jumping??0))*.3;
    case 'fixedFitness':return (rule.value-80)*(.12+(weights.stamina??0)+(plan.defensiveBlock==='highPress'?.08:0));
    case 'penaltyDraw':return roleGroup(role)==='ATT'||role==='AM'?2.4:.35;
    case 'captainAmplify':return team.captainId===player.id?4:0;
    case 'nineDragonsCoffin':return player.overall*(rule.multiply-1)-4; // Permanent wear offsets its immediate benefit.
    case 'spiritPossession':return (88-player.overall)*.35;
    case 'allInGamble':return player.overall*((rule.winMultiply+rule.loseMultiply)/2-1);
    case 'injury':return rule.immune?2.6:0;
    case 'redCardImmune':return plan.duelIntensity==='roughPlay'?3:1;
    case 'firstPenaltySave':return role==='GK'?2.5:0;
    case 'position':return rule.ignoreOutOfPositionPenalty||rule.familiarRoles?.includes(role)&&role!==player.role?1:0;
    case 'extraTimeRecovery':return 4;
    case 'chemistry':return 3;
    case 'affinityWildcard':return 1.5;
    case 'teamInjuryTransfer':return team.captainId===player.id?-.5:.5;
    case 'teamLightningProtection':case 'argentinaCount':return .4;
    default:return 0;
  }
}

export function chooseAiTrait(team,player,options){
  const plans=team.tacticalPlans??{},opening=plans.opening??team;
  const jobs=new Map();
  const scenarios=situations.map(([scoreState,minute,weight])=>{
    const phase=plans[scoreState];
    const selected=phase&&minute>=Number(phase.planAfter??0)&&Number(phase.triggerGoalDifference??1)<=1?phase:opening;
    if(!jobs.has(selected))jobs.set(selected,playerJob(team,selected,player));
    const plan={...selected,style:selected.style??selected.possessionStyle??opening.style??team.style,tactic:selected.tactic??opening.tactic??team.tactic};
    return {job:jobs.get(selected),weight,context:{plan,minute,scoreState,decidingPeriod:minute>90}};
  });
  const score=trait=>scenarios.reduce((total,{job,weight,context})=>total+weight*(trait.rules??[]).reduce((sum,rule)=>
    sum+availability(rule.when,context,job)*ruleValue(rule,job,player,team,context.plan),0),0);
  return options.map(trait=>({trait,score:score(trait)})).sort((a,b)=>b.score-a.score)[0]?.trait;
}
