import assert from 'node:assert/strict';
import {availableParallelism,cpus} from 'node:os';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {fixture} from './benchmark.js';
import {openFriendlyKernel} from './friendly.js';

const quantile=(xs,p)=>xs.toSorted((a,b)=>a-b)[Math.ceil(p*xs.length)-1];
if(!isMainThread) {
  const {start,workers,fixtures,seedPrefix,bundle,digest}=workerData;
  const kernels=[await openFriendlyKernel('v4'),await openFriendlyKernel('v5',{bundle,digest})];
  for(const k of kernels)k.api.simulateMatch(fixture(start,5400,'timing-warmup-'),{recording:false});
  for(let i=start;i<fixtures;i+=workers) {
    const first=(Math.floor(i/workers)+start)%2,elapsed=[0,0];
    for(const side of [first,1-first]) {
      const input=fixture(i,5400,seedPrefix);
      const before=performance.now();
      const m=kernels[side].api.simulateMatch(input,{recording:false});
      elapsed[side]=performance.now()-before;
      assert.equal(m.state.phase,'finished');
    }
    parentPort.postMessage({i,first,elapsed,digests:kernels.map(k=>k.sourceDigest)});
  }
} else {
  const {values}=parseArgs({options:Object.fromEntries(['fixtures','workers','seed-prefix','out','bundle','digest'].map(k=>[k,{type:'string'}]))});
  const fixtures=Number(values.fixtures??96),workers=Number(values.workers??4),seedPrefix=values['seed-prefix']??'reserve-paired-timing-';
  if(!values.out || !values.bundle || !/^[a-f0-9]{64}$/.test(values.digest) || !Number.isInteger(fixtures) || fixtures<4 ||
     fixtures>1000 || !Number.isInteger(workers) || workers<1 || workers>Math.min(fixtures,16))throw new Error('耗时对照参数无效');
  const rows=[],pool=[];
  try {
    await Promise.all(Array.from({length:workers},(_,start)=>new Promise((resolve,reject)=>{
      const w=new Worker(new URL(import.meta.url),{workerData:{start,workers,fixtures,seedPrefix,bundle:values.bundle,digest:values.digest}});
      pool.push(w);w.on('message',r=>rows.push(r));w.on('error',reject);w.on('exit',n=>n?reject(new Error('耗时测量进程退出 '+n)):resolve());
    })));
  } finally {await Promise.all(pool.map(w=>w.terminate()));}
  rows.sort((a,b)=>a.i-b.i);
  assert.equal(rows.length,fixtures);
  assert.equal(new Set(rows.map(r=>r.digests.join('/'))).size,1);
  const report={format:'yffm-v5-paired-timing-1',node:process.version,platform:process.platform,cpu:cpus()[0].model,
    logicalProcessors:availableParallelism(),workers,fixtures,seedPrefix,sourceDigests:rows[0].digests,
    method:'One full warm-up fixture per engine per worker. Each worker runs both engines for the same seed, alternating first engine. Duration covers non-recorded simulation, initialization and event generation. Wall time includes OS scheduling and GC.',
    patch35First:rows.filter(r=>r.first===0).length,engines:{},pairedMedianRatio:quantile(rows.map(r=>r.elapsed[1]/r.elapsed[0]),.5)};
  for(const [side,key] of ['patch35','v5'].entries()) {
    const times=rows.map(r=>r.elapsed[side]);
    report.engines[key]={medianMs:quantile(times,.5),p95Ms:quantile(times,.95),maximumMs:Math.max(...times)};
  }
  await mkdir(path.dirname(values.out),{recursive:true});
  await writeFile(values.out,JSON.stringify(report,null,2)+'\n');
}
