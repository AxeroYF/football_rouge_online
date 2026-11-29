import {positionFitScore, roleGroup} from '../shared/football/schema.js';
import {TEAM_DRAFT_FORMATIONS} from './public/team-draft-config.js';
import {v2OptimalLineupAssignment} from './public/v2-tactical-guidance.js';
import {v2BestPlayerDuty} from './public/v2-player-duty-options.js';
import {applyPrinciplePreset, TACTICAL_PRINCIPLE_PRESETS} from './public/tactical-principles.js';
import {evaluateTacticalBonds} from './public/tactical-bonds.js';
import {competitionAvailability, COMPETITION_LABELS} from './public/lineup-competition.js';
import {captainLeadershipRating} from './public/captain-rules.js';

const formations = {
  ...TEAM_DRAFT_FORMATIONS,
  '4-2-2-2': [...TEAM_DRAFT_FORMATIONS['4-2-3-1'].slice(0,7), ['AM',36,38], ['AM',64,38], ['ST',37,20], ['ST',63,18]],
  '3-4-1-2': [...TEAM_DRAFT_FORMATIONS['3-5-2'].slice(0,4), ['LM',15,44], ['DM',38,49], ['DM',62,49], ['RM',85,44], ['AM',50,36], ['ST',36,20], ['ST',64,18]],
};
const profiles = {
  control:{style:'possession', skills:['passing','vision','firstTouch','composure']},
  wing:{style:'wingPlay', skills:['crossing','pace','offBall','heading']},
  vertical:{style:'vertical', skills:['passing','offBall','acceleration','finishing']},
  counter:{style:'counterAttack', skills:['positioning','tackling','pace','offBall']},
};
const roleSkills = {
  GK:['goalkeeping','reflexes','positioning'], CB:['marking','tackling','positioning','heading'],
  LB:['marking','tackling','pace','crossing'], DM:['tackling','positioning','passing','decisions'],
  AM:['vision','passing','dribbling','offBall'], LM:['crossing','dribbling','pace','passing'],
  LW:['dribbling','pace','finishing','offBall'], ST:['finishing','offBall','composure','heading'],
};
roleSkills.RB=roleSkills.LB; roleSkills.RM=roleSkills.LM; roleSkills.RW=roleSkills.LW;
const overlapCost = 19;
const mean = numbers => numbers.reduce((sum,value)=>sum+value,0)/numbers.length;
const ability = (p,keys) => mean(keys.map(k=>p.effectiveAttributes?.[k]??p.effectiveOverall));

function roleFit(p, role) {
  const rules = p.traitPositionFit;
  if (rules?.familiarRoles?.includes(role) || rules?.ignoreOutOfPositionPenalty && rules.eligibleRoleGroups.some(g=>['ANY',role,roleGroup(role)].includes(g))) return 1;
  return positionFitScore(p,role);
}

function candidatesFor(roster, competition, threshold, catalog, lockedIds = []) {
  const players = roster.filter(p=>!p.rosterOverlimitLocked && !competitionAvailability(p,competition).unavailable);
  if(!Array.isArray(lockedIds)||lockedIds.length>11)throw new Error('每套方案最多锁定十一人');
  const locked=new Set(lockedIds);
  const selected=players.filter(p=>locked.has(p.id));
  if(selected.length!==locked.size||selected.filter(p=>p.role==='GK').length>1||selected.filter(p=>p.role!=='GK').length>10)throw new Error('锁定球员无法同时出场，请调整选择');
  if (!players.some(p=>p.role==='GK') || players.filter(p=>p.role!=='GK').length<10) {
    throw new Error(COMPETITION_LABELS[competition]+'可出场的门将或外场球员不足，无法生成十一人阵容');
  }
  const costs=new Map();
  for(const [key,profile] of Object.entries(profiles)){
    const scores=new Map();
    for(const p of players){
      const fitness=competitionAvailability(p,competition).fitness;
      const values={};
      for(const [role,keys] of Object.entries(roleSkills)){
        if((role==='GK')!==(p.role==='GK')){values[role]=-10000;continue;}
        const fit=roleFit(p,role);
        const tactical=role==='GK'?ability(p,keys):ability(p,profile.skills);
        values[role]=(.35*p.effectiveOverall+.45*ability(p,keys)+.2*tactical)*fit
          - .10*(100-fitness) - (fitness<threshold?35:0);
      }
      scores.set(p.id,values);
    }
    costs.set(key,scores);
  }
  return function rank(used=new Set()){
    const best=[];
    for(const [formation,board] of Object.entries(formations)){
      let winner;
      for(const key of Object.keys(profiles)){
        const scores=costs.get(key);
        const assignments=v2OptimalLineupAssignment(board,players,(p,[role])=>scores.get(p.id)[role]-(used.has(p.id)?overlapCost:0)+(locked.has(p.id)?1000:0));
        const xi=assignments.map(row=>row.player);
        const roles=Object.fromEntries(assignments.map(({slot,player})=>[player.id,slot[0]]));
        const bonds=evaluateTacticalBonds(xi,catalog,applyPrinciplePreset({},key),roles).filter(b=>b.active);
        const bonus=bonds.reduce((n,b)=>n+b.count*mean(Object.values(b.add))*.45,0);
        const score=assignments.reduce((n,row)=>n+row.score,0)+bonus;
        if(!winner||score>winner.score)winner={competition,formation,board,key,xi,roles,bonds,score,threshold};
      }
      best.push(winner);
    }
    return best.sort((a,b)=>b.score-a.score);
  };
}

