import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {isMainThread,parentPort,Worker,workerData} from 'node:worker_threads';
import {compileRealMatch} from '../../v4-adapter/compile-match.js';
import {DUTIES,dutyFor} from '../../v4/execution.js';
import {STEP,direction} from '../../v4/world.js';
import {pairedEstimate} from './compare.js';
import {openFriendlyKernel,sampleLeague} from './friendly.js';
import {blockProfile,qualityReport,shotQuality} from './finishing-quality.js';
import {validateModel} from '../reporting/shot-xg.js';

import {serviceObserver,serviceReport,splitFixtures} from './service-study.js';

import {measureThirds,thirdReport} from './third-entries.js';

function crossDivisionFixtures(teams,leagueFixtures) {
  const pairs=[];
  for (const [i,home] of teams.entries()) for (const away of teams.slice(i+1)) {
    if (home.division===away.division) continue;
    assert.ok(!leagueFixtures.some(f=>
      (f.homeId===home.id && f.awayId===away.id) || (f.homeId===away.id && f.awayId===home.id)));
    pairs.push({homeId:home.id,awayId:away.id},{homeId:away.id,awayId:home.id});
  }
  return pairs;
}

function blank() {
  return {passesToRange:0,closeContacts:0,closed:0,fast:0,ready:0,firstTime:0,
    narrow:0,blocked:0,otherAction:0,clear:0,activePlayerSeconds:0,
    intended:0,runMetres:0,forwardMetres:0,goalFacingSum:0,
    supportSamples:0,supportDepth:0,supportWidth:0,supportFacing:0,supportInRange:0,suppliedClose:0,suppliedFirstTime:0};
}
const finishers=['shadowStriker','insideForward'];

