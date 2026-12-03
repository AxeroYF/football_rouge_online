import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {isMainThread,parentPort,Worker,workerData} from 'node:worker_threads';
import {sampleLeague,openFriendlyKernel,startFriendly,saveFriendly,resumeFriendly,friendlyResult} from './friendly.js';
import {labeledShots} from './shot-samples.js';

const weather=['sunny','rain','storm','snow','superStorm'];
const referees=['standard','lenient','strict'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function finish(api,match,step) {
  while (match.state.phase!=='finished') {
    api.advanceMatch(match,step);
    if (match.state.time>match.state.input.duration*3+1800) throw new Error('本地友谊赛未能结束');
  }
}

async function run({engine,bundle,digest,snapshot,matches,workers,start,restoreEvery,seedPrefix,collectShots}) {
  const kernel=await openFriendlyKernel(engine,{bundle,digest}),ids=snapshot.teams.map(t=>t.id);
  for (let i=start;i<matches;i+=workers) {
    const home=i%ids.length,offset=1+Math.floor(i/ids.length)%(ids.length-1),away=(home+offset)%ids.length;
    const cycle=Math.floor(i/(ids.length*(ids.length-1)));
    const conditions={weather:weather[(i+cycle)%weather.length],referee:referees[(i+cycle)%referees.length]};
    const m=startFriendly(kernel,snapshot,{homeId:ids[home],awayId:ids[away],seed:seedPrefix+i,
      fixtureId:'reserve-soak-'+i,duration:5400,environment:conditions});
    let saved=null;
    const block=restoreEvery?Math.floor(i/restoreEvery):0, mode=block%3;
    if (restoreEvery && i%restoreEvery===block%restoreEvery) {
      if (mode===0) {
        while (m.state.phase!=='finished' && (m.state.time<2 || m.state.ball.mode!=='flight')) kernel.api.advanceMatch(m,1);
      } else if (mode===1) {
        while (!['halftime','finished'].includes(m.state.phase)) kernel.api.advanceMatch(m,20);
      } else {
        while (m.state.phase!=='finished' && (m.state.clock.period===1 || m.state.phase!=='restart')) kernel.api.advanceMatch(m,5);
      }
      saved=saveFriendly(kernel,m);
    }
    finish(kernel.api,m,250);
    const stateHash=hash(m.state),eventsHash=hash(m.events),result=friendlyResult(kernel,m),resultHash=hash(result);
    if (saved) {
      const restored=await resumeFriendly(saved,{bundle,digest});
      finish(restored.kernel.api,restored.match,137);
      assert.equal(hash(restored.match.state),stateHash,'State diverged after restore '+i);
      assert.equal(hash(restored.match.events),eventsHash,'Events diverged after restore '+i);
      assert.equal(hash(friendlyResult(restored.kernel,restored.match)),resultHash,'Reporting diverged after restore '+i);
    }
    assert.equal(result.settlementAllowed,false);
    const weatherStop=m.state.weatherStopped!==undefined;
    assert.ok(!weatherStop || conditions.weather==='superStorm','Wrong weather termination '+i);
    assert.ok(result.abandoned || weatherStop || result.periods.length===2,'Unexpected incomplete fixture '+i);
    for(const stats of result.stats) assert.ok(stats.xg>=0 && stats.xg<=stats.shots && stats.completed<=stats.passes);
    parentPort.postMessage({i,clubs:[home,away],...conditions,score:result.score,periods:result.periods.length,
      stoppedByWeather:weatherStop,abandoned:result.abandoned,restored:saved?saved.checkpoint.state.phase:null,
      stateHash,eventsHash,resultHash,inputDigest:result.inputDigest,events:m.events.length,
      injuries:m.events.filter(e=>e.type==='injury').length,cards:m.events.filter(e=>e.type==='redCard').length,
      shotAttempts:result.stats.reduce((n,s)=>n+s.shots,0),counts:result.stats.map(s=>({passes:s.passes,completed:s.completed,xg:s.xg})),
      ...(collectShots?{shots:labeledShots(m.events)}:{}),
      sourceDigest:kernel.sourceDigest,reportModelId:result.reportModelId});
  }
}

if (!isMainThread) {
  await run(workerData);
} else {
  const {values}=parseArgs({options:{...Object.fromEntries(['engine','bundle','digest','matches','workers','restore-every','seed-prefix','out'].map(k=>[k,{type:'string'}])),
    'collect-shots':{type:'boolean'}}});
  const engine=values.engine??'v5',matches=Number(values.matches??32),workers=Math.min(matches,Number(values.workers??4)),restoreEvery=Number(values['restore-every']??4);
  const seedPrefix=values['seed-prefix']??'v5-friendly-soak-';
  if(values['collect-shots'] && engine!=='v5') throw new Error('实际名单射门模型验证需要 V5 内核');
  if (!values.out || !Number.isSafeInteger(matches)||matches<1||matches>2000 || !Number.isSafeInteger(workers)||workers<1||workers>16 ||
      !Number.isSafeInteger(restoreEvery)||restoreEvery<0) throw new Error('实验参数无效');
  const {snapshot}=await sampleLeague(),original=hash(snapshot),rows=[],pool=[];
  try {
    await Promise.all(Array.from({length:workers},(_,start)=>new Promise((resolve,reject)=>{
      const worker=new Worker(new URL(import.meta.url),{workerData:{engine,bundle:values.bundle,digest:values.digest,snapshot,matches,workers,start,restoreEvery,seedPrefix,collectShots:values['collect-shots']}});
      pool.push(worker);worker.on('message',r=>{rows.push(r);if (rows.length%25===0) console.error(rows.length+'/'+matches);});
      worker.once('error',reject);worker.once('exit',code=>code?reject(new Error('工作线程退出 '+code)):resolve());
    })));
  } finally {await Promise.all(pool.map(w=>w.terminate()));}
  assert.equal(hash(snapshot),original);assert.equal(rows.length,matches);
  rows.sort((a,b)=>a.i-b.i);assert.equal(new Set(rows.map(r=>r.sourceDigest)).size,1);
  const report={format:'yffm-reserve-friendly-soak-1',engine,sourceDigest:rows[0].sourceDigest,clubs:snapshot.teams.length,
    sourceFingerprint:snapshot.fingerprint,matches,workers,seedPrefix,restoreEvery,reportModelId:rows[0].reportModelId,
    distinctPairings:new Set(rows.map(r=>r.clubs.join('/'))).size,restored:rows.filter(r=>r.restored).length,
    weatherStops:rows.filter(r=>r.stoppedByWeather).length,abandoned:rows.filter(r=>r.abandoned).length,
    goals:rows.reduce((sum,r)=>sum+r.score[0]+r.score[1],0),redCards:rows.reduce((t,r)=>t+r.cards,0),injuries:rows.reduce((t,r)=>t+r.injuries,0),
    verifiedEvents:rows.reduce((t,r)=>t+r.events,0),rows};
  await mkdir(path.dirname(values.out),{recursive:true});await writeFile(values.out,JSON.stringify(report)+'\n');
  const {rows:omit,...summary}=report;console.log(JSON.stringify(summary,null,2));
}
