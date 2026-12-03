import {parseArgs} from 'node:util';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixture} from './benchmark.js';
import {loadReserveBundle} from '../../../scripts/v5-kernel.mjs';
import * as current from '../core/engine.js';
import * as patch35 from '../../v4/engine.js';

const contact=new Set(['receive','interception','miscontrol','deflection','pass','shot','offside','loose','out','woodwork']);
export function classifyPasses(events) {
  const first=new Map(), rows=[];
  for (const e of events) {
    if (e.decisionId!=null && contact.has(e.type) && !first.has(e.decisionId)) first.set(e.decisionId,e);
  }
  for (const e of events) {
    if (e.type!=='pass') continue;
    const result=first.get(e.id),actorSide=result?.side;
    const outcome=result?.bodyPart==='head' ? actorSide===e.side?'ownHeader':'opposingHeader' : result?.type??'unlinked';
    rows.push({outcome,success:result?.type==='receive'&&actorSide===e.side,
      delay:result?result.time-e.time:null,length:Math.hypot(e.target.x-e.position.x,e.target.y-e.position.y),
      intent:e.intent??'other',pressure:e.execution?.pressureDistance,role:e.actorRole??'other',
      margin:e.decision?.candidates?.[0]?.arrivalMargin,lead:e.decision?.candidates?.[0]?.receiverLeadSeconds,
      deadBall:Boolean(e.restartType),style:e.source,trajectory:e.trajectory??'ground'});
  }
  return rows;
}

function summarize(rows) {
  const tables={};
  const record=(name,key,r)=>{
    const table=tables[name]??={};
    const g=table[key]??={attempts:0,completed:0,outcomes:{}};
    g.attempts++;if(r.success)g.completed++;
    g.outcomes[r.outcome]=(g.outcomes[r.outcome]??0)+1;
  };
  for (const r of rows) {
    record('intent',r.intent,r);record('style',r.style,r);record('trajectory',r.trajectory,r);
    record('length',r.length<8?'0–8':r.length<16?'8–16':r.length<28?'16–28':'28+',r);
    record('pressure',r.pressure==null?'unknown':r.pressure<1.5?'0–1.5':r.pressure<3?'1.5–3':r.pressure<6?'3–6':'6+',r);
    record('arrivalMargin',r.margin==null?'unknown':r.margin<-.4?'under -0.4':r.margin<0?'-0.4–0':r.margin<.4?'0–0.4':'0.4+',r);
    if (r.outcome==='interception') record('interceptionDelay',r.delay<.1?'0–0.1':r.delay<.5?'0.1–0.5':r.delay<1?'0.5–1':'1+',r);
  }
  return tables;
}

if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values}=parseArgs({options:{engine:{type:'string'},matches:{type:'string'},out:{type:'string'},bundle:{type:'string'},digest:{type:'string'}}});
  const count=Number(values.matches??16);
  if (!Number.isSafeInteger(count)||count<1||count>200||!values.out) throw new Error('需要 1–200 场和输出路径');
  let engine=values.engine==='v4'?patch35:current;
  if (values.bundle) {
    const m=JSON.parse(await readFile(path.join(values.bundle,'manifest.json'),'utf8'));
    engine=await loadReserveBundle(values.bundle,{engineVersion:m.engineVersion,sourceDigest:values.digest});
  }
  const rows=[];
  for (let i=0;i<count;i++) rows.push(...classifyPasses(engine.simulateMatch(fixture(i,5400),{recording:false}).events));
  await writeFile(values.out,JSON.stringify({matches:count,passes:rows.length,tables:summarize(rows)},null,2)+'\n');
}