function present(candidate) {
  const {competition,formation,board,key,xi,bonds,threshold}=candidate;
  const starters=xi.map((p,i)=>{
    const [role,x,y]=board[i];
    return {id:p.id,name:p.name,role,x,y,overall:p.effectiveOverall,fitness:competitionAvailability(p,competition).fitness,
      duty:v2BestPlayerDuty(p,role,roleFit(p,role))?.id??null};
  });
  // Give paired midfielders and strikers complementary assignments.
  const pivots=starters.filter(p=>p.role==='DM');
  if(pivots.length){
    const holder=pivots.toSorted((a,b)=>ability(xi.find(p=>p.id===b.id),roleSkills.CB)-ability(xi.find(p=>p.id===a.id),roleSkills.CB))[0];
    holder.duty='anchor';
    for(const p of pivots)if(p!==holder)p.duty='deepLyingPlaymaker';
  }
  const forwards=starters.filter(p=>p.role==='ST');
  if(forwards.length===2){
    const link=forwards.toSorted((a,b)=>ability(xi.find(p=>p.id===b.id),['passing','vision'])-ability(xi.find(p=>p.id===a.id),['passing','vision']))[0];
    link.duty='deepLyingForward';forwards.find(p=>p!==link).duty='advancedForward';
  }
  const duties=Object.fromEntries(starters.filter(p=>p.duty).map(p=>[p.id,p.duty]));
  const trailing=key==='wing'?'wing':'vertical';
  const plans={};
  for(const [phase,preset] of Object.entries({opening:key,leading:'counter',trailing})){
    const plan=applyPrinciplePreset({},preset);
    const style=profiles[preset].style;
    Object.assign(plan,{style,playerDuties:duties,buildUpOutlet:pivots.length?'pivot':'balanced',
      buildUpRoute:preset==='control'?'center':'balanced',pressureEscape:preset==='counter'?'direct':'switch',
      planAfter:phase==='leading'?'60':phase==='trailing'?'45':'0',triggerGoalDifference:1});
    if(phase==='trailing')Object.assign(plan,{defensiveBlock:'highPress',lossTransition:'counterPress',clockManagement:'quick'});
    plans[phase]=plan;
  }
  const captain=xi.toSorted((a,b)=>captainLeadershipRating({...b,displayAttributes:b.effectiveAttributes})-captainLeadershipRating({...a,displayAttributes:a.effectiveAttributes}))[0];
  return {competition,formation,name:COMPETITION_LABELS[competition]+'-'+formation.replaceAll('-','')+'-Ai推荐',
    starters,captainId:captain.id,fitnessThreshold:threshold,tacticalPlans:plans,
    phaseLabels:[TACTICAL_PRINCIPLE_PRESETS[key].label,'低位反击',TACTICAL_PRINCIPLE_PRESETS[trailing].label+' · 高位压迫'],
    bonds:bonds.map(b=>b.name),meanOverall:Number(mean(starters.map(p=>p.overall)).toFixed(1))};
}

export function recommendTactics(contexts,catalog) {
  const ranks=contexts.map(c=>candidatesFor(c.roster,c.competition,c.threshold,catalog,c.lockedIds));
  if(ranks.length===1)return [present(ranks[0]()[0])];
  let winner;
  // Try both scheduling orders, including alternatives to the best single-match shape.
  for(const first of [0,1]){
    for(const a of ranks[first]().slice(0,2)){
      const b=ranks[1-first](new Set(a.xi.map(p=>p.id)))[0];
      const score=a.score+b.score;
      if(!winner||score>winner.score)winner={score,pair:first===0?[a,b]:[b,a]};
    }
  }
  return winner.pair.map(present);
}
