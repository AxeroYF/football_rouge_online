import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runReserveSeason} from '../versus/v5/lab/season.js';

test('a reserve season resumes whole rounds once, with divisional standings and locked inputs',async t=>{
  const out=await mkdtemp(path.join(tmpdir(),'yffm-v5-season-'));
  t.after(()=>rm(out,{recursive:true,force:true}));
  const options={out,duration:60,seed:'season-test'};
  const one=await runReserveSeason({...options,rounds:1});
  assert.equal(one.fixtures,8);assert.equal(one.scheduledRounds,14);assert.equal(one.settlementAllowed,false);
  const firstRound=path.join(out,'round-01','result.json');
  const original=await readFile(firstRound,'utf8');
  const [a,b]=await Promise.all([runReserveSeason({...options,rounds:2}),runReserveSeason({...options,rounds:2})]);
  assert.deepEqual(a,b);assert.equal(a.fixtures,16);assert.equal(a.abandoned,0);
  assert.equal(a.standings.length,16);assert.ok(a.standings.every(r=>r.played===2));
  assert.equal(a.standings.reduce((s,r)=>s+r.goalsFor,0),a.goals);
  assert.equal(a.standings.reduce((s,r)=>s+r.goalsAgainst,0),a.goals);
  assert.equal(await readFile(firstRound,'utf8'),original);
  await assert.rejects(runReserveSeason({...options,rounds:2,seed:'other'}),/不一致/);
  const corrupted=JSON.parse(original);corrupted.matches[0].score[0]+=1;
  await writeFile(firstRound,JSON.stringify(corrupted));
  await assert.rejects(runReserveSeason({...options,rounds:1}),/校验失败/);
});
