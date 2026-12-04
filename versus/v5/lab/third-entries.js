import assert from 'node:assert/strict';
import {direction} from '../../v4/world.js';
import {estimateShotXg} from '../reporting/shot-xg.js';
import {screenedFirst} from '../ai/second-outlet.js';
import {pairedEstimate} from './compare.js';

const blank=()=>({entries:0,shots:0,boxShots:0,xg:0,boxXg:0,blockedDecisions:0,otherGround:0,
  otherControlled:0,plannedSecond:0,plannedControlled:0,afterOtherBoxShots:0,afterOtherXg:0,goals:0,
  advancedEntries:0,advancedBoxShots:0,advancedXg:0});

// A spell begins on a controlled touch in the third, including a high regain
// or a one-touch finish. A ball merely flying across the line is not an entry.
export function thirdSpells(stats) {
  let side=null,serial=0,outside=null,advanced=false;
  return {
    touch(team,x,dir) {
      if((dir===1?x:105-x)<70) {side=null;outside=team;advanced=false;return null;}
      if(team!==side) {
        advanced=outside===team;outside=null;side=team;serial++;stats[team].entries++;
        if(advanced) stats[team].advancedEntries++;
      }
      return serial;
    },
    get advanced(){return advanced;},
    reset(){side=null;outside=null;advanced=false;},
  };
}

export function measureThirds(kernel,input,model) {
  const m=kernel.api.createMatch(input,{recording:false}),s=m.state,stats=[blank(),blank()],visits=thirdSpells(stats);
  const players=new Map(s.players.map(p=>[p.key,p])),alternatives=new Map();
  let afterOther=null;
  m.events.push=function(e) {
    if(['stoppage','restart','goal','halfTime','shootoutStart'].includes(e.type)) visits.reset();
    if(s.phase==='playing' && !s.shootout && !e.restartType && (e.side===0 || e.side===1)) {
      const dir=direction(e.side,s),row=stats[e.side];
      const controlled=e.outcome==='controlled';
      const action=['pass','carry','shot'].includes(e.type);
      if(controlled || action) {
        const point=e.contact?.point??e.position;
        const visit=visits.touch(e.side,point.x,dir);
        const feed=alternatives.get(e.decisionId??e.supplyId);
        if((controlled || e.bodyPart==='head') && feed && feed.to===e.actor && visit!==null && visit===feed.visit) {
          row.otherControlled++;if(feed.planned) row.plannedControlled++;
          afterOther=visit;alternatives.delete(feed.id);
        }
        if(visit!==null && e.type==='shot') {
          const xg=estimateShotXg(e,model);
          assert.ok(Number.isFinite(xg));
          const inBox=(dir===1?105-point.x:point.x)<=16.5 && Math.abs(point.y-34)<=20.16;
          row.shots++;row.xg+=xg;
          if(inBox) {row.boxShots++;row.boxXg+=xg;}
          if(visits.advanced) {row.advancedXg+=xg;if(inBox) row.advancedBoxShots++;}
          if(afterOther===visit) {row.afterOtherXg+=xg;if(inBox) row.afterOtherBoxShots++;}
        }
        if(visit!==null && action && e.decision && !e.firstTime) {
          const actor=players.get(e.actor),own=[],opp=[];
          for(const p of s.players) if(p.active) (p.side===e.side?own:opp).push(p);
          const depths=opp.map(p=>dir===1?p.x:105-p.x).sort((a,b)=>b-a);
          const line=Math.max(52.5,dir===1?actor.x:105-actor.x,depths[1]??105);
          const play=s.brain.plays.find(p=>p.side===e.side && p.attack);
          const first=screenedFirst(actor,own,opp,dir,line,play?.nextPass?.[0]===actor.key?play.nextPass[1]:null);
          if(first) {
            row.blockedDecisions++;
            if(e.type==='pass' && e.trajectory==='ground' && e.to && first.key!==e.to) {
              const task=players.get(e.to)?.task?.secondOutlet;
              const planned=task?.carrier===actor.key && task.first===first.key;
              row.otherGround++;if(planned) row.plannedSecond++;
              alternatives.set(e.id,{id:e.id,to:e.to,visit,planned});
            }
          }
        }
      }
    }
    return Array.prototype.push.call(this,e);
  };
  while(s.phase!=='finished') {
    kernel.api.advanceMatch(m,1);
    if(s.phase!=='playing') visits.reset();
    else if(s.ball.mode==='held' && !s.shootout) {
      const p=players.get(s.ball.holder);
      visits.touch(p.side,s.ball.x,direction(p.side,s));
    }
  }
  for(const [i,row] of stats.entries()) {
    row.goals=s.score[i];
    assert.ok(row.boxShots<=row.shots && row.plannedControlled<=row.plannedSecond && row.otherControlled<=row.otherGround);
  }
  return stats;
}

export function thirdReport(rows,repeats) {
  const data=rows.map(r=>({home:r.home,away:r.away,index:r.scheduleIndex,inputDigest:r.inputDigest,reference:r.full,candidate:r.arms.candidate}));
  const groups=[...Map.groupBy(data,r=>[r.home,r.away].sort().join('/')).values()];
  for(const group of groups) {
    assert.equal(group.length,2*repeats);assert.equal(group.filter(r=>r.home===group[0].home).length,repeats);
  }
  const totals=Object.fromEntries(['reference','candidate'].map(k=>[k,Object.fromEntries(Object.keys(blank()).map(metric=>
    [metric,data.reduce((sum,r)=>sum+r[k][0][metric]+r[k][1][metric],0)]))]));
  const estimates={};
  for(const [name,n,d] of [['boxShotsPer100','boxShots','entries'],['xgPer100','xg','entries'],['boxXgPer100','boxXg','entries'],
      ['advancedBoxShotsPer100','advancedBoxShots','advancedEntries'],['advancedXgPer100','advancedXg','advancedEntries'],
      ['entriesPerMatch','entries'],['boxShotsPerMatch','boxShots'],['xgPerMatch','xg'],['goalsPerMatch','goals']]) {
    estimates[name]=pairedEstimate(groups.map(group=>['reference','candidate'].map(k=>group.reduce(([a,b],r)=>
      [a+(d?100:1)*(r[k][0][n]+r[k][1][n]),b+(d?r[k][0][d]+r[k][1][d]:1)],[0,0]))));
  }
  return {totals,estimates,data};
}
