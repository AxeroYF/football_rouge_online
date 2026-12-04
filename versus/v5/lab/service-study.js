import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {dutyFor} from '../../v4/execution.js';
import {direction} from '../../v4/world.js';
import {offsideSnapshot} from '../../v4/rules.js';
import {estimateShotXg} from '../reporting/shot-xg.js';
import {pairedEstimate} from './compare.js';

const pair=f=>[f.homeId,f.awayId].sort().join('/');
// Preserve the original fixture index so old seeds can be replayed exactly.
export function splitFixtures(fixtures,split,namespace='p8') {
  const ranked=[...new Set(fixtures.map(pair))].map(key=>[key,createHash('sha256').update(namespace+'/'+key).digest('hex')])
    .sort((a,b)=>a[1].localeCompare(b[1]));
  const chosen=new Set(ranked.filter((_,i)=>i%2===Number(split==='holdout')).map(([key])=>key));
  return fixtures.map((f,index)=>({...f,index})).filter(f=>chosen.has(pair(f)));
}

export function serviceObserver(state,model,byDirection=false) {
  const counts={decisions:0,present:0,openFeet:0,inRange:0,selected:0,controlled:0,centralContact:0,ready:0,clear:0,
    opponentTouch:0,teammateTouch:0,runnerMiscontrol:0,offside:0,otherPass:0,otherPassThenShot:0,otherPassShotXg:0,carry:0,shoot:0};
  const feeds=new Map(),settled=new Set(),pending=[];
  const directions=Object.fromEntries(['pullback','forward','squareOrDiagonal'].map(k=>
    [k,{selected:0,controlled:0,centralContact:0,ready:0,clear:0}]));
  function countFeed(id,key) {
    counts[key]++;
    if(byDirection) directions[feeds.get(id)][key]++;
  }
  const central=(p,gx)=>p && Math.hypot(gx-p.x,34-p.y)<=19 && Math.abs(p.y-34)<=10;
  function record(e) {
    if(e.type==='shot') {
      for(const p of pending) if(!p.counted && e.actor!==p.actor && p.side===e.side && p.sequence.possession===e.sequence.possession &&
          p.sequence.restart===e.sequence.restart && e.time-p.time<=8) {
        counts.otherPassThenShot++;counts.otherPassShotXg+=estimateShotXg(e,model);p.counted=true;
      }
    }
    const flight=state.ball.flight;
    if(flight?.kind==='pass' && feeds.has(flight.decisionId) && !settled.has(flight.decisionId)) {
      if(e.type==='offside') {counts.offside++;settled.add(flight.decisionId);}
      else if(e.contact && e.decisionId===flight.decisionId && e.outcome) {
        settled.add(flight.decisionId);
        if(e.side!==flight.side) counts.opponentTouch++;
        else if(e.actor!==flight.to) counts.teammateTouch++;
        else if(e.outcome!=='controlled') counts.runnerMiscontrol++;
        else {
          countFeed(flight.decisionId,'controlled');
          if(e.contact.point.z<=.65 && central(e.contact.point,direction(e.side,state)===1?105:0)) countFeed(flight.decisionId,'centralContact');
        }
      }
    }
    if(!e.decision || e.restartType || e.firstTime || !['carry','pass','shot'].includes(e.type)) return;
    const actor=state.players.find(p=>p.key===e.actor),dir=direction(e.side,state),gx=dir===1?105:0;
    if(!actor || (dir===1?actor.x:105-actor.x)<70) return;
    const runners=state.players.filter(p=>p.active && p.side===e.side && p!==actor && dutyFor(state,p)==='shadowStriker');
    if(!runners.length) return;
    counts.decisions++;
    const selected=e.type==='pass' && e.trajectory==='ground' && runners.some(p=>p.key===e.to &&
      (central(p,gx) || central(e.decision.candidates[0]?.plannedTarget,gx)));
    const shown=runners.filter(p=>central(p,gx));
    if(shown.length) {
      counts.present++;
      const offside=offsideSnapshot(state,actor).candidates;
      // A fixed observation rule for both engines. A clear straight pass to
      // feet is one option; it does not include passes leading the runner.
      const open=shown.some(p=>{
        if(offside.includes(p.key)) return false;
        const dx=p.x-actor.x,dy=p.y-actor.y,squared=dx*dx+dy*dy;
        return squared>=1.5**2 && !state.players.some(q=>{
          if(!q.active || q.side===e.side) return false;
          const u=((q.x-actor.x)*dx+(q.y-actor.y)*dy)/squared;
          return u>0 && u<=1 && Math.hypot(q.x-actor.x-u*dx,q.y-actor.y-u*dy)<1.2;
        });
      });
      if(open) counts.openFeet++;
    }
    if(!selected && !shown.length) return;
    counts.inRange++;
    if(selected) {
      const target=e.decision.candidates[0]?.plannedTarget??e.receiverAtKick;
      const forward=(target.x-actor.x)*dir,width=Math.abs(target.y-actor.y);
      feeds.set(e.id,forward < -2?'pullback':forward>2 && forward>width?'forward':'squareOrDiagonal');
      countFeed(e.id,'selected');
    }
    else if(e.type==='pass') {
      counts.otherPass++;
      while(pending.length && e.time-pending[0].time>8) pending.shift();
      pending.push({actor:e.actor,side:e.side,sequence:e.sequence,time:e.time,counted:false});
    } else counts[e.type==='shot'?'shoot':'carry']++;
  }
  return {record,counts,feeds,countFeed,...(byDirection?{directions}:{})};
}

