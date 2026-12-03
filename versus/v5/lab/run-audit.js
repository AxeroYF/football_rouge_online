import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {fixture} from './benchmark.js';
import {sourceManifest,loadReserveBundle} from '../../../scripts/v5-kernel.mjs';
import * as live from '../core/engine.js';

const {values}=parseArgs({options:Object.fromEntries(['matches','out','bundle','digest','seed-prefix'].map(k=>[k,{type:'string'}]))});
const matches=Number(values.matches??16),seedPrefix=values['seed-prefix']??'engine-ab-1-';
if (!Number.isInteger(matches)||matches<1||matches>200||!values.out) throw new Error('需要 1–200 场和输出路径');
const manifest=values.bundle?JSON.parse(await readFile(path.join(values.bundle,'manifest.json'),'utf8')):sourceManifest();
const engine=values.bundle?await loadReserveBundle(values.bundle,{engineVersion:manifest.engineVersion,sourceDigest:values.digest}):live;

const samples=[],transitions=[[0,0,0],[0,0,0],[0,0,0]],examples=[];
let runs=0,eligibleGroundPasses=0,changedRunner=0;
let eligibleLineRuns=0,receivedBeyondLine=0,throughAttempts=0,throughControlled=0,firstTimeFeet=0;
for (let index=0;index<matches;index++) {
  const m=engine.createMatch(fixture(index,5400,seedPrefix),{recording:false});
  const observed=new Map();
  while (m.state.phase!=='finished') {
    engine.advanceMatch(m);
    if (m.state.phase!=='playing') continue;
    for (const p of m.state.players) {
      const run=p.task?.anticipation;
      if (!run || !p.active) continue;
      const previous=observed.get(run.flightId);
      if (previous) {
        if (previous.runner!==p.key) changedRunner++;
      } else {
        observed.set(run.flightId,{...run,runner:p.key,side:p.side});
      }
    }
  }
  const receipts=new Map();
  for(const e of m.events) if(e.type==='receive') receipts.set(e.decisionId,e);
  for (const e of m.events) {
    if (e.type==='shot' && e.firstTime && e.bodyPart==='foot') firstTimeFeet++;
    if (e.type!=='pass'||!e.to||e.restartType||e.trajectory!=='ground'||!e.receiverAtKick) continue;
    const dir=e.clock.attackDirections[e.side];
    const depth=x=>dir===1?x:105-x;
    const third=x=>Math.max(0,Math.min(2,Math.floor(depth(x)/35)));
    transitions[third(e.position.x)][third(e.receiverAtKick.x)]++;
    eligibleGroundPasses++;
    const got=receipts.get(e.id);
    if(e.intent==='throughBall') {throughAttempts++;if(got?.actor===e.to) throughControlled++;}
    const x=depth(e.receiverAtKick.x),gap=e.offside?.line-x;
    if(got?.actor!==e.to || x<42 || x>99 || x<depth(e.position.x)+2 || !(gap>=-.15 && gap<=13) ||
        Math.hypot(e.receiverAtKick.x-e.position.x,e.receiverAtKick.y-e.position.y)>50) continue;
    eligibleLineRuns++;
    if(depth(got.position.x)>=e.offside.line+.5 && depth(got.position.x)>=x+2) receivedBeyondLine++;
  }
  for (const run of observed.values()) {
    runs++;
    const receipt=receipts.get(run.flightId);
    if (receipt?.actor!==run.receiver) continue;
    const offset=run.at-receipt.time;
    samples.push(offset);
    if (examples.length<8 && examples.every(e=>e.match!==index)) examples.push({match:index,seed:seedPrefix+index,
      side:run.side,passId:run.flightId,runner:run.runner,receiver:run.receiver,runTime:run.at,receiptTime:receipt.time,offset});
  }
}
if (changedRunner) throw new Error('一次传球的提前接应发生重复分配：'+changedRunner);
if (!values.bundle && sourceManifest().sourceDigest!==manifest.sourceDigest) throw new Error('采集过程中内核发生变化');
samples.sort((a,b)=>a-b);
const q=p=>samples.length?samples[Math.floor(p*(samples.length-1))]:null;
const report={format:'yffm-v5-run-audit-1',sourceDigest:manifest.sourceDigest,matches,seedPrefix,
  groundPassesWithIntendedReceiver:eligibleGroundPasses,originToReceiverAtKickThirds:transitions,
  anticipatedSupportRuns:runs,matchedControlledReceptions:samples.length,changedRunner,
  throughAttempts,throughControlled,eligibleCompletedLinePasses:eligibleLineRuns,receivedBeyondInitialLine:receivedBeyondLine,firstTimeFeet,
  runStartMinusReceptionSeconds:{p10:q(.1),median:q(.5),p90:q(.9)},examples};
await mkdir(path.dirname(values.out),{recursive:true});await writeFile(values.out,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,examples:undefined},null,2));
