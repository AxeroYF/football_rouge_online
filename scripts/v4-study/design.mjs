import path from 'node:path';
import assert from 'node:assert/strict';
import {ATTRIBUTE_NAMES,roleGroup,playerOverallFromAttributes} from '../../shared/football/schema.js';
import {TEAM_DRAFT_FORMATIONS} from '../../versus/public/team-draft-config.js';
import {HEAD_COACH_CATALOG,publicCoachSummary} from '../../versus/public/coach-catalog.js';
import {CAPTAIN_STYLES} from '../../versus/public/captain-rules.js';
import {TACTICAL_PRINCIPLE_PRESETS,applyPrinciplePreset,compilePrincipleDimensions} from '../../versus/public/tactical-principles.js';
import {v2PlayerDutyOptionsForRole} from '../../versus/public/v2-player-duty-options.js';
import {deriveFormationLines,inferElevenBoardRoles} from '../../versus/public/formation-rules.js';
import {createS4BondCatalog} from '../../versus/public/bond-rules.js';
import {YDL_V2_WEATHER} from '../../versus/v2/ydl-league-engine-adapter.js';
import {VERSUS_REFEREES} from '../../versus/match-engine.js';
import {applyS4Enhancement} from '../../versus/s4-balance.js';
import {matchEnvironment,matchIncidentRules} from '../../versus/match-conditions.js';
import {resolveSourceCatalog} from '../../versus/v4-adapter/read-source.js';
import {compileTeam} from '../../versus/v4-adapter/compile-match.js';
import {applyMatchCoach} from '../../versus/v4-adapter/head-coach.js';
import {read,digest} from './io.mjs';

// The additional narrow diamond is the project AI club board in versus/ai-clubs.js.
const shapes={...TEAM_DRAFT_FORMATIONS,'4-3-1-2':[
  ['GK',50,90],['LB',18,68],['CB',40,68],['CB',60,68],['RB',82,68],['DM',50,53],
  ['AM',32,45],['AM',68,45],['AM',50,32],['ST',40,18],['ST',60,18]]};
const dims=['attackingWidth','pressing','directness','defensiveLine','compactness','tempo','counterAttack'];
const enums={route:['balanced','left','leftHalf','center','rightHalf','right'],lossReaction:['balanced','counterPress','regroup'],
  restDefense:['balanced','conservative','adventurous'],clockManagement:['normal','slow','quick'],pressTrigger:['balanced','backPass','wide','ownHalf'],
  pressAssignment:['closeDown','screen'],buildUpRoute:['balanced','left','center','right'],buildUpOutlet:['balanced','pivot','target'],
  pressureEscape:['hold','switch','direct'],defensiveFocus:['balanced','creator','striker','wide'],setPieceRoutine:['balanced','near','far','short'],
  setPieceCommitment:['balanced','protect','attack'],chanceCreation:['patient','balanced','shootOnSight'],longShots:['reduce','balanced','increase'],
  crossing:['reduce','balanced','increase'],defensiveWidth:['protectCenter','balanced','forceWide'],defenseDirection:['balanced','left','center','right'],
  marking:['zonal','mixed','man'],lineStrategy:['drop','hold','offside'],duelIntensity:['cautious','balanced','roughPlay']};