// Read the original contest before takeControl() changes possession or a
// restart moves players. The steering velocities are actual step displacement.
function observeWindows(match,shotOpportunity,shadowAudit,service) {
  const windows=new WeakMap(),state=match.state;
  let release=null;
  match.events.push=function(event) {
    service?.record(event);
    const flight=state.ball.flight;
    if(shadowAudit && event.type==='pass') {
      release=null;
      const runner=state.players.find(p=>p.key===event.to);
      if(!event.restartType && event.trajectory==='ground' && runner && dutyFor(state,runner)==='shadowStriker') {
        const defenders=state.players.filter(p=>p.active && p.side!==runner.side).map(p=>({...p}));
        release={id:event.id,runner:{...runner},defenders};
      }
    }
    if(event.outcome==='controlled' && flight?.kind==='pass' && event.side===flight.side &&
        event.contact?.point.z<=.65 && event.decisionId===flight.decisionId) {
      const gx=direction(event.side,state)===1?105:0,point=event.contact.point;
      if(Math.hypot(gx-point.x,34-point.y)<=19) {
        const remaining=state.time+STEP-event.time;
        const players=state.players.map(p=>({...p,x:p.x-p.vx*remaining,y:p.y-p.vy*remaining}));
        const shooter=players.find(p=>p.key===event.actor);
        Object.assign(shooter,event.contact.playerPoint);
        const world={...state,players,ball:{...state.ball,mode:'held',holder:shooter.key,flight:null}};
        const {evidence}=shotOpportunity(world,shooter);
        const window={geometry:evidence.angleDegrees<18?'narrow':evidence.blockers.length?'blocked':'clear',
          heading:shooter.facing,speed:Math.hypot(state.ball.vx-shooter.vx,state.ball.vy-shooter.vy)};
        if(release?.id===event.decisionId && release.runner.key===event.actor && Math.abs(point.y-34)<=10 && dutyFor(state,shooter)==='shadowStriker') {
          const atKick={...world,players:release.defenders};
          // Sweep the same shot model at the runner's initial and final
          // positions against the defence frozen at the instant of release.
          window.kickBlocked=shotOpportunity(atKick,release.runner).evidence.blockers.length>0;
          window.endpointBlocked=shotOpportunity(atKick,shooter).evidence.blockers.length>0;
          window.flightSeconds=event.time-flight.startedAt;
          window.pressure=evidence.pressureDistance;
          const closest=evidence.blockers.reduce((best,b)=>!best || b.gap<best.gap?b:best,null);
          if(closest) window.blockerTask=players.find(p=>p.key===closest.key).task?.type;
        }
        windows.set(event,window);
      }
    }
    return Array.prototype.push.call(this,event);
  };
  return windows;
}
function observe(kernel,input,source,supportShape,finishingAudit,shadowAudit,model,serviceAudit) {
  const match=kernel.api.createMatch(input,{recording:false}),state=match.state;
  const service=serviceAudit && serviceObserver(state,model,workerData.feedDirections);
  const windows=finishingAudit && observeWindows(match,kernel.shotOpportunity,shadowAudit,service || null);
  const central={eligible:0,firstTime:0,blocked:0,kickAndEndpointBlocked:0,runIntoBlock:0,
    closedInFlight:0,screen:0,mark:0,clearSeconds:0,clear:0,blockedSeconds:0,earlyPasses:0,earlySeconds:0,
    earlyCentral:0,earlyShots:0,leadPasses:0,leadCentral:0,leadShots:0};
  const players=new Map(state.players.map(p=>[p.key,p])),plans=new Map();
  for (const [side,t] of source.teams.entries()) for (const p of [...t.players,...t.bench]) plans.set(side+':'+p.id,p.dutyPlans);
  const duties={},all=blank(),passes=new Map();
  const selectedShots=[],buckets={};
  function activeDuty(key,mode) {
    const plan=plans.get(key);
    return plan && Object.hasOwn(plan,mode)?plan[mode]:plan?.normal;
  }
  function groups(key,mode) {
    const duty=activeDuty(key,mode);
    return [all,duties[duty??'none']??=blank()];
  }
  let cursor=0;
  while(state.phase!=='finished') {
    if(finishingAudit && state.phase==='playing' && state.tick%5===0) {
      for(const p of state.players) if(p.active && p.role!=='GK') {
        for(const g of groups(p.key,state.activePlans[p.side])) g.activePlayerSeconds+=5*STEP;
      }
    }
    // Sample before release while a teammate still possesses the ball in the
    // attacking third. Include players who never receive a pass.
    const carrier=supportShape && state.tick%5===0 && state.phase==='playing' && players.get(state.ball.holder);
    if (carrier) {
      const dir=direction(carrier.side,state),gx=dir===1?105:0;
      if ((dir===1?carrier.x:105-carrier.x)>=70) for(const p of state.players) {
        if(!p.active || p.side!==carrier.side || p===carrier || p.role==='GK') continue;
        const dx=gx-p.x,dy=34-p.y,d=Math.max(1e-6,Math.hypot(dx,dy));
        for(const g of groups(p.key,state.activePlans[p.side])) {
          g.supportSamples++;g.supportDepth+=dir===1?p.x:105-p.x;g.supportWidth+=Math.abs(dy);
          g.supportFacing+=(Math.cos(p.facing)*dx+Math.sin(p.facing)*dy)/d;
          if(d<=19) g.supportInRange++;
        }
      }
    }
    kernel.api.advanceMatch(match,1);
    for (;cursor<match.events.length;cursor++) {
      const e=match.events[cursor];
      if (['substitution','emergencyKeeper'].includes(e.type) && plans.get(e.departed)) plans.set(e.actor,plans.get(e.departed));
      const dir=e.clock.attackDirections[e.side],gx=dir===1?105:0;
      if(model && e.type==='shot' && e.firstTime && e.bodyPart==='foot' && activeDuty(e.actor,e.plan)==='shadowStriker') selectedShots.push(e.id);
      if (e.type==='pass') {
        passes.set(e.id,e);
        const early=e.decision?.candidates[0]?.spatial?.earlyReleaseSeconds;
        if(shadowAudit && early>0) {central.earlyPasses++;central.earlySeconds+=early;}
        if(shadowAudit && e.intent==='leadToFinish') central.leadPasses++;
        if (e.receiverAtKick && Math.hypot(gx-e.receiverAtKick.x,34-e.receiverAtKick.y)<=19) {
          for(const g of groups(e.to,e.plan)) g.passesToRange++;
        }
      }
      const feed=passes.get(e.decisionId);
      if (e.outcome!=='controlled' || !feed || feed.side!==e.side || !e.contact || e.contact.point.z>.65) continue;
      const p=players.get(e.actor),at=e.contact.point;
      const gap=Math.hypot(gx-at.x,34-at.y);
      if (p.role==='GK' || gap>19 || gap<.15) continue;
      for (const g of groups(feed.actor,feed.plan)) {
        g.suppliedClose++;
        if(e.firstTime) g.suppliedFirstTime++;
      }
      // Physics takes the interpolated position and the steering heading
      // committed for this tick. A one-tick reader sees that same heading.
      const window=windows && windows.get(e);
      if(windows) assert.ok(window);
      const heading=window?window.heading:p.facing;
      const facing=(Math.cos(heading)*(gx-at.x)+Math.sin(heading)*(34-at.y))/gap;
      if(window?.flightSeconds!==undefined && facing>=.15 && window.speed<=22 && window.geometry!=='narrow') {
        central.eligible++;
        if(service && service.feeds.has(feed.id)) {
          service.countFeed(feed.id,'ready');if(window.geometry==='clear') service.countFeed(feed.id,'clear');
        }
        if(model) blockProfile(buckets,window,feed,at,dir,gap);
        if(e.firstTime) central.firstTime++;
        if(feed.decision?.candidates[0]?.spatial?.earlyReleaseSeconds>0) {
          central.earlyCentral++;if(e.firstTime) central.earlyShots++;
        }
        if(feed.intent==='leadToFinish') {central.leadCentral++;if(e.firstTime) central.leadShots++;}
        if(window.geometry==='clear') {central.clear++;central.clearSeconds+=window.flightSeconds;}
        else {
          central.blocked++;central.blockedSeconds+=window.flightSeconds;
          if(window.blockerTask==='screen' || window.blockerTask==='mark') central[window.blockerTask]++;
          if(!window.endpointBlocked) central.closedInFlight++;
          else if(window.kickBlocked) central.kickAndEndpointBlocked++;
          else central.runIntoBlock++;
        }
      }
      for (const g of groups(e.actor,e.plan)) {
        g.closeContacts++;g.goalFacingSum+=facing;
        if (facing<.15) g.closed++;
        else if ((window?window.speed:e.control.relativeSpeed)>22) g.fast++;
        else {
          g.ready++;
          if(windows) {
            assert.ok(!e.firstTime || window.geometry==='clear');
            g[window.geometry]++;
            if(window.geometry==='clear' && !e.firstTime) g.otherAction++;
          }
        }
        if(e.firstTime) g.firstTime++;
        if (feed.to===e.actor && feed.receiverAtKick) {
          const dx=e.contact.playerPoint.x-feed.receiverAtKick.x,dy=e.contact.playerPoint.y-feed.receiverAtKick.y;
          g.intended++;g.runMetres+=Math.hypot(dx,dy);g.forwardMetres+=dir*dx;
        }
      }
    }
  }
  assert.equal(all.firstTime,match.events.filter(e=>e.type==='shot' && e.firstTime && e.bodyPart==='foot').length);
  if(windows) for(const g of [all,...Object.values(duties)]) {
    assert.equal(g.ready,g.narrow+g.blocked+g.clear);
    assert.equal(g.clear,g.otherAction+g.firstTime);
  }
  if(shadowAudit) {
    assert.equal(central.blocked,central.kickAndEndpointBlocked+central.runIntoBlock+central.closedInFlight);
    assert.equal(central.eligible,central.clear+central.blocked);
    assert.ok(central.firstTime<=central.clear && central.firstTime<=(duties.shadowStriker?.firstTime??0));
  }
  if(model) assert.equal(selectedShots.length,duties.shadowStriker?.firstTime??0);
  return {all,duties,central,...(service?{service:service.counts,feedDirections:service.directions}:{}),...(model?{quality:shotQuality(match.events,selectedShots,model),buckets}:{}),
    shots:state.stats.reduce((sum,s)=>sum+s.shots,0),goals:state.score[0]+state.score[1]};
}
function removeDuty(input,duty) {
  const out=structuredClone(input);
  for(const team of out.teams) for(const p of [...team.players,...team.bench]) {
    for(const [mode,value] of Object.entries(p.dutyPlans??{})) if(value===duty) p.dutyPlans[mode]=null;
  }
  return out;
}
if (!isMainThread) {
  const {start,stride,count,offset,prefix,baseline,digest,candidate,candidateDigest,selected,supportShape,crossDivision,division,finishingAudit,shadowAudit,repeats}=workerData;
  async function open(bundle,digest) {
    const kernel=await openFriendlyKernel('v5',{bundle,digest});
    if(finishingAudit) {
      const source=pathToFileURL(path.resolve(bundle,'versus/v4/opportunity.js'));
      kernel.shotOpportunity=(await import(source.href)).shotOpportunity;
    }
    return kernel;
  }
  const kernel=await open(baseline,digest);
  const next=candidate && await open(candidate,candidateDigest);
  const {snapshot,schedule}=await sampleLeague(),leagueFixtures=schedule.flatMap(r=>r.fixtures);
  const scheduleSet=crossDivision?crossDivisionFixtures(snapshot.teams,leagueFixtures):leagueFixtures.filter(f=>!division || f.division===division);
  const fixtures=workerData.split?splitFixtures(scheduleSet,workerData.split,workerData.thirdEntries?'p9':'p8'):scheduleSet;
  if(workerData.split) assert.equal(fixtures.length,count);
  assert.ok(offset+count<=fixtures.length);
  for(let i=start;i<count*repeats;i+=stride) {
    const index=i+offset,f=fixtures[i%count+offset];
    const scheduleIndex=workerData.split?f.index+Math.floor(i/count)*scheduleSet.length:index;
    const {input}=compileRealMatch(snapshot,{...f,fixtureId:'duty-receptions-'+scheduleIndex,seed:prefix+scheduleIndex,duration:5400,competition:'league'});
    const measure=k=>workerData.thirdEntries?measureThirds(k,input,workerData.model):
      observe(k,input,input,supportShape,finishingAudit,shadowAudit,workerData.model,workerData.split);
    const full=measure(kernel),arms={};
    if(next) arms.candidate=measure(next);
    else {
      const available=new Set(input.teams.flatMap(t=>t.players.flatMap(p=>Object.values(p.dutyPlans??{}))));
      for (const duty of selected) if(available.has(duty)) arms[duty]=observe(kernel,removeDuty(input,duty),input,supportShape,finishingAudit);
    }
    parentPort.postMessage({index,scheduleIndex,full,arms,source:snapshot.fingerprint,home:f.homeId,away:f.awayId,
      inputDigest:createHash('sha256').update(JSON.stringify(input)).digest('hex')});
  }
} else await main();

