import assert from 'node:assert/strict';
import {createPlayerReportLedger} from '../../versus/v4-host/player-report.js';
import {estimateShotXg} from '../../versus/v4-host/match-metrics.js';
import {digest} from './io.mjs';

export function withScenario(original, seedIndex, scenario) {
  const input=structuredClone(original);
  if(seedIndex) input.seed=digest([original.seed,'v4-study',seedIndex]);
  if(scenario==='fitness90') for(const team of input.teams)
    for(const player of [...team.players,...team.bench]) player.fitness=90;
  if(scenario==='noCoachAttributes') for(const team of input.teams)
    for(const player of [...team.players,...team.bench]){
      player.coachAllAttributes=1;player.coachAttributeBonuses={};
    }
  if(scenario==='swap') {
    input.teams.reverse();
    input.competition.aggregate.reverse();
  }
  return input;
}
const average = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
export function simulate(kernel,input,{includeReport=false}={}) {
  const match=kernel.engine.createMatch(input,{recording:false});
  match.study={box:new Set(),decisions:0,attempts:0};
  const ledger=createPlayerReportLedger(match.state.input,kernel.pin.engineVersion);
  const shots=new Map(),possessions=new Set(),keeper=[null,null],keeperPass=new Map(),examples=[];
  const d={repeatShots:0,longestChain:0,keeperStolen:0,keeperPasses:0,immediateInterceptions:0,
    parryRepeats:0,boxFouls:0,awardedPenalties:0,corners:0,endLineOuts:0,goalKicks:0,
    offsidePasses:0,passesToOffsideTarget:0,offsides:0,specialReds:0,repeatAttackMax:0};
  const attackShots=new Map();
  let previous,chain=0,shootout=false;
  function sample(type,e,extra={}) {
    if(examples.filter(item=>item.type===type).length<4) examples.push({type,id:e.id,time:e.time,side:e.side,position:e.position,...extra});
  }
  function consume(events) {
    ledger.consume(events);
    for(const e of events) {
      if(e.type==='shootoutStart') shootout=true;
      if(shootout) continue;
      if(e.type==='stoppage') {
        keeper.fill(null);
        if(e.restartType==='penalty'){d.awardedPenalties++;sample('penalty',e);}
        if(e.restartType==='corner'){d.corners++;sample('corner',e);}
        if(e.restartType==='goalKick') d.goalKicks++;
      }
      if(e.type==='out' && (e.position.x<=0.001 || e.position.x>=104.999)) d.endLineOuts++;
      if(e.type==='offside'){d.offsides++;sample('offside',e,{involvement:e.involvement,line:e.offside?.line});}
      if(e.type==='restart') keeper.fill(null);
      if(e.type==='redCard' && e.reason==='参与群体冲突') d.specialReds++;
      if(e.type==='foul' && e.foul?.penalty) d.boxFouls++;
      if(e.type==='save') keeper[e.side]=e.actor;
      if(e.type==='tackle' && e.from && keeper[1-e.side]===e.from) {
        d.keeperStolen++;keeper[1-e.side]=null;sample('keeperStolen',e);
      }
      if(e.type==='pass'){
        if(e.offside?.candidates?.length) d.offsidePasses++;
        if(e.offside?.candidates?.includes(e.to))d.passesToOffsideTarget++;
        if(e.actor && keeper[e.side]===e.actor){keeperPass.set(e.id,e.time);d.keeperPasses++;keeper[e.side]=null;}
      }
      if(e.type==='interception' && keeperPass.has(e.decisionId) && e.time-keeperPass.get(e.decisionId)<=1) d.immediateInterceptions++;
      if(e.type==='shot') {
        const repeat=previous && previous.actor===e.actor && previous.side===e.side &&
          previous.restart===e.sequence.restart && previous.period===e.clock.period && e.time-previous.time<=2;
        if(repeat){d.repeatShots++; if(previous.parry)d.parryRepeats++;sample('repeatShot',e,{previous:previous.id});}
        chain=repeat?chain+1:1; d.longestChain=Math.max(d.longestChain,chain);
        const possession=[e.side,e.sequence.possession,e.sequence.restart].join('/');
        possessions.add(possession);
        const count=(attackShots.get(possession)??0)+1;
        attackShots.set(possession,count);
        d.repeatAttackMax=Math.max(d.repeatAttackMax,count);
        previous={id:e.id,actor:e.actor,side:e.side,time:e.time,restart:e.sequence.restart,period:e.clock.period,
          xg:estimateShotXg(e),penalty:e.restartType==='penalty',goal:false};
        shots.set(e.id,previous);
      }
      if(e.type==='parry' && shots.has(e.decisionId)) shots.get(e.decisionId).parry=true;
      if(e.type==='goal' && !e.ownGoal && shots.has(e.decisionId)) shots.get(e.decisionId).goal=true;
    }
  }
  consume(match.events); match.events=[];
  while(match.state.phase!=='finished') {
    kernel.engine.advanceMatch(match,200);consume(match.events);match.events=[];
    assert.ok(match.state.time<20000,'比赛超时 '+input.fixtureId);
  }
  const report=ledger.finish(match.state);
  const sides=report.teams.map((team,i)=>{
    const t=input.teams[i];
    return {id:t.id,overall:average(t.players.map(p=>p.overall)),fitness:average(t.players.map(p=>p.fitness)),
    preset:t.preset,formation:team.formation,duelIntensity:t.sourcePlans?.normal?.duelIntensity,
    coach:t.headCoach?.id??null,goals:report.score[i],stats:team.stats};
  });
  const events=report.importantEvents;
  const bins=Array.from({length:5},()=>({n:0,xg:0,goals:0,brier:0}));
  for(const s of shots.values()) if(!s.penalty && Number.isFinite(s.xg)){
    const bin=bins[Math.min(4,Math.floor(s.xg*5))];
    bin.n++;bin.goals+=Number(s.goal);bin.xg+=s.xg;bin.brier+=(s.xg-Number(s.goal))**2;
  }
  const check={score:report.score,penalties:report.penalties,shots:sides.map(s=>s.stats.shots),
    shotIds:digest([...shots.keys()].map(n=>'v4-'+n)),penaltyKicks:events.filter(e=>e.type==='penalty').length};
  assert.equal(shots.size,check.shots[0]+check.shots[1],'射门计数不一致');
  return {duration:input.duration,check,sides,bins,diagnostics:{...d,shootingPossessions:possessions.size,
    penaltyShots:[...shots.values()].filter(s=>s.penalty).length,
    penaltyGoals:[...shots.values()].filter(s=>s.penalty&&s.goal).length,
    boxPossessions:kernel.observed?match.study.box.size:null,boxDecisions:kernel.observed?match.study.decisions:null,
    boxAttempts:kernel.observed?match.study.attempts:null},examples,
    ...(includeReport?{report}:{})};
}
