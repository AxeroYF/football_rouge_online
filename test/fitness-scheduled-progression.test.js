import {startLegacyKnockoutCup} from './helpers/legacy-knockout-cup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {YellowDogsLeagueService,S4_BOND_CATALOG} from '../versus/league-service.js';
import {REAL_PLAYERS} from '../versus/player-pool.js';
import {YDL_TRAIT_CARDS} from '../versus/trait-pool.js';
import {openFormalSchedule} from '../versus/v4-host/formal-schedule.js';

for (const kind of ['league','cup']) test(kind+' settles short lineups alongside normal fixtures and advances after restart',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yffm-fit-round-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let time=Date.parse('2026-11-21T12:00:00+08:00');
  const now=()=>time,createService=options=>new YellowDogsLeagueService(options);
  const options={statePath:path.join(dir,'league.json'),backupDir:null,now};
  let service=createService(options);
  const owner={id:'manager',nickname:'Manager'};
  service.beginDraft(owner,'Fitness');service.autoDraft(owner);service.finishDraft(owner);
  const managed=service.accountTeam(owner.id);
  if(kind==='cup')startLegacyKnockoutCup(service);
  const fixtures=kind==='league'?service.state.rounds[0].fixtures:service.state.cup.knockout.roundOf16.map(tie=>tie.legs[0]);
  const [both,one,short,normal]=fixtures.filter(f=>![f.homeId,f.awayId].includes(managed.id));
  function limit(teamId,count){
    const team=service.state.teams.find(t=>t.id===teamId);
    const allowed=new Set(team.preferredStarterIds.slice(0,count));
    assert.equal(allowed.size,count);
    for(const id of team.rosterIds)Object.assign(team.playerState[id],{fitness:allowed.has(id)?100:40,suspension:0,cupSuspension:0,injuryRounds:0});
  }
  limit(both.homeId,0);limit(both.awayId,5);
  limit(one.awayId,6);
  limit(short.homeId,7);limit(short.awayId,10);
  for(const id of managed.preferredStarterIds)managed.playerState[id].fitness=60;
  service.save();
  const open=()=>openFormalSchedule({service,createService,getCatalog:()=>({catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS,bondCatalog:S4_BOND_CATALOG}),now,duration:60,rooms:{account:id=>({id})}});
  let host=await open();
  await host.start(kind);
  time+=60_000;
  service=createService(options);host=await open();
  await host.resume();
  const records=service.state.matches.filter(m=>m.competition===kind);
  assert.equal(records.length,8);
  const record=f=>records.find(m=>m.homeId===f.homeId && m.awayId===f.awayId);
  const walkover=record(one).report;
  assert.deepEqual(walkover.score,[3,0]);
  assert.deepEqual(walkover.teams.map(t=>t.players.length),[0,0]);
  assert.equal(walkover.stoppedAtMinute,0);
  assert.equal(record(both).report.doubleForfeit,true);
  assert.deepEqual(record(both).score,[0,0]);
  assert.deepEqual(record(short).report.teams.map(t=>t.players.filter(p=>p.startedMatch).length),[7,10]);
  assert.deepEqual(record(normal).report.teams.map(t=>t.players.filter(p=>p.startedMatch).length),[11,11]);
  const rotated=records.find(m=>[m.homeId,m.awayId].includes(managed.id));
  const swaps=rotated.autoRotations[rotated.homeId===managed.id?0:1];
  assert.ok(swaps.some(r=>r.reason.includes('红线')));
  const mail=service.state.inbox[managed.id].find(m=>m.matchId===rotated.id && m.payload?.settlementVersion);
  assert.deepEqual(mail.payload.autoRotations,swaps);
  if(kind==='league'){
    for(const id of [both.homeId,both.awayId]){
      const team=service.state.teams.find(t=>t.id===id);
      assert.equal(team.table.points,0);assert.equal(team.table.lost,1);assert.equal(team.table.drawn,0);
    }
    assert.equal(service.state.season.currentRound,1);
  }else{
    limit(both.homeId,6);limit(both.awayId,4);
  }
  const nextFixtures=kind==='league'?service.state.rounds[1].fixtures:service.state.cup.knockout.roundOf16.map(tie=>tie.legs[1]);
  const other=nextFixtures.find(f=>[f.homeId,f.awayId].every(id=>![both.homeId,both.awayId,managed.id].includes(id)));
  limit(other.homeId,8);limit(other.awayId,9);service.save();
  await host.start(kind);time+=60_000;await host.resume();
  const completed=service.state.matches.filter(m=>m.competition===kind);
  assert.equal(completed.length,16);
  const rematch=completed.slice(8).find(m=>m.homeId===other.homeId && m.awayId===other.awayId);
  assert.deepEqual(rematch.report.teams.map(t=>t.players.filter(p=>p.startedMatch).length),[8,9]);
  if(kind==='league')assert.equal(service.state.season.currentRound,2);
  else {
    const tie=service.state.cup.knockout.roundOf16.find(t=>t.legs[0].id===both.id);
    assert.equal(tie.winnerId,both.homeId);
    assert.equal(service.state.cup.stage,'quarterfinals');
    assert.equal(service.state.matches.find(m=>m.id===tie.legs[1].matchId).report.decision,'availability');
  }
  assert.equal(host.resume(),false);
});
