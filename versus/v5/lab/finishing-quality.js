import assert from 'node:assert/strict';
import {createMatchMetrics} from '../../v4-host/match-metrics.js';
import {estimateShotXg} from '../reporting/shot-xg.js';
import {pairedEstimate} from './compare.js';

// Count a shot once even if the keeper parries it and it then crosses the line.
export function shotQuality(events,selected,model) {
  const records=new Map(),pending=[null,null];
  for(const e of events) {
    if(e.type==='shootoutStart') break;
    if(e.type==='restart' || e.type==='halfTime') pending.fill(null);
    if(e.type==='shot') {
      records.set(e.id,{event:e,onTarget:false,goal:false});
      pending[e.side]=e.id;
    }
    if(!['goal','save','parry'].includes(e.type) || e.ownGoal) continue;
    const side=e.type==='goal'?e.scoringSide:1-e.side,id=e.sourceShotId??e.decisionId;
    if(!records.has(id) || id!==pending[side]) continue;
    const r=records.get(id),t=r.event.target;
    if(e.type==='goal') r.goal=true;
    if(r.goal || (r.event.aimInside??(t && Math.abs(t.y-34)<=3.66 && (t.z??0)<=2.44))) r.onTarget=true;
  }
  const ledger=createMatchMetrics(null,'4.0.0-prototype.35');
  ledger.consume(events);
  const official=ledger.view(),all=[...records.values()];
  assert.equal(all.filter(r=>r.onTarget).length,official.stats.reduce((n,s)=>n+s.shotsOnTarget,0));
  assert.equal(all.filter(r=>r.goal).length,official.events.filter(e=>e.type==='shot' && e.goal).length);
  const result={attempts:0,onTarget:0,goals:0,xg:0,wide:0,high:0,distance:0};
  for(const id of selected) {
    const {event:e,onTarget,goal}=records.get(id),xg=estimateShotXg(e,model);
    assert.ok(Number.isFinite(xg));
    result.attempts++;result.onTarget+=Number(onTarget);result.goals+=Number(goal);
    result.xg+=xg;result.distance+=e.opportunity.distance;
    result.wide+=Number(Math.abs(e.target.y-34)>3.66);result.high+=Number(e.target.z>2.44);
  }
  return result;
}

export function blockProfile(buckets,window,feed,contact,dir,range) {
  const forward=dir*(contact.x-feed.position.x),wide=Math.abs(contact.y-feed.position.y);
  const direction=forward < -2?'pullback':forward>2 && forward>wide?'forward':'squareOrDiagonal';
  for(const key of [direction,range<12?'under12':'12to19',window.flightSeconds<1?'under1s':'atLeast1s',
      window.pressure<3?'under3mPressure':'atLeast3mSpace']) {
    const bucket=buckets[key]??={eligible:0,blocked:0};
    bucket.eligible++;bucket.blocked+=Number(window.geometry==='blocked');
  }
}

export function qualityReport(rows,modelId) {
  const keys=Object.keys(rows[0].full.quality);
  const observations=rows.map(({index,home,away,inputDigest,full,arms})=>({
    index,home,away,inputDigest,reference:full.quality,candidate:arms.candidate.quality
  }));
  const clusters=[...Map.groupBy(observations,r=>[r.home,r.away].sort().join('/')).values()];
  const endpoints={};
  for(const [label,n,d] of [...keys.map(k=>[k,k,null]),...['onTarget','goals','xg','distance'].map(k=>[k+'PerShot',k,'attempts'])]) {
    endpoints[label]=pairedEstimate(clusters.map(block=>['reference','candidate'].map(side=>
      block.reduce(([a,b],r)=>[a+r[side][n],b+(d?r[side][d]:1)],[0,0]))));
  }
  const blocks={reference:{},candidate:{}};
  for(const r of rows) for(const [side,arm] of [['reference',r.full],['candidate',r.arms.candidate]]) {
    for(const [key,v] of Object.entries(arm.buckets)) {
      const bucket=blocks[side][key]??={eligible:0,blocked:0};
      bucket.eligible+=v.eligible;bucket.blocked+=v.blocked;
    }
  }
  return {modelId,endpoints,blocks,observations};
}