async function main() {
  const {values}=parseArgs({options:{...Object.fromEntries(['baseline','digest','candidate','candidate-digest','duties','offset','fixtures','workers','seed-prefix','out','division','repeats'].map(k=>[k,{type:'string'}])),
    split:{type:'string'},'third-entries':{type:'boolean'},'feed-directions':{type:'boolean'},'quality-model':{type:'string'},'shadow-audit':{type:'boolean'},'finishing-audit':{type:'boolean'},'support-shape':{type:'boolean',default:false},'cross-division':{type:'boolean',default:false}}});
  const count=Number(values.fixtures??32),offset=Number(values.offset??0),stride=Number(values.workers??4);
  const selected=values.duties?values.duties.split(','):DUTIES;
  const crossDivision=values['cross-division'];
  const modelFile=values['quality-model'] && JSON.parse(await readFile(values['quality-model'],'utf8'));
  const model=modelFile && validateModel(modelFile.model??modelFile);
  const shadowAudit=Boolean(model || values['shadow-audit']),finishingAudit=shadowAudit || values['finishing-audit'],division=values.division;
  const repeats=Number(values.repeats??1);
  const split=values.split;
  if(values['third-entries']) assert.ok(split && !values['feed-directions']);
  if(values['feed-directions']) assert.ok(split);
  if(split) assert.ok(model && ['development','holdout'].includes(split) && (division || crossDivision) && offset===0);
  const pairedLegs=split || crossDivision || (values.candidate && division && offset===0 && count===56);
  assert.ok(Number.isSafeInteger(repeats) && repeats>=1 && (repeats===1 || pairedLegs));
  if(shadowAudit) assert.ok(values.candidate);
  if(model) assert.ok(pairedLegs);
  assert.ok(!division || (!crossDivision && ['A','B'].includes(division)));
  assert.ok(Number.isInteger(count)&&count>1&&Number.isInteger(offset)&&offset>=0);
  if(crossDivision) assert.ok(values.candidate && count%2===0 && offset%2===0,'Use complete home/away pairs');
  assert.ok(Number.isInteger(stride)&&stride>0&&stride<=16&&selected.every(d=>DUTIES.includes(d)));
  assert.ok(values.out&&values.baseline&&values.digest);
  const prefix=values['seed-prefix']??'reserve-duty-',rows=[],workers=[];
  try {
    await Promise.all(Array.from({length:Math.min(count,stride)},(_,start)=>new Promise((resolve,reject)=>{
      const w=new Worker(new URL(import.meta.url),{workerData:{start,stride,count,offset,prefix,selected,baseline:values.baseline,
        digest:values.digest,candidate:values.candidate,candidateDigest:values['candidate-digest'],supportShape:values['support-shape'],crossDivision,division,finishingAudit,shadowAudit,repeats,model,split,thirdEntries:values['third-entries'],feedDirections:values['feed-directions']}});
      workers.push(w);w.on('message',r=>rows.push(r));w.on('error',reject);w.on('exit',c=>c?reject(new Error('worker '+c)):resolve());
    })));
  } finally {await Promise.all(workers.map(w=>w.terminate()));}
  rows.sort((a,b)=>a.index-b.index);
  assert.deepEqual(rows.map(r=>r.index),Array.from({length:count*repeats},(_,i)=>offset+i));
  assert.equal(new Set(rows.map(r=>r.inputDigest)).size,count*repeats);
  if(split) {
    const result={reference:values.digest,candidate:values['candidate-digest'],prefix,split,division:division??'cross',
      fixtures:rows.length,repeats,source:rows[0].source,modelId:model.modelId,...(values['third-entries']?thirdReport(rows,repeats):serviceReport(rows,repeats))};
    if(values['feed-directions']) result.feedDirections=rows.map(r=>({index:r.index,reference:r.full.feedDirections,candidate:r.arms.candidate.feedDirections}));
    await mkdir(path.dirname(values.out),{recursive:true});
    await writeFile(values.out,JSON.stringify(result,null,2)+'\n');
    return;
  }
  const ratios={
    meanFacing:['goalFacingSum','closeContacts'],meanRun:['runMetres','intended'],meanForward:['forwardMetres','intended'],
    meanDepth:['supportDepth','supportSamples'],meanWidth:['supportWidth','supportSamples'],
    preKickFacing:['supportFacing','supportSamples'],inRangeShare:['supportInRange','supportSamples'],
    closedShare:['closed','closeContacts'],firstTimeShare:['firstTime','closeContacts'],
  };
  const measured=(r,k)=>k==='firstTimePer90Active'?[r.firstTime*5400,r.activePlayerSeconds]:
    ratios[k]?ratios[k].map(field=>r[field]):[r[k],1];
  const fields=['passesToRange','closeContacts','closed','fast','ready','firstTime','intended','meanFacing','meanRun','meanForward'];
  if(values['support-shape']) fields.push('meanDepth','meanWidth','preKickFacing','inRangeShare','closedShare','firstTimeShare','suppliedClose','suppliedFirstTime');
  if(finishingAudit) fields.push('narrow','blocked','clear','otherAction','activePlayerSeconds','firstTimePer90Active');
  const summary={};
  for (const arm of new Set(rows.flatMap(r=>Object.keys(r.arms)))) {
    const cases=rows.filter(r=>r.arms[arm]);
    const opponents=Map.groupBy(cases.map((r,i)=>({r,i})),({r})=>[r.home,r.away].sort().join('/'));
    if(pairedLegs) for(const legs of opponents.values()) {
      assert.equal(legs.length,2*repeats);
      assert.equal(legs.filter(l=>l.r.home===legs[0].r.home).length,repeats);
    }
    const groups=values.candidate?['all',...(finishingAudit?finishers:new Set(cases.flatMap(r=>[...Object.keys(r.full.duties),...Object.keys(r.arms[arm].duties)])))]:['all',arm];
    const item=summary[arm]={fixtures:cases.length};
    for (const g of groups) item[g]=Object.fromEntries(fields.map(k=>{
      const samples=cases.map(r=>{
        const pair=values.candidate?[r.full,r.arms[arm]]:[r.arms[arm],r.full];
        return pair.map(s=>measured(g==='all'?s.all:s.duties[g]??blank(),k));
      });
      if(!pairedLegs) return [k,pairedEstimate(samples)];
      // Treat the two legs against the same opponent as one bootstrap unit.
      const blocks=[];
      for(const legs of opponents.values()) {
        blocks.push([0,1].map(j=>legs.reduce(([n,d],{i})=>[n+samples[i][j][0],d+samples[i][j][1]],[0,0])));
      }
      return [k,pairedEstimate(blocks)];
    }));
  }
  await mkdir(path.dirname(values.out),{recursive:true});
  await writeFile(values.out,JSON.stringify({reference:values.digest,candidate:values['candidate-digest'],prefix,offset,fixtures:rows.length,
    matches:rows.reduce((n,r)=>n+1+Object.keys(r.arms).length,0),source:rows[0].source,
    design:values.candidate?'Same unmodified club fixture on both kernels.':'Enabled minus disabled, restricted to fixtures listing that duty; other duties, team plans, lineups and seed fixed. Individual 95% fixture bootstrap intervals.',
    ...(values.candidate?{fixtureSet:crossDivision?'cross-division':division??'league schedule',
      bootstrapUnit:repeats>1?'opponent pairing with all legs and seeds':pairedLegs?'home/away pair':'fixture',
      ...(model?{quality:qualityReport(rows,model.modelId)}:{}),
      primary:model?'shadowStriker first-time foot shots on target and goals per match':shadowAudit?'shadowStriker first-time foot shots per match':finishingAudit?'firstTime per match separately for shadowStriker and insideForward':'firstTime per match for both teams combined',
      ...(shadowAudit?{repeats,central:Object.fromEntries(['reference','candidate'].map(side=>{
        const records=rows.map(r=>(side==='reference'?r.full:r.arms.candidate).central);
        return [side,Object.fromEntries(Object.keys(records[0]).map(k=>[k,records.reduce((n,r)=>n+r[k],0)]))];
      }))}:{}),
      observations:rows.map(({index,home,away,inputDigest,full,arms})=>({index,home,away,inputDigest,
        reference:full.all.firstTime,candidate:arms.candidate.all.firstTime,
        ...(shadowAudit?{central:Object.fromEntries(['eligible','blocked','closedInFlight','firstTime'].map(k=>[k,[full.central[k],arms.candidate.central[k]]])),
          shadowActiveSeconds:[full.duties.shadowStriker?.activePlayerSeconds??0,arms.candidate.duties.shadowStriker?.activePlayerSeconds??0]}:{}),
        ...(finishingAudit?{duties:Object.fromEntries(finishers.map(d=>[d,[full.duties[d]?.firstTime??0,arms.candidate.duties[d]?.firstTime??0]])),
          shots:[full.shots,arms.candidate.shots],goals:[full.goals,arms.candidate.goals]}:{})}))}:{}),
    summary},null,2)+'\n');
}
