import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {compileRealMatch} from '../../v4-adapter/compile-match.js';
import {createMatchMetrics} from '../../v4-host/match-metrics.js';
import {fixture} from './benchmark.js';
import {pairedEstimate} from './compare.js';
import {openFriendlyKernel,sampleLeague} from './friendly.js';

// Swap complete team inputs independently of the surrounding match settings
// (rules, incident rates and substitutions). Traits require the source roster
// and stay with that roster. Each engine receives the
// exact same input in each cell, including the seed and home/away assignment.
const groups=['demoWithDemoRules','demoWithLeagueRules','clubWithDemoRules','clubWithLeagueRules'];
const metrics=['shots','goals','passes','inPlayMinutes'];
const sum=items=>items.reduce((a,b)=>a+b,0);
if(!isMainThread) {
  const {start,stride,count,seedPrefix,bundle,digest}=workerData;
  const kernels=[await openFriendlyKernel('v4'),await openFriendlyKernel('v5',{bundle,digest})];
  const {snapshot,schedule}=await sampleLeague(),fixtures=schedule.flatMap(r=>r.fixtures);
  for(let i=start;i<count;i+=stride) {
    const demo=fixture(i,5400,seedPrefix),seed=demo.seed;
    const club=compileRealMatch(snapshot,{...fixtures[i%fixtures.length],fixtureId:'reserve-cross-'+i,seed,duration:5400,competition:'league'}).input;
    const arms={};
    const inputs=[demo,{...club,playerEffects:false,teams:demo.teams},{...demo,playerEffects:club.playerEffects,teams:club.teams},club];
    for(const [k,input] of inputs.entries()) {
      const inputHash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
      arms[groups[k]]=kernels.map(kernel=>{
        const m=kernel.api.simulateMatch(input,{recording:false}),ledger=createMatchMetrics(null,'4.0.0-prototype.35');
        ledger.consume(m.events);
        const stats=ledger.view(m.state.time).stats;
        assert.equal(m.state.phase,'finished');
        return {inputHash,sourceDigest:kernel.sourceDigest,shots:sum(stats.map(s=>s.shots)),goals:sum(m.state.score),
          passes:sum(stats.map(s=>s.passes)),inPlayMinutes:sum(m.state.clock.played)/60};
      });
    }
    parentPort.postMessage({i,seed,arms,sourceFingerprint:snapshot.fingerprint});
  }
} else {
  const {values}=parseArgs({options:Object.fromEntries(['fixtures','workers','seed-prefix','bundle','digest','out'].map(k=>[k,{type:'string'}]))});
  const count=Number(values.fixtures??64),workers=Number(values.workers??4),seedPrefix=values['seed-prefix']??'reserve-input-crossover-';
  if(!values.bundle || !/^[a-f0-9]{64}$/.test(values.digest) || !values.out || !Number.isSafeInteger(count) || count<2 || count>112 ||
     !Number.isSafeInteger(workers) || workers<1 || workers>16) throw new Error('输入对照实验参数无效');
  const rows=[],pool=[];
  try {
    await Promise.all(Array.from({length:Math.min(count,workers)},(_,start)=>new Promise((resolve,reject)=>{
      const w=new Worker(new URL(import.meta.url),{workerData:{start,stride:workers,count,seedPrefix,bundle:values.bundle,digest:values.digest}});
      pool.push(w);w.on('message',row=>rows.push(row));w.on('error',reject);
      w.on('exit',code=>code?reject(new Error('输入对照工作线程退出 '+code)):resolve());
    })));
  } finally {await Promise.all(pool.map(w=>w.terminate()));}
  rows.sort((a,b)=>a.i-b.i);
  assert.equal(rows.length,count);assert.equal(new Set(rows.map(r=>r.i)).size,count);
  const pairedLines=(fn)=>Object.fromEntries(metrics.map(k=>[k,pairedEstimate(rows.map(r=>fn(r,k).map(n=>[n,1])))]));
  const cells=Object.fromEntries(groups.map(g=>[g,pairedLines((r,k)=>r.arms[g].map(arm=>arm[k]))]));
  const rosterEffect=pairedLines((r,k)=>[groups[0],groups[2]].map(g=>r.arms[g][1][k]-r.arms[g][0][k]));
  const settingsEffect=pairedLines((r,k)=>[groups[2],groups[3]].map(g=>r.arms[g][1][k]-r.arms[g][0][k]));
  const out={format:'yffm-v5-input-crossover-1',fixtures:count,matches:count*8,seedPrefix,sourceFingerprint:rows[0].sourceFingerprint,
    engines:rows[0].arms[groups[0]].map(a=>a.sourceDigest),
    design:'Each cell compares V5 to Patch 35 on identical inputs. Team input includes players, tactics, roles, bench and roster-bound trait effects. Match settings include competition, substitution policy and incidents. Intervals are unadjusted paired fixture bootstrap estimates.',
    cells,changeInEngineDifference:{swapTeamInputsUnderDemoSettings:rosterEffect,enableLeagueSettingsWithClubTeams:settingsEffect},
    rowsDigest:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
  await mkdir(path.dirname(values.out),{recursive:true});
  await writeFile(values.out,JSON.stringify(out,null,2)+'\n');
}
