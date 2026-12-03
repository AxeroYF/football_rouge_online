import {performance, PerformanceObserver} from 'node:perf_hooks';
import {mkdir,writeFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import path from 'node:path';
import * as v4 from '../../v4/engine.js';
import * as v5 from '../core/engine.js';
import {demoInput} from '../../v4/fixtures.js';
import {createAwareness, refreshAwareness} from '../spatial/awareness.js';
import {sourceManifest} from '../../../scripts/v5-kernel.mjs';

const {values}=parseArgs({options:{out:{type:'string'},observations:{type:'string'}}});
const observations=Number(values.observations??12000),budget=.15;
if (!Number.isSafeInteger(observations) || observations<1000 || observations>200000) throw new Error('观测数量需为 1000–200000');
const idle=()=>new Promise(resolve=>setImmediate(resolve));

async function measure(engine) {
  const field=createAwareness(), match=engine.createMatch(demoInput({seed:'pitch-control-timing',duration:180}),{recording:false});
  const samples=[];
  for(let i=0;i<45;i++) {
    engine.advanceMatch(match,20);
    samples.push(structuredClone(match.state));
  }
  for(let i=0;i<2000;i++) refreshAwareness(field,samples[i%samples.length]);
  const starts=new Float64Array(observations),durations=new Float64Array(observations);
  const entries=[];
  const supported=PerformanceObserver.supportedEntryTypes.includes('gc');
  const observer=new PerformanceObserver(list=>entries.push(...list.getEntries()));
  if (supported) observer.observe({entryTypes:['gc']});
  await idle();
  for(let i=0;i<observations;i++){
    const s=samples[i%samples.length],start=performance.now();
    refreshAwareness(field,s);
    durations[i]=performance.now()-start;starts[i]=start;
  }
  const end=starts.at(-1)+durations.at(-1);
  await idle();await idle();
  entries.push(...observer.takeRecords());observer.disconnect();
  const gc=entries.filter(e=>e.startTime>=starts[0] && e.startTime<end);
  let overBudget=0,overlapping=0;
  for(let i=0;i<observations;i++){
    if (durations[i]>budget) overBudget++;
    if (gc.some(e=>e.startTime<starts[i]+durations[i] && e.startTime+e.duration>=starts[i])) overlapping++;
  }
  durations.sort();
  const quantile=p=>durations[Math.ceil(p*durations.length)-1];
  return {distinctStates:samples.length,players:samples[0].players.filter(p=>p.active).length,cells:field.control.length,
    warmup:2000,observations,medianMs:quantile(.5),p95Ms:quantile(.95),p99Ms:quantile(.99),maxMs:durations.at(-1),
    overBudget,budgetMs:budget,p95WithinBudget:quantile(.95)<budget,gc:{observable:supported,events:gc.length,
      totalMs:gc.reduce((sum,e)=>sum+e.duration,0),overlappingRefreshes:overlapping}};
}

const report={format:'yffm-v5-spatial-timing-1',node:process.version,arch:process.arch,platform:process.platform,
  sourceDigest:sourceManifest().sourceDigest,patch35Replay:await measure(v4),reserveSimulation:await measure(v5)};
if(values.out){await mkdir(path.dirname(values.out),{recursive:true});await writeFile(values.out,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(report,null,2));
