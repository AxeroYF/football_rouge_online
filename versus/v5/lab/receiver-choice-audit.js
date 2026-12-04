import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {compileRealMatch} from '../../v4-adapter/compile-match.js';
import {fixture} from './benchmark.js';
import {openFriendlyKernel,sampleLeague} from './friendly.js';

const {values}=parseArgs({options:Object.fromEntries(['baseline','reference-digest','candidate','candidate-digest','fixtures','out'].map(k=>[k,{type:'string'}]))});
const count=Number(values.fixtures??16);
assert.ok(values.out && Number.isSafeInteger(count) && count>=1 && count<=112);
async function scorer(bundle,digest) {
  assert.match(digest,/^[a-f0-9]{64}$/);
  const kernel=await openFriendlyKernel('v5',{bundle,digest});
  assert.equal(kernel.sourceDigest,digest);
  const url=pathToFileURL(path.resolve(bundle,'versus/v5/ai/utility-scorer.js'));
  return {...kernel,actions:(await import(url.href)).actionCandidates};
}
const baseline=await scorer(values.baseline,values['reference-digest']);
const candidate=await scorer(values.candidate,values['candidate-digest']);
const {snapshot,schedule}=await sampleLeague(),clubs=schedule.flatMap(round=>round.fixtures);
const rows=[];
for (let i=0;i<count;i++) {
  const demo=fixture(i,5400,'reserve-receiver-choice-');
  const club=compileRealMatch(snapshot,{...clubs[i],seed:demo.seed,duration:5400,fixtureId:'choice-'+i,competition:'league'}).input;
  for (const [group,input] of [['demo',demo],['club',club]]) {
    const m=baseline.api.createMatch(input,{recording:false});
    const row={group,seed:demo.seed,sampled:0,withGroundPass:0,inflated:0,shotAvailable:0,
      recoveredShot:0,recoveredCarry:0,recoveredOtherPass:0,changedAction:0,maxUplift:0};
    while (m.state.phase!=='finished') {
      const s=m.state, p=s.players.find(q=>q.active && q.key===s.ball.holder);
      if (s.phase==='playing' && p) {
        row.sampled++;
        const before=baseline.actions(s,p),after=candidate.actions(s,p);
        const ground=before.filter(c=>Number.isFinite(c.receiverPreference));
        if (before.some(c=>c.type==='shot')) row.shotAvailable++;
        if (ground.length) {
          row.withGroundPass++;
          const original=Math.max(...ground.map(c=>c.utility-c.spatial.receiverAdjustment));
          const corrected=after.filter(c=>Number.isFinite(c.receiverPreference));
          assert.ok(Math.abs(corrected[0].utility-original)<1e-10);
          assert.equal(ground[0].to,corrected[0].to);
          const diff=ground[0].utility-original;
          if (diff>1e-10) {row.inflated++;row.maxUplift=Math.max(row.maxUplift,diff);}
          if (Number.isFinite(before[0].receiverPreference) && !Number.isFinite(after[0].receiverPreference)) {
            row.changedAction++;
            row[{shot:'recoveredShot',carry:'recoveredCarry',pass:'recoveredOtherPass'}[after[0].type]]++;
          }
        }
      }
      baseline.api.advanceMatch(m,5);
    }
    rows.push(row);
  }
}
const report={baseline:baseline.sourceDigest,candidate:candidate.sourceDigest,sourceFingerprint:snapshot.fingerprint,
  method:'Same held-ball states sampled every 5 physics ticks on baseline trajectories. Compare top-ranked candidates before decision noise; samples are not independent match events.',rows};
await mkdir(path.dirname(values.out),{recursive:true});
await writeFile(values.out,JSON.stringify(report,null,2)+'\n');
