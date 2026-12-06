import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {deflateRawSync} from 'node:zlib';
import JSZip from 'jszip';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {REAL_PLAYERS,REAL_PLAYER_BY_ID} from '../versus/player-pool.js';
import {teamPackage} from '../versus/agent-packages.js';
import {agentMatchHistory} from '../versus/agent-match-history.js';
import {LineupBackups} from '../versus/lineup-backups.js';
import {inferElevenBoardRoles} from '../versus/public/formation-rules.js';

function setup(){
  const s=new YellowDogsLeagueService({statePath:null,rng:()=>.37}),u={id:'owner',nickname:'教练'};
  s.beginDraft(u,'验证队');s.autoDraft(u);s.finishDraft(u);
  const t=s.accountTeam(u.id);
  for(const [index,competition] of [[2,'cup'],[3,'friendly']]){
    s.updateLineupScheme(u,{action:'create'},{compact:true});
    s.updateLineupScheme(u,{action:'assign',lineupSchemeId:'lineup-'+index,competition},{compact:true});
  }
  return {s,u,t};
}

test('full board survives a new season and replaces a departed striker in all three phases and duties',async()=>{
  const {s,u,t}=setup(),scheme=t.lineupSchemes[1];
  const roles=inferElevenBoardRoles(scheme.preferredStarterIds.map(id=>({id,position:scheme.positionPresets.position1[id]})),scheme.formationLinePresets.position1);
  const striker=Object.keys(roles).find(id=>roles[id]==='ST');assert.ok(striker);
  scheme.captainId=striker;scheme.tacticalPlans.leading.playerDuties={[striker]:'deepLyingForward'};
  scheme.positionPresetOverrides.position2=true;scheme.positionPresets.position2[striker]={x:49,y:18};
  const saved=await s.backupLineupBoard(u),original=structuredClone(scheme);
  const replacement=REAL_PLAYERS.find(p=>p.role==='ST'&&!t.rosterIds.includes(p.id));
  s.grantS4Card(t,replacement.id,{grantOwnership:false});
  for(const id of t.rosterIds.filter(id=>id!==replacement.id&&!scheme.preferredStarterIds.includes(id)&&REAL_PLAYER_BY_ID[id].role==='ST')){
    t.playerState[id]={...t.playerState[id],injuryRounds:2};
  }
  for(const card of s.playerCards(u.id,striker))s.releaseCard(u,card.id,true,{compact:true});
  s.state.season.id='next-day';s.state.season.status='registration';
  t.lineupSchemeAssignments.cup='lineup-1';
  const preview=await s.lineupImport(u,saved.code),cup=preview.changes.find(c=>c.after.id===scheme.id);
  assert.deepEqual(preview.assignments,{league:'lineup-1',cup:'lineup-2',friendly:'lineup-3'});
  assert.deepEqual(cup.substitutions,[{role:'ST',from:striker,to:replacement.id}]);
  assert.equal(cup.after.captainId,replacement.id);
  for(const phase of ['position1','position2','position3'])assert.deepEqual(cup.after.positionPresets[phase][replacement.id],original.positionPresets[phase][striker]);
  assert.equal(cup.after.tacticalPlans.leading.playerDuties[replacement.id],'deepLyingForward');
  assert.equal(t.lineupSchemeAssignments.cup,'lineup-1');
  await s.lineupImport(u,saved.code,preview.signature);
  assert.equal(t.lineupSchemeAssignments.cup,'lineup-2');
  assert.deepEqual(t.lineupSchemes.find(x=>x.id===scheme.id),cup.after);
  await assert.rejects(s.lineupImport(u,saved.code,preview.signature),/重新预览/);
});

test('YFT2 archive accepts portable slots and changes all bindings atomically; missing goalkeeper does not mutate team',async()=>{
  const {s,u,t}=setup(),zip=await JSZip.loadAsync(await teamPackage(s.agentTeamSnapshot(u),'all',agentMatchHistory(s,u)));
  assert.equal(JSON.parse(await zip.file('recent-matches.json').async('string')).teamId,t.id);
  const plan=JSON.parse(await zip.file('plan.json').async('string'));
  assert.equal(plan.format,'YFT2');assert.equal(plan.schemes.length,3);
  plan.assignments={league:'lineup-2',cup:'lineup-3',friendly:'lineup-1'};
  plan.schemes.forEach((scheme,i)=>{scheme.fitnessThreshold=65+i;scheme.name='保存 '+i;});
  const portable=plan.schemes[0];
  const slots=new Map(portable.preferredStarterIds.map((id,i)=>[id,'slot-'+(i+1)]));
  const bySlot=values=>Object.fromEntries(Object.entries(values).map(([id,value])=>[slots.get(id),value]));
  portable.preferredStarterIds=[...slots.values()];
  portable.captainId='slot-1';
  for(const phase of Object.keys(portable.positionPresets))portable.positionPresets[phase]=bySlot(portable.positionPresets[phase]);
  for(const phase of Object.values(portable.tacticalPlans))if(phase.playerDuties)phase.playerDuties=bySlot(phase.playerDuties);
  const code='YFT2.'+deflateRawSync(Buffer.from(JSON.stringify(plan))).toString('base64url');
  const preview=await s.lineupImport(u,code);
  const replacements=preview.changes[0].substitutions;
  assert.equal(replacements.length,11);
  assert.equal(new Set(replacements.map(row=>row.to)).size,11);
  assert.equal(REAL_PLAYER_BY_ID[replacements.find(row=>row.role==='GK').to].role,'GK');
  assert.equal(preview.changes[0].after.captainId,replacements.find(row=>row.from==='slot-1').to);
  for(const row of replacements)assert.deepEqual(preview.changes[0].after.positionPresets.position1[row.to],portable.positionPresets.position1[row.from]);
  await s.lineupImport(u,code,preview.signature);
  assert.deepEqual(t.lineupSchemes.map(s=>s.fitnessThreshold),[65,66,67]);
  assert.deepEqual(t.lineupSchemeAssignments,plan.assignments);
  t.rosterIds=t.rosterIds.filter(id=>![REAL_PLAYER_BY_ID[id].role,REAL_PLAYER_BY_ID[id].secondaryRole].includes('GK'));
  const before=s.teamSaveMutationView(t).team;
  await assert.rejects(s.lineupImport(u,code),/门将/);assert.deepEqual(s.teamSaveMutationView(t).team,before);
});

test('concurrent duplicate exports persist once, survive restart and do not invoke a league save',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'ydl-board-'));
  try{
    const {s,u}=setup(),world=path.join(dir,'world.json');s.lineupBackups=new LineupBackups(world);
    s.save=()=>assert.fail('export must not write the world');
    const [a,b]=await Promise.all([s.backupLineupBoard(u),s.backupLineupBoard(u)]);
    assert.equal(a.code,b.code);
    const store=new LineupBackups(world);
    assert.deepEqual((await store.list(u.id)).map(x=>x.code),[a.code]);
    assert.equal((await store.get(a.code)).board.schemes.length,3);
    assert.deepEqual(await store.list('other'),[]);
  }finally{await rm(dir,{recursive:true,force:true});}
});