export function serviceReport(rows,repeats) {
  const data=rows.map(({index,home,away,inputDigest,scheduleIndex,full,arms})=>{
    const records=[full,arms.candidate].map(s=>{
      const c=s.service;
      assert.ok(c.clear<=c.ready && c.ready<=c.centralContact && c.centralContact<=c.controlled && c.controlled<=c.selected);
      assert.equal(c.inRange,c.selected+c.otherPass+c.carry+c.shoot);
      assert.ok(c.otherPassThenShot<=c.otherPass && c.openFeet<=c.present && c.present<=c.inRange);
      if(s.feedDirections) for(const key of ['selected','controlled','centralContact','ready','clear']) {
        assert.equal(Object.values(s.feedDirections).reduce((n,route)=>n+route[key],0),c[key]);
      }
      return {...c,allClear:s.central.clear,activeSeconds:s.duties.shadowStriker?.activePlayerSeconds??0,
        pullbackBlocked:s.buckets.pullback?.blocked??0,pullbacks:s.buckets.pullback?.eligible??0,
        attempts:s.quality.attempts,onTarget:s.quality.onTarget,goals:s.quality.goals,xg:s.quality.xg,teamGoals:s.goals,teamShots:s.shots};
    });
    return {index,scheduleIndex,home,away,inputDigest,reference:records[0],candidate:records[1]};
  });
  const groups=[...Map.groupBy(data,r=>[r.home,r.away].sort().join('/')).values()];
  for(const games of groups) {
    assert.equal(games.length,2*repeats);
    assert.equal(games.filter(g=>g.home===games[0].home).length,repeats);
  }
  const metrics={clearPer90:['allClear','activeSeconds',5400],blockedPullbackShare:['pullbackBlocked','pullbacks',1],
    attempts:['attempts'],onTarget:['onTarget'],goals:['goals'],xgPerShot:['xg','attempts',1],teamGoals:['teamGoals'],teamShots:['teamShots']};
  const estimates=Object.fromEntries(Object.entries(metrics).map(([k,[n,d,scale=1]])=>[k,pairedEstimate(groups.map(g=>
    ['reference','candidate'].map(s=>g.reduce(([a,b],r)=>[a+r[s][n]*scale,b+(d?r[s][d]:1)],[0,0]))))]));
  return {estimates,data};
}
