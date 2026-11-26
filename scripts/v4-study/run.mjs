import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';
import {dependencyHashes} from '../v4-source-hashes.mjs';
import {child,integer,read,write,digest,requireArg} from './io.mjs';
import {summarize,markdown} from './report.mjs';
import {loadEngineBundle} from '../../versus/v4-rollout/bundle.js';

export async function run(args) {
  const pack=requireArg(args,'pack'),out=requireArg(args,'out');
  const index=read(child(pack,'study.json'));
  assert.equal(index.format,'yffm-v4-study-1');
  const engines=Object.fromEntries(Object.keys(index.engines).map(k=>{
    assert.match(k,/^[0-9a-f]{64}$/);return [k,child(pack,'engines/'+k)];
  }));
  function resolveEngine(value){
    if(engines[value])return value;
    const dir=path.resolve(value), pin=read(path.join(dir,'manifest.json'));
    assert.match(pin.sourceDigest,/^[0-9a-f]{64}$/);engines[pin.sourceDigest]=dir;
    return pin.sourceDigest;
  }
  const baseline=resolveEngine(args.baseline??index.baseline);
  const candidate=args.candidate && resolveEngine(args.candidate);
  const seeds=integer(args.seeds??1,'seeds'),limit=integer(args.limit??index.fixtures.length,'limit');
  const selection=index.fixtures.filter(f=>(!args.season||f.season===args.season)&&(!args.fixture||f.id===args.fixture));
  // Interleave seasons/competitions for the pilot instead of taking only the oldest league.
  const buckets=Map.groupBy(selection,f=>[f.season,f.competition,f.division].join('/'));
  const fixtures=[];
  for(let n=0;fixtures.length<Math.min(limit,selection.length);n++){
    for(const b of buckets.values())if(b[n]&&fixtures.length<limit)fixtures.push(b[n]);
  }
  assert.ok(fixtures.length,'筛选结果没有比赛');
  const scenarios=[...new Set(['original',...(args.scenarios??'original').split(',')])];
  assert.ok(scenarios.every(x=>['original','fitness90','swap','noCoachAttributes'].includes(x)),'未知场景');
  const workers=integer(args.workers??Math.min(4,Math.max(1,os.availableParallelism()-1)),'workers');
  const probe=args.probe!=='off', root=fileURLToPath(new URL('../../',import.meta.url));
  const code=digest(dependencyHashes(['scripts/v4-study/worker.mjs','versus/v2/match-parameters-v2.json'],root));
  const tasks=new Map(),requests=[];
  function schedule(role,fixture,engine,seed,scenario){
    const key=digest([code,process.versions.node,probe,fixture.inputDigest,engine,seed,scenario]);
    if(!tasks.has(key))tasks.set(key,{fixture,engine,seed,scenario,key});
    requests.push({role,fixture,engine,seed,scenario,key});
  }
  for(const f of fixtures){
    schedule('historical',f,f.engine,0,'original');
    for(let seed=0;seed<seeds;seed++)for(const scenario of scenarios){
      schedule('baseline',f,baseline,seed,scenario);
      if(candidate)schedule('candidate',f,candidate,seed,scenario);
    }
  }
  const list=[...tasks.values()],results=new Map();let next=0,completed=0,cached=0;
  for(const id of new Set(list.map(t=>t.engine))){
    const pin=read(path.join(engines[id],'manifest.json'));assert.equal(pin.sourceDigest,id);
    await loadEngineBundle(engines[id],pin);
  }
  for(const f of fixtures)assert.equal(digest(read(child(pack,f.file))),f.inputDigest,'输入包损坏 '+f.id);
  const runId=digest([code,dependencyHashes(['scripts/v4-study/run.mjs'],root),index.revision,probe,process.versions.node,requests.map(r=>[r.role,r.fixture.id,r.fixture.expected,r.key])]);
  const reportDir=path.join(out,'reports',runId);
  fs.mkdirSync(reportDir,{recursive:true});
  console.log('fixtures='+fixtures.length+' uniqueRuns='+list.length+' workers='+Math.min(workers,list.length)+' reports='+reportDir);
  const started=performance.now();
  const pool=[];
  try{
    await Promise.all(Array.from({length:Math.min(workers,list.length)},()=>new Promise((resolve,reject)=>{
      const env={...process.env,YDL_PLAYER_CARD_STUDIO_PATH:path.join(out,'isolated-catalog','studio.json'),
        YDL_PLAYER_PROFILE_ROOT:path.join(out,'isolated-catalog','profiles')};
      const w=new Worker(new URL('./worker.mjs',import.meta.url),{env,workerData:{pack,out,engines,probe}});
      pool.push(w);let finished=false;
      function dispatch(){
        if(next===list.length){finished=true;resolve();return;}
        w.postMessage(list[next++]);
      }
      w.on('message',msg=>{
        if(msg.error){reject(Error(msg.error));return;}
        results.set(msg.key,msg.result);completed++;
        if(msg.cached)cached++;
        if(completed%10===0||completed===list.length)console.log('completed='+completed+'/'+list.length);
        dispatch();
      });
      w.once('error',reject);w.once('exit',code=>{if(!finished)reject(Error('worker exit '+code));});
      dispatch();
    })));
  }finally{await Promise.all(pool.map(w=>w.terminate()));}
  const rows=requests.map(r=>({...r,result:results.get(r.key)}));
  const failed=[];
  for(const r of rows.filter(r=>r.role==='historical')){
    if(!isDeepStrictEqual(r.fixture.expected,r.result.check))failed.push({fixture:r.fixture.id,expected:r.fixture.expected,actual:r.result.check});
  }
  const checks={total:fixtures.length,passed:fixtures.length-failed.length,failed};
  const report={format:'v4-study-report-1',fixtures:fixtures.length,revision:index.revision,uniqueRuns:list.length,
    baseline,candidate:candidate??null,seeds,scenarios,probe,code,node:process.versions.node,
    execution:{workers:pool.length,newMatches:list.length-cached,cached,elapsedSeconds:(performance.now()-started)/1000},
    ...summarize(rows,checks),runs:requests.map(({fixture,...r})=>({...r,fixture:fixture.id}))};
  write(path.join(reportDir,'report.json'),report);
  fs.writeFileSync(path.join(reportDir,'report.md'),markdown(report));
  console.log('历史复现 '+checks.passed+'/'+checks.total+'；'+reportDir);
  if(failed.length)throw Error('历史复现不一致，详情见 report.json 的 checks.failed');
}