const styles=Object.keys(TACTICAL_PRINCIPLE_PRESETS),phases=['opening','leading','trailing'];
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
export function catalogFor(pack){
  const {traits,players}=resolveSourceCatalog({content:read(path.join(pack,'data/ydl-content-overrides.json')),studio:read(path.join(pack,'data/ydl-player-card-studio.json'))});
  return {traits,bonds:createS4BondCatalog(players)};
}
export function axesFor(catalog){
  const team={formation:Object.keys(shapes),opening:styles,leading:styles,trailing:styles,coach:['none',...HEAD_COACH_CATALOG.map(c=>c.id)],
    captain:Object.keys(CAPTAIN_STYLES),trait:['none',...catalog.traits.map(t=>t.id)],fitness:[55,70,85,100],
    height:[168,180,193],grade:['C','B','A','S'],enhancement:[0,2,4,6,8],bondSize:[0,3,6,11],benchSize:[3,7,12],
    dutyPattern:[0,1,2,3,4],triggerMinute:[0,45,60,75,85],triggerGap:[1,2,3],overlap:[false,true],
    injury:['C','B','A','S'],loyalty:['C','B','A','S'],staminaTier:['C','B','A','S'],
    mentality:['parkBus','defensive','balanced','positive','allOutAttack'],...enums};
  for(const dim of dims)team[dim]=[-25,0,25];
  for(const group of ['GK','DEF','MID','ATT']) for(const key of ATTRIBUTE_NAMES)team[group+'.'+key]=[35,52,66,80,94,99];
  const axes={weather:Object.keys(YDL_V2_WEATHER),referee:Object.keys(VERSUS_REFEREES),
    competition:['league','cupLeg1','cupDeciderTied','cupLeg2Behind','cupLeg2Ahead']};
  for(const side of ['home','away']) for(const [name,levels] of Object.entries(team)) axes[side+'.'+name]=levels;
  return Object.entries(axes).map(([name,levels])=>({name,levels}));
}
export function designVector(axes,id,origin){
  let state=parseInt(digest([origin,id]).slice(0,8),16);
  const random=()=>{state=(state+0x6d2b79f5)>>>0;let t=Math.imul(state^(state>>>15),state|1);
    t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
  const v=axes.map(a=>Math.floor(random()*a.levels.length));
  // An affine permutation spreads a pilot over the grid and visits each triple per block.
  const indices=['home.formation','away.formation','weather'].map(k=>axes.findIndex(a=>a.name===k));
  const size=indices.reduce((n,i)=>n*axes[i].levels.length,1);
  let code=((id%size)*137+parseInt(digest([origin,Math.floor(id/size),'grid']).slice(0,8),16))%size;
  for(const i of indices){v[i]=code%axes[i].levels.length;code=Math.floor(code/axes[i].levels.length);}
  if(axes[indices[2]].levels[v[indices[2]]]==='superStorm')v[axes.findIndex(a=>a.name==='competition')]=0;
  return v;
}
function teamFor(side,f,catalog){
  const board=shapes[f.formation], positions={},players=[],substitutes=[];
  const entries=board.map(([,x,y],i)=>({id:side+'-'+i,position:{x,y}}));
  const lines=deriveFormationLines(entries), roles=inferElevenBoardRoles(entries,lines);
  const trait=catalog.traits.find(t=>t.id===f.trait);
  let assigned=false;
  const benchRoles=['GK','CB','ST','DM','LW','LB','AM','RB','RW','LM','CB','GK'];
  for(let i=0;i<11+f.benchSize;i++){
    const id=side+'-'+i,role=roles[id]??benchRoles[i-11],group=roleGroup(role);
    const attributes=Object.fromEntries(ATTRIBUTE_NAMES.map(k=>[k,f[group+'.'+k]]));
    const grade=f.grade, overall=playerOverallFromAttributes(attributes,role);
    const attr={stamina:f.staminaTier,injury:f.injury,loyalty:f.loyalty,growth:'B'};
    const card={id:'card-'+id,upgradeLevel:f.enhancement,specialAttributes:grade==='S'?null:attr,traitIds:[]};
    const traits=[];
    if(i<11 && !assigned && trait && (trait.eligibleRoleGroups.includes(group)||trait.eligibleRoleGroups.includes('ANY'))){
      traits.push(trait);card.traitIds.push(trait.id);assigned=true;
    }
    const base={id,name:id,grade,role,attributes,overall,heightCm:f.height+(i%3)-1,
      nationality:i<f.bondSize?'阿根廷':'nation-'+i,club:i<f.bondSize?'巴塞罗那':'club-'+i};
    const p={...applyS4Enhancement(base,card),card,traitDefinitions:traits,state:{fitness:f.fitness}};
    if(i<11){players.push(p);positions[id]=entries[i].position;}else substitutes.push(p);
  }
  if(trait)assert.ok(assigned,'没有合法特性携带者 '+trait.id);
  const tacticalPlans={};
  for(const mode of phases){
    const plan=applyPrinciplePreset({},f[mode]);
    if(mode==='opening')plan.tactic=f.mentality;
    Object.assign(plan,{positionPreset:'position1',triggerGoalDifference:f.triggerGap,planAfter:String(f.triggerMinute),
      lossTransition:f.lossReaction,restDefense:f.restDefense,clockManagement:f.clockManagement,duelIntensity:f.duelIntensity,
      attackFocus:f.route,pressTrigger:f.pressTrigger,pressAssignment:f.pressAssignment,buildUpRoute:f.buildUpRoute,
      buildUpOutlet:f.buildUpOutlet,pressureEscape:f.pressureEscape,defensiveFocus:f.defensiveFocus,setPieceRoutine:f.setPieceRoutine,
      setPieceCommitment:f.setPieceCommitment,inPossessionDetails:{chanceCreation:f.chanceCreation,longShots:f.longShots,crossing:f.crossing},
      outOfPossessionDetails:{defensiveWidth:f.defensiveWidth,defenseDirection:f.defenseDirection,marking:f.marking,lineStrategy:f.lineStrategy}});
    const base=compilePrincipleDimensions(plan);
    plan.dimensionOverrides=Object.fromEntries(dims.map(k=>[k,clamp(base[k]+f[k],0,100)]));
    plan.style=plan.possessionStyle;
    plan.playerDuties=Object.fromEntries(players.map((p,i)=>{
      const choices=v2PlayerDutyOptionsForRole(p.role);
      return [p.id,f.dutyPattern?choices[1+(i+f.dutyPattern-1)%Math.max(1,choices.length-1)]?.id??null:null];
    }));
    tacticalPlans[mode]=plan;
  }
  const coverage={blockers:[],warnings:[],excludedBench:[]};
  const compiled=compileTeam({id:side,name:side,players,substitutes,captainId:players[5].id,captainStyle:f.captain,
    headCoach:f.coach==='none'?null:{...publicCoachSummary(f.coach),tacticEnabled:true},tacticalPlans,
    positionPresets:{position1:positions},formationLinePresets:{position1:lines},bonds:[]},coverage);
  assert.equal(coverage.blockers.length,0,JSON.stringify(coverage.blockers));
  compiled.sourceBondCatalog=catalog.bonds;
  for(const p of [compiled.instructions,...Object.values(compiled.scorePlans)])p.overlap=f.overlap;
  return compiled;
}
export function makeInput(axes,vector,catalog,seed,duration){
  const config=Object.fromEntries(axes.map(({name,levels},i)=>[name,levels[vector[i]]]));
  assert.ok(config.weather!=='superStorm'||config.competition==='league','超级雷暴仅用于联赛配置');
  const teams=['home','away'].map(side=>teamFor(side,Object.fromEntries(Object.entries(config)
    .filter(([k])=>k.startsWith(side+'.')).map(([k,v])=>[k.slice(side.length+1),v])),catalog));
  const kind=config.competition==='league'?'league':'cup';
  return {seed,fixtureId:'matrix-'+digest(vector).slice(0,20),duration,format:'full',environment:matchEnvironment(config.weather,config.referee),
    competitionMode:kind,competition:{resolution:['league','cupLeg1'].includes(config.competition)?'draw':'extraTimeAndPenalties',
      aggregate:config.competition==='cupLeg2Behind'?[0,1]:config.competition==='cupLeg2Ahead'?[1,0]:[0,0]},matchIncidents:matchIncidentRules,
    passiveSubstitutions:true,playerEffects:true,publishGoalAssists:true,teams:teams.map((t,i)=>applyMatchCoach(t,teams[1-i],kind))};
}
