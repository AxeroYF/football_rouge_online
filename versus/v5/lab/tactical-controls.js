import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {fixture} from './benchmark.js';
import {pairedEstimate} from './compare.js';
import {loadReserveBundle} from '../../../scripts/v5-kernel.mjs';

const settings={width:[.55,1.15],press:[.15,.9],directness:[.15,.9],tempo:[.15,.9]};
const primary={width:'inPossessionWidth',press:'pressingPlayerSeconds',directness:'forwardMetresPerPass',tempo:'secondsFromReceptionToPass'};
function observe(api,index,knob,level,seed) {
  const input=fixture(index,5400,seed),side=index%2;
  input.teams[side].preset='balanced';
  input.teams[side].instructions={...input.teams[side].instructions,[knob]:level};
  const m=api.createMatch(input,{recording:false}),s=m.state;
  let width=0,samples=0;
  while(s.phase!=='finished') {
    api.advanceMatch(m,50);
    if(s.phase!=='playing' || s.lastOwner!==side || !['held','flight'].includes(s.ball.mode)) continue;
    const ys=s.players.filter(p=>p.active && p.side===side && p.role!=='GK').map(p=>p.y);
    if(ys.length===10) {width+=Math.max(...ys)-Math.min(...ys);samples++;}
  }
  let receive=null,held=0,exits=0,forward=0,passes=0,through=0;
  for(const e of m.events) {
    if(e.type==='stoppage' || e.type==='transition') receive=null;
    if(e.type==='receive' && e.side===side) receive=e;
    if(e.type!=='pass' && e.type!=='shot') continue;
    if(e.side===side && e.type==='pass' && !e.restartType && e.to) {
      passes++;forward+=(e.target.x-e.position.x)*e.clock.attackDirections[side];
      if(e.intent==='throughBall') through++;
      if(receive?.actor===e.actor) {held+=e.time-receive.time;exits++;}
    }
    receive=null;
  }
  return {inPossessionWidth:[width,samples],pressingPlayerSeconds:[s.stats[side].pressSeconds,1],
    forwardMetresPerPass:[forward,passes],secondsFromReceptionToPass:[held,exits],
    throughShare:[through,passes],passCompletion:[s.stats[side].completed,s.stats[side].passes],goals:[s.score[side],1]};
}

if(!isMainThread) {
  const {bundle,digest,knobs,pairs,seed,start,workers}=workerData;
  const m=JSON.parse(await readFile(path.join(bundle,'manifest.json'),'utf8'));
  const api=await loadReserveBundle(bundle,{sourceDigest:digest,engineVersion:m.engineVersion});
  for(let task=start;task<pairs*knobs.length;task+=workers) {
    const index=Math.floor(task/knobs.length),knob=knobs[task%knobs.length];
    const arms=settings[knob].map(level=>observe(api,index,knob,level,seed));
    parentPort.postMessage({index,knob,arms});
  }
} else {
  const {values}=parseArgs({options:Object.fromEntries(['pairs','workers','knobs','seed-prefix','bundle','digest','out'].map(k=>[k,{type:'string'}]))});
  const pairs=Number(values.pairs??50),workers=Number(values.workers??4),knobs=(values.knobs??Object.keys(settings).join(',')).split(',');
  if(!values.bundle || !values.out || !/^[a-f0-9]{64}$/.test(values.digest) ||
      !Number.isSafeInteger(pairs) || pairs<2 || pairs>1000 || !Number.isSafeInteger(workers) || workers<1 || workers>16 ||
      new Set(knobs).size!==knobs.length || knobs.some(k=>!Object.hasOwn(settings,k))) throw new Error('战术对照实验参数无效');
  const seed=values['seed-prefix']??'v5-coach-controls-',rows=[],pool=[];
  try {
    await Promise.all(Array.from({length:workers},(_,start)=>new Promise((resolve,reject)=>{
      const worker=new Worker(new URL(import.meta.url),{workerData:{bundle:values.bundle,digest:values.digest,pairs,workers,knobs,seed,start}});
      pool.push(worker);worker.on('message',row=>{rows.push(row);if(rows.length%50===0) console.error(rows.length+'/'+(pairs*knobs.length));});
      worker.once('error',reject);worker.once('exit',code=>code?reject(new Error('战术对照工作线程退出 '+code)):resolve());
    })));
  } finally {await Promise.all(pool.map(w=>w.terminate()));}
  if(rows.length!==pairs*knobs.length) throw new Error('战术对照实验缺少比赛');
  rows.sort((a,b)=>a.index-b.index || a.knob.localeCompare(b.knob));
  const controls={};
  for(const knob of knobs) {
    const sample=rows.filter(r=>r.knob===knob);
    const metrics=Object.fromEntries(Object.keys(sample[0].arms[0]).map(key=>[key,pairedEstimate(sample.map(r=>r.arms.map(arm=>arm[key])))]));
    controls[knob]={levels:settings[knob],primary:primary[knob],metrics};
    console.log(knob,metrics[primary[knob]]);
  }
  const result={format:'yffm-v5-tactical-controls-1',sourceDigest:values.digest,seedPrefix:seed,pairsPerControl:pairs,
    matches:pairs*knobs.length*2,interval:'1200 paired fixture bootstrap draws; descriptive, unadjusted 95% intervals',
    sample:'Balanced test team, alternating venue. Both arms share an opponent, lineup and seed. Width samples are 10 s apart during own possession with all ten outfield players.',
    observationsDigest:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),controls};
  await mkdir(path.dirname(values.out),{recursive:true});await writeFile(values.out,JSON.stringify(result,null,2)+'\n');
}
