import assert from 'node:assert/strict';
import {estimateShotXg} from './engine/versus/v4-host/match-metrics.js';

const actions=new Set(['pass','carry','receive','shot','secondBall','interception']);
const contacts=new Set(['block','deflection','save','parry','keeperSpill','woodwork','out','offside','goal']);
const endings=new Set(['stoppage','halftime','fulltime','abandoned','goal']);
export function observe(m,input) {
  const people={}, keepers=[], shots=[], goals=[], episodes=[], active=[null,null], byShot=new Map();
  input.teams.forEach((t,side)=>{
    for(const p of [...t.players,...t.bench]) {
      const key=side+':'+p.id;
      people[key]={id:p.id,name:p.name,role:p.role,overall:p.overall,attributes:p.attributes};
      if(t.players.includes(p)&&p.role==='GK') keepers[side]=key;
    }
  });
  const press=[0,1].map(()=>({attempt:0,beaten:0,regain:0,entry:0,alreadyThird:0,shotChains:0,shots:0,xg:0}));
  for (const e of m.events) {
    const side=e.side, seq=e.sequence, key=[e.clock.period,seq.restart,seq.possession].join('.');
    for (let d=0; d<2; d++) {
      const a=active[d];
      if(a && (a.key!==key || endings.has(e.type))) {
        if(e.type==='transition' && side===d && seq.restart===a.restart && e.clock.period===a.period) a.regain=true;
        active[d]=null;
      }
    }
    if(e.type==='substitution' && [e.departed,e.outgoing].includes(keepers[side])) keepers[side]=e.actor;
    if(e.type==='emergencyKeeper'||e.type==='keeperCommitment') keepers[side]=e.actor;
    if(e.type==='replacementUnavailable'&&keepers[side]===e.actor) keepers[side]=null;
    if(e.type==='pressCoordination') {
      let a=active[side];
      if(!a) {
        a={key,side,period:e.clock.period,restart:seq.restart,start:e.time,participants:[],breakTime:null,
          alreadyThird:false,entry:false,regain:false,shots:0,xg:0};
        active[side]=a;
        episodes.push(a);
      }
      for(const p of [e.actor,...(e.partners??[])]) if(p&&!a.participants.includes(p)) a.participants.push(p);
    }
    if(e.type==='pressBeaten') {
      const a=active[side];
      if(a && a.breakTime===null) {
        a.breakTime=e.time;
        a.beatenPlayer=e.actor;
        a.alreadyThird=(e.clock.attackDirections[1-side]===1?e.position.x:105-e.position.x)>=70;
      }
    }
    if(e.type==='shot') {
      const xg=estimateShotXg(e);
      assert(Number.isFinite(xg)&&xg>=0&&xg<=1);
      const shot={id:e.id,time:e.time,side,actor:e.actor,keeper:keepers[1-side]??null,xg,
        type:e.restartType??(e.bodyPart==='head'?'header':'openPlay'),intent:e.intent??null,position:e.position,
        context:e.shotContext??null,skill:e.execution?.skill??null,outcomes:[],converted:false};
      byShot.set(e.id,shot);
      shots.push(shot);
    }
    if(contacts.has(e.type)) {
      const shot=byShot.get(e.sourceShotId??e.decisionId);
      if(shot) shot.outcomes.push(e.type);
      if(e.type==='goal') {
        const credited=shot && shot.side===e.scoringSide && !e.ownGoal;
        if(credited) shot.converted=true;
        goals.push({id:e.id,time:e.time,actor:e.actor,side:e.scoringSide,shotId:shot?.id??null,
          ownGoal:e.ownGoal,special:e.special??null,category:e.ownGoal?'ownGoal':e.special?'special':credited?'shot':'unlinked'});
      }
    }
    if((side===0||side===1)&&actions.has(e.type)&&!e.restartType) {
      const a=active[1-side];
      if(a && a.breakTime!==null && e.time>=a.breakTime && e.time-a.breakTime<=12) {
        const x=e.clock.attackDirections[side]===1?e.position.x:105-e.position.x;
        if(!a.alreadyThird&&x>=70) a.entry=true;
        if(e.type==='shot') {a.shots++;a.xg+=byShot.get(e.id).xg;}
      }
    }
  }
  for(const a of episodes) {
    const p=press[a.side];
    p.attempt++;
    p.beaten+=Number(a.breakTime!==null);
    p.regain+=Number(a.regain);
    p.alreadyThird+=Number(a.alreadyThird);
    p.entry+=Number(a.entry);
    p.shotChains+=Number(a.shots>0);
    p.shots+=a.shots;
    p.xg+=a.xg;
  }
  for(let side=0;side<2;side++) {
    assert.equal(goals.filter(g=>g.side===side).length,m.state.score[side],'进球事件与比分不一致');
    assert.equal(shots.filter(s=>s.side===side).length,m.state.stats[side].shots,'射门事件与技术统计不一致');
  }
  return {people,shots,goals,press,episodes};
}
