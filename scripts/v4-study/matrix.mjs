import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {dependencyHashes} from '../v4-source-hashes.mjs';
import {child,digest,integer,read,requireArg,write} from './io.mjs';
import {loadEngineBundle} from '../../versus/v4-rollout/bundle.js';

function coverage(axes,rows){
  const marginals=axes.map(a=>new Uint32Array(a.levels.length)),triples=new Set();
  const indices=['home.formation','away.formation','weather'].map(k=>axes.findIndex(a=>a.name===k));
  for(const v of rows){
    v.forEach((n,i)=>marginals[i][n]++);
    triples.add(indices.map(i=>v[i]).join('/'));
  }
  let seen=0,possible=0;
  const gaps=[];
  for(let i=0;i<axes.length;i++)for(let j=0;j<i;j++){
    const width=axes[j].levels.length,n=width*axes[i].levels.length,hit=new Uint8Array(n);
    let count=0;
    for(const v of rows){const pos=v[i]*width+v[j];if(!hit[pos]){hit[pos]=1;if(++count===n)break;}}
    seen+=count;possible+=n;
    if(count<n)gaps.push({a:axes[i].name,b:axes[j].name,seen:count,possible:n});
  }
  return {axes:axes.length,pairs:{seen,possible},leastCovered:gaps.sort((a,b)=>a.seen/a.possible-b.seen/b.possible).slice(0,30),
    formationWeather:{seen:triples.size,possible:indices.reduce((p,i)=>p*axes[i].levels.length,1)},
    levels:Object.fromEntries(axes.map((a,i)=>[a.name,Array.from(marginals[i])]))};
}
export async function matrix(args){
  const pack=requireArg(args,'pack'),out=requireArg(args,'out');
  process.env.YDL_PLAYER_CARD_STUDIO_PATH=path.join(out,'isolated','studio.json');
  process.env.YDL_PLAYER_PROFILE_ROOT=path.join(out,'isolated','profiles');
  const {axesFor,catalogFor,designVector}=await import('./design.mjs');
  const index=read(child(pack,'study.json')),catalog=catalogFor(pack),axes=axesFor(catalog);
  const bundle=args.engine?path.resolve(args.engine):child(pack,'engines/'+index.baseline);
  const pin=read(path.join(bundle,'manifest.json'));await loadEngineBundle(bundle,pin);
  const duration=integer(args.duration??5400,'duration'),seeds=integer(args.seeds??(args.selection?8:2),'seeds');
  assert.ok(duration>=10&&duration<=5400&&duration%2===0);
  const workers=integer(args.workers??Math.max(1,Math.min(4,os.availableParallelism()-1)),'workers');
  const origin=args.origin??'matrix-v1',phase=args.selection?'confirm':'train',root=fileURLToPath(new URL('../../',import.meta.url));
  const contract=digest([dependencyHashes(['scripts/v4-study/matrix-worker.mjs','versus/v2/match-parameters-v2.json'],root),
    axes,catalog,pin.sourceDigest,duration,origin,process.version]);
  const start=integer(args.offset??0,'offset',0),selection=args.selection?read(args.selection):null;
  if(selection)assert.ok(selection.format==='v4-gpu-selection-1' && selection.contract===contract,'复验须使用相同内核、设计、时长、origin 与 Node 版本');
  const count=integer(args.cases??(selection?selection.rows.length-start:2048),'cases');
  if(selection)assert.ok(start+count<=selection.rows.length,'超出复验名单');
  const rows=Array.from({length:count},(_,i)=>{
    const source=selection?.rows[start+i],v=source?.vector??designVector(axes,start+i,origin);
    assert.ok(v.length===axes.length && v.every((n,j)=>Number.isInteger(n)&&n>=0&&n<axes[j].levels.length));
    return {vector:v,caseId:digest(v),source:source?.reason??'design',prediction:source?.prediction,values:[]};
  });
  assert.equal(new Set(rows.map(r=>r.caseId)).size,count,'有重复的设计点');
  const domain=axes.reduce((n,a)=>n*BigInt(a.levels.length),1n).toString();
  const plan={contract,origin,duration,engine:pin.sourceDigest,axes,gridSize:domain,phase,count,seeds,
    intendedCoverage:coverage(axes,rows.map(r=>r.vector))};
  const runName=[phase,start,count,seeds,digest(rows.map(r=>[r.vector,r.source,r.prediction])).slice(0,12)].join('-');
  const dir=path.join(out,contract),runDir=path.join(dir,runName);
  write(path.join(runDir,'plan.json'),plan);
  console.log(JSON.stringify({contract,axes:axes.length,cases:count,fullMatches:count*seeds,duration,runDir,pairs:plan.intendedCoverage.pairs,formationWeather:plan.intendedCoverage.formationWeather}));
  if(args.planOnly)return;
  const total=count*seeds,pool=[],started=performance.now();let next=0,done=0,cached=0;
  function saveResult(task,value){
    assert.ok(value.targets&&Object.values(value.targets).every(Number.isFinite),'无效模拟指标');
    rows[task.i].values[task.rep]=value.targets;
    if(++done%25===0)console.log(done+'/'+total+' (cache '+cached+')');
  }
  try{
    await Promise.all(Array.from({length:Math.min(workers,total)},()=>new Promise((resolve,reject)=>{
      const w=new Worker(new URL('./matrix-worker.mjs',import.meta.url),{workerData:{pack,bundle,duration,origin,phase}});
      pool.push(w);let task,finished=false;
      function dispatch(){
        while(next<total){
          const n=next++,i=Math.floor(n/seeds),rep=n%seeds,row=rows[i];
          const key=digest([contract,phase,row.caseId,rep]);
          const file=path.join(dir,'matches',key.slice(0,2),key+'.json');
          task={i,rep,key,file};
          if(fs.existsSync(file)){
            const saved=read(file);assert.ok(saved.key===key&&saved.hash===digest(saved.result),'断点校验失败 '+file);
            cached++;saveResult(task,saved.result);continue;
          }
          w.postMessage({vector:row.vector,rep});return;
        }
        finished=true;resolve();
      }
      w.on('message',r=>{try{
        if(r.error)throw Error('case '+rows[task.i].caseId+' seed '+task.rep+'\n'+r.error);
        write(task.file,{key:task.key,caseId:rows[task.i].caseId,rep:task.rep,hash:digest(r),result:r});
        saveResult(task,r);dispatch();
      }catch(e){reject(e);}});
      w.once('error',reject);w.once('exit',code=>{if(!finished)reject(Error('worker exit '+code));});
      try{dispatch();}catch(e){reject(e);}
    })));
  }finally{await Promise.all(pool.map(w=>w.terminate()));}
  const targets=Object.keys(rows[0].values[0]);
  for(const row of rows){
    row.mean=Object.fromEntries(targets.map(k=>[k,row.values.reduce((s,v)=>s+v[k],0)/seeds]));
    row.checkpoints=row.values.map((_,rep)=>{
      const key=digest([contract,phase,row.caseId,rep]);return 'matches/'+key.slice(0,2)+'/'+key+'.json';
    });
  }
  const groups={};
  for(const row of rows){const g=groups[row.source]??={n:0,mean:{}};g.n++;
    for(const k of targets)g.mean[k]=(g.mean[k]??0)+row.mean[k];}
  for(const g of Object.values(groups))for(const k of targets)g.mean[k]/=g.n;
  const contrasts={};
  if(groups['random-control'])for(const [name,g] of Object.entries(groups)){
    const [direction,metric]=name.split('-');
    if(!['high','low'].includes(direction))continue;
    const controls=groups['random-control'];
    const delta=g.mean[metric]-controls.mean[metric];
    contrasts[name]={metric,selectedConfigurations:g.n,controlConfigurations:controls.n,
      selectedMean:g.mean[metric],controlMean:controls.mean[metric],observedDifference:delta,
      inPredictedDirection:direction==='high'?delta>0:delta<0};
  }
  const seconds=(performance.now()-started)/1000;
  write(path.join(runDir,'dataset.json'),{format:'v4-matrix-truth-1',contract,axes,origin,phase,duration,engine:pin.sourceDigest,targets,seeds,rows});
  const mpHour=total>cached?(total-cached)*3600/seconds:null;
  write(path.join(runDir,'summary.json'),{phase,count,seeds,total,cached,seconds,newMatchesPerHour:mpHour,
    completedCoverage:coverage(axes,rows.map(r=>r.vector)),groups,contrasts});
  console.log('真实比赛 '+done+'，新计算 '+(total-cached)+'，每小时 '+(mpHour?.toFixed(1)??'—')+'；'+path.join(runDir,'dataset.json'));
}
