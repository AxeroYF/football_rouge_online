import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {isMainThread,parentPort,Worker,workerData} from 'node:worker_threads';
import {compileRealMatch} from '../../v4-adapter/compile-match.js';
import {DUTIES} from '../../v4/execution.js';
import {direction} from '../../v4/world.js';
import {pairedEstimate} from './compare.js';
import {openFriendlyKernel,sampleLeague} from './friendly.js';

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
    intended:0,runMetres:0,forwardMetres:0,goalFacingSum:0,
    supportSamples:0,supportDepth:0,supportWidth:0,supportFacing:0,supportInRange:0,suppliedClose:0,suppliedFirstTime:0};
}
function observe(kernel,input,source,supportShape) {
  const match=kernel.api.createMatch(input,{recording:false}),state=match.state;
  const players=new Map(state.players.map(p=>[p.key,p])),plans=new Map();
  for (const [side,t] of source.teams.entries()) for (const p of [...t.players,...t.bench]) plans.set(side+':'+p.id,p.dutyPlans);
  const duties={},all=blank(),passes=new Map();
  function groups(key,mode) {
    const plan=plans.get(key);
    const duty=plan && Object.hasOwn(plan,mode)?plan[mode]:plan?.normal;
    return [all,duties[duty??'none']??=blank()];
  }
  let cursor=0;
  while(state.phase!=='finished') {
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
      if (e.type==='pass') {
        passes.set(e.id,e);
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
      const facing=(Math.cos(p.facing)*(gx-at.x)+Math.sin(p.facing)*(34-at.y))/gap;
      for (const g of groups(e.actor,e.plan)) {
        g.closeContacts++;g.goalFacingSum+=facing;
        if (facing<.15) g.closed++;
        else if (e.control.relativeSpeed>22) g.fast++;
        else g.ready++;
        if(e.firstTime) g.firstTime++;
        if (feed.to===e.actor && feed.receiverAtKick) {
          const dx=e.contact.playerPoint.x-feed.receiverAtKick.x,dy=e.contact.playerPoint.y-feed.receiverAtKick.y;
          g.intended++;g.runMetres+=Math.hypot(dx,dy);g.forwardMetres+=dir*dx;
        }
      }
    }
  }
  assert.equal(all.firstTime,match.events.filter(e=>e.type==='shot' && e.firstTime).length);
  return {all,duties};
}
function removeDuty(input,duty) {
  const out=structuredClone(input);
  for(const team of out.teams) for(const p of [...team.players,...team.bench]) {
    for(const [mode,value] of Object.entries(p.dutyPlans??{})) if(value===duty) p.dutyPlans[mode]=null;
  }
  return out;
}
if (!isMainThread) {
  const {start,stride,count,offset,prefix,baseline,digest,candidate,candidateDigest,selected,supportShape,crossDivision}=workerData;
  const kernel=await openFriendlyKernel('v5',{bundle:baseline,digest});
  const next=candidate && await openFriendlyKernel('v5',{bundle:candidate,digest:candidateDigest});
  const {snapshot,schedule}=await sampleLeague(),leagueFixtures=schedule.flatMap(r=>r.fixtures);
  const fixtures=crossDivision?crossDivisionFixtures(snapshot.teams,leagueFixtures):leagueFixtures;
  assert.ok(offset+count<=fixtures.length);
  for(let i=start;i<count;i+=stride) {
    const index=i+offset,f=fixtures[index];
    const {input}=compileRealMatch(snapshot,{...f,fixtureId:'duty-receptions-'+index,seed:prefix+index,duration:5400,competition:'league'});
    const full=observe(kernel,input,input,supportShape),arms={};
    if(next) arms.candidate=observe(next,input,input,supportShape);
    else {
      const available=new Set(input.teams.flatMap(t=>t.players.flatMap(p=>Object.values(p.dutyPlans??{}))));
      for (const duty of selected) if(available.has(duty)) arms[duty]=observe(kernel,removeDuty(input,duty),input,supportShape);
    }
    parentPort.postMessage({index,full,arms,source:snapshot.fingerprint,home:f.homeId,away:f.awayId,
      inputDigest:createHash('sha256').update(JSON.stringify(input)).digest('hex')});
  }
} else {
  const {values}=parseArgs({options:{...Object.fromEntries(['baseline','digest','candidate','candidate-digest','duties','offset','fixtures','workers','seed-prefix','out'].map(k=>[k,{type:'string'}])),
    'support-shape':{type:'boolean',default:false},'cross-division':{type:'boolean',default:false}}});
  const count=Number(values.fixtures??32),offset=Number(values.offset??0),stride=Number(values.workers??4);
  const selected=values.duties?values.duties.split(','):DUTIES;
  const crossDivision=values['cross-division'];
  assert.ok(Number.isInteger(count)&&count>1&&Number.isInteger(offset)&&offset>=0);
  if(crossDivision) assert.ok(values.candidate && count%2===0 && offset%2===0,'Use complete home/away pairs');
  assert.ok(Number.isInteger(stride)&&stride>0&&stride<=16&&selected.every(d=>DUTIES.includes(d)));
  assert.ok(values.out&&values.baseline&&values.digest);
  const prefix=values['seed-prefix']??'reserve-duty-',rows=[],workers=[];
  try {
    await Promise.all(Array.from({length:Math.min(count,stride)},(_,start)=>new Promise((resolve,reject)=>{
      const w=new Worker(new URL(import.meta.url),{workerData:{start,stride,count,offset,prefix,selected,baseline:values.baseline,
        digest:values.digest,candidate:values.candidate,candidateDigest:values['candidate-digest'],supportShape:values['support-shape'],crossDivision}});
      workers.push(w);w.on('message',r=>rows.push(r));w.on('error',reject);w.on('exit',c=>c?reject(new Error('worker '+c)):resolve());
    })));
  } finally {await Promise.all(workers.map(w=>w.terminate()));}
  rows.sort((a,b)=>a.index-b.index);
  assert.deepEqual(rows.map(r=>r.index),Array.from({length:count},(_,i)=>offset+i));
  assert.equal(new Set(rows.map(r=>r.inputDigest)).size,count);
  const ratios={
    meanFacing:['goalFacingSum','closeContacts'],meanRun:['runMetres','intended'],meanForward:['forwardMetres','intended'],
    meanDepth:['supportDepth','supportSamples'],meanWidth:['supportWidth','supportSamples'],
    preKickFacing:['supportFacing','supportSamples'],inRangeShare:['supportInRange','supportSamples'],
    closedShare:['closed','closeContacts'],firstTimeShare:['firstTime','closeContacts'],
  };
  const measured=(r,k)=>ratios[k]?ratios[k].map(field=>r[field]):[r[k],1];
  const fields=['passesToRange','closeContacts','closed','fast','ready','firstTime','intended','meanFacing','meanRun','meanForward'];
  if(values['support-shape']) fields.push('meanDepth','meanWidth','preKickFacing','inRangeShare','closedShare','firstTimeShare','suppliedClose','suppliedFirstTime');
  const summary={};
  for (const arm of new Set(rows.flatMap(r=>Object.keys(r.arms)))) {
    const cases=rows.filter(r=>r.arms[arm]);
    const groups=values.candidate?['all',...new Set(cases.flatMap(r=>[...Object.keys(r.full.duties),...Object.keys(r.arms[arm].duties)]))]:['all',arm];
    const item=summary[arm]={fixtures:cases.length};
    for (const g of groups) item[g]=Object.fromEntries(fields.map(k=>{
      const samples=cases.map(r=>{
        const pair=values.candidate?[r.full,r.arms[arm]]:[r.arms[arm],r.full];
        return pair.map(s=>measured(g==='all'?s.all:s.duties[g]??blank(),k));
      });
      if(!crossDivision) return [k,pairedEstimate(samples)];
      // Treat the two legs against the same opponent as one bootstrap unit.
      const blocks=[];
      for(let i=0;i<cases.length;i+=2) {
        assert.equal(cases[i].home,cases[i+1].away);assert.equal(cases[i].away,cases[i+1].home);
        blocks.push(samples[i].map(([n,d],j)=>[n+samples[i+1][j][0],d+samples[i+1][j][1]]));
      }
      return [k,pairedEstimate(blocks)];
    }));
  }
  await mkdir(path.dirname(values.out),{recursive:true});
  await writeFile(values.out,JSON.stringify({reference:values.digest,candidate:values['candidate-digest'],prefix,offset,fixtures:count,
    matches:rows.reduce((n,r)=>n+1+Object.keys(r.arms).length,0),source:rows[0].source,
    design:values.candidate?'Same unmodified club fixture on both kernels.':'Enabled minus disabled, restricted to fixtures listing that duty; other duties, team plans, lineups and seed fixed. Individual 95% fixture bootstrap intervals.',
    ...(values.candidate?{fixtureSet:crossDivision?'cross-division':'league schedule',
      bootstrapUnit:crossDivision?'home/away pair':'fixture',primary:'firstTime per match for both teams combined',
      observations:rows.map(({index,home,away,inputDigest,full,arms})=>({index,home,away,inputDigest,
        reference:full.all.firstTime,candidate:arms.candidate.all.firstTime}))}:{}),
    summary},null,2)+'\n');
}
