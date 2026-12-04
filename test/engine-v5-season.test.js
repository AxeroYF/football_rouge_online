import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runReserveSeason} from '../versus/v5/lab/season.js';
import {sampleLeague} from '../versus/v5/lab/friendly.js';
import {fixture} from '../versus/v5/lab/benchmark.js';
import {compileRealMatch} from '../versus/v4-adapter/compile-match.js';
import {coachingCells,rosterFactorInputs} from '../versus/v5/lab/roster-factors.js';

test('coaching crossover holds club skills and slots fixed across its eight cells',async ()=>{
  const {snapshot,fixtures}=await sampleLeague(),demo=fixture(0,5400,'coaching-test-');
  const club=compileRealMatch(snapshot,{...fixtures[0],fixtureId:'coaching-test',seed:demo.seed,duration:5400,competition:'league'}).input;
  const roster=rosterFactorInputs(demo,club),cells=rosterFactorInputs(demo,club,true);
  assert.deepEqual(cells[0],roster[2]);
  assert.deepEqual(cells.at(-1),roster[4]);
  assert.equal(new Set(cells.map(input=>JSON.stringify(input))).size,8);
  for (const [index,input] of cells.entries()) {
    const factors=coachingCells[index];
    assert.equal(input.passiveSubstitutions,false);
    for (const [side,team] of input.teams.entries()) {
      assert.equal(team.preset,factors.team?club.teams[side].preset:demo.teams[side].preset);
      assert.equal(Object.hasOwn(team,'instructions'),factors.team);
      for (const [slot,p] of team.players.entries()) {
        const source=club.teams[side].players[slot];
        for (const key of ['id','role','anchor','attributes','heightCm','fitness']) assert.deepEqual(p[key],source[key]);
        assert.equal(Object.hasOwn(p,'anchorPlans'),factors.positions);
        assert.equal(Object.hasOwn(p,'rolePlans'),factors.positions);
        assert.equal(Object.hasOwn(p,'dutyPlans'),factors.duties);
      }
    }
  }
});

test('a reserve season resumes whole rounds once, with divisional standings and locked inputs',async t=>{
  const out=await mkdtemp(path.join(tmpdir(),'yffm-v5-season-'));
  t.after(()=>rm(out,{recursive:true,force:true}));
  const options={out,duration:60,seed:'season-test'};
  const staged=await runReserveSeason({...options,onlyRound:2});
  assert.equal(staged.round,2);assert.equal(staged.fixtures,8);
  await assert.rejects(readFile(path.join(out,'standings-after-2','result.json')),{code:'ENOENT'});
  await assert.rejects(runReserveSeason({...options,onlyRound:2,rounds:1}),/参数无效/);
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
