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
import {coachingCells,rosterFactorInputs,shotDecisions} from './roster-factors.js';

// Swap complete team inputs independently of the surrounding match settings
// (rules, incident rates and substitutions). Traits require the source roster
// and stay with that roster. Each engine receives the
// exact same input in each cell, including the seed and home/away assignment.
const experiments={
  rules:{
    format:'yffm-v5-input-crossover-1',
    labels:['demoWithDemoRules','demoWithLeagueRules','clubWithDemoRules','clubWithLeagueRules'],
    contrasts:{
      swapTeamInputsUnderDemoSettings:[['demoWithDemoRules','clubWithDemoRules']],
      enableLeagueSettingsWithClubTeams:[['clubWithDemoRules','clubWithLeagueRules']],
    },
    design:'Each cell compares V5 to Patch 35 on identical inputs. Team input includes players, tactics, roles, bench and roster-bound trait effects. Match settings include competition, substitution policy and incidents. Intervals are unadjusted paired fixture bootstrap estimates.',
  },
  roster:{
    format:'yffm-v5-roster-factors-1',
    labels:['demo','clubShape','clubShapeSkills','clubShapeCoaching','clubShapeSkillsCoaching','clubFull'],
    contrasts:{
      shape:[['demo','clubShape']],skills:[['clubShape','clubShapeSkills']],coaching:[['clubShape','clubShapeCoaching']],
      coachingWithClubSkills:[['clubShapeSkills','clubShapeSkillsCoaching']],
      skillsWithClubCoaching:[['clubShapeCoaching','clubShapeSkillsCoaching']],
      remainingClubInputs:[['clubShapeSkillsCoaching','clubFull']],
    },
    design:'Demo match rules, substitutions disabled. Compare demo, then four cells fixing club starting slots and crossing attributes/height/fitness with team tactics and player plans, then full club input including traits. Each pair uses identical inputs. Means and unadjusted paired fixture bootstrap intervals.',
  },
  coaching:{
    format:'yffm-v5-coaching-factors-1',
    labels:coachingCells.map(cell=>cell.label),
    contrasts:{
      team:[['none','team'],['positions','teamPositions'],['duties','teamDuties'],['positionsDuties','all']],
      positions:[['none','positions'],['team','teamPositions'],['duties','positionsDuties'],['teamDuties','all']],
      duties:[['none','duties'],['team','teamDuties'],['positions','positionsDuties'],['teamPositions','all']],
    },
    design:'2x2x2 with club starting slots and skills, demo match rules, no substitutions or traits. Toggle team preset/instructions/score triggers and plans, individual role and anchor plans, and duty plans. Intervals resample matched fixtures.',
  },
};
const metrics=['shots','goals','passes','inPlayMinutes'];
const sum=items=>items.reduce((a,b)=>a+b,0);
if(!isMainThread) {
  const {start,stride,count,seedPrefix,bundle,digest,mode}=workerData;
  const {labels}=experiments[mode];
  const kernels=[await openFriendlyKernel('v4'),await openFriendlyKernel('v5',{bundle,digest})];
  const {snapshot,schedule}=await sampleLeague(),fixtures=schedule.flatMap(r=>r.fixtures);
  for(let i=start;i<count;i+=stride) {
    const demo=fixture(i,5400,seedPrefix),seed=demo.seed;
    const club=compileRealMatch(snapshot,{...fixtures[i%fixtures.length],fixtureId:'reserve-cross-'+i,seed,duration:5400,competition:'league'}).input;
    const arms={};
    const inputs=mode!=='rules'?rosterFactorInputs(demo,club,mode==='coaching'):
      [demo,{...club,playerEffects:false,teams:demo.teams},{...demo,playerEffects:club.playerEffects,teams:club.teams},club];
    for(const [k,input] of inputs.entries()) {
      const inputHash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
      arms[labels[k]]=kernels.map(kernel=>{
        const m=kernel.api.simulateMatch(input,{recording:false}),ledger=createMatchMetrics(null,'4.0.0-prototype.35');
        ledger.consume(m.events);
        const stats=ledger.view(m.state.time).stats;
        assert.equal(m.state.phase,'finished');
        const shots=sum(stats.map(s=>s.shots));
        const audit=mode!=='rules'?shotDecisions(m.events):{};
        if (mode!=='rules') {
          assert.equal(shots,audit.settledShots+audit.headers+audit.firstTimeShots+audit.restartShots+audit.otherShots);
          assert.equal(audit.shotConsidered,audit.settledShots+audit.declinedPass+audit.declinedCarry);
        }
        return {inputHash,sourceDigest:kernel.sourceDigest,shots,...audit,goals:sum(m.state.score),
          passes:sum(stats.map(s=>s.passes)),inPlayMinutes:sum(m.state.clock.played)/60};
      });
    }
    parentPort.postMessage({i,seed,arms,sourceFingerprint:snapshot.fingerprint});
  }
} else {
  const {values}=parseArgs({options:{...Object.fromEntries(['fixtures','workers','seed-prefix','bundle','digest','out'].map(k=>[k,{type:'string'}])),
    'roster-factors':{type:'boolean',default:false},'coaching-factors':{type:'boolean',default:false}}});
  assert.ok(!(values['coaching-factors'] && values['roster-factors']),'Choose one experimental design');
  const mode=values['coaching-factors']?'coaching':values['roster-factors']?'roster':'rules';
  const {format,design,labels,contrasts}=experiments[mode];
  const count=Number(values.fixtures??64),workers=Number(values.workers??4),seedPrefix=values['seed-prefix']??'reserve-input-crossover-';
  if(!values.bundle || !/^[a-f0-9]{64}$/.test(values.digest) || !values.out || !Number.isSafeInteger(count) || count<2 || count>112 ||
     !Number.isSafeInteger(workers) || workers<1 || workers>16) throw new Error('输入对照实验参数无效');
  const rows=[],pool=[];
  try {
    await Promise.all(Array.from({length:Math.min(count,workers)},(_,start)=>new Promise((resolve,reject)=>{
      const w=new Worker(new URL(import.meta.url),{workerData:{start,stride:workers,count,seedPrefix,bundle:values.bundle,digest:values.digest,mode}});
      pool.push(w);w.on('message',row=>rows.push(row));w.on('error',reject);
      w.on('exit',code=>code?reject(new Error('输入对照工作线程退出 '+code)):resolve());
    })));
  } finally {await Promise.all(pool.map(w=>w.terminate()));}
  rows.sort((a,b)=>a.i-b.i);
  assert.equal(rows.length,count);assert.equal(new Set(rows.map(r=>r.i)).size,count);
  const fields=mode!=='rules'?[...metrics,...Object.keys(shotDecisions([]))]:metrics;
  const pairedLines=(fn)=>Object.fromEntries(fields.map(k=>[k,pairedEstimate(rows.map(r=>fn(r,k).map(n=>[n,1])))]));
  const cells=Object.fromEntries(labels.map(g=>[g,pairedLines((r,k)=>r.arms[g].map(arm=>arm[k]))]));
  // Average the V5-minus-V4 difference across matched cells on each fixture
  // before resampling. The coaching contrasts weight all four backgrounds equally.
  const changeInEngineDifference={};
  for (const [name,pairs] of Object.entries(contrasts)) {
    changeInEngineDifference[name]=pairedLines((row,metric)=>[0,1].map(index=>{
      const differences=pairs.map(pair=>{
        const [reference,candidate]=row.arms[pair[index]];
        return candidate[metric]-reference[metric];
      });
      return sum(differences)/pairs.length;
    }));
  }
  const out={format,fixtures:count,matches:count*labels.length*2,seedPrefix,sourceFingerprint:rows[0].sourceFingerprint,
    engines:rows[0].arms[labels[0]].map(a=>a.sourceDigest),design,cells,changeInEngineDifference,
    rowsDigest:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
  await mkdir(path.dirname(values.out),{recursive:true});
  await writeFile(values.out,JSON.stringify(out,null,2)+'\n');
}
