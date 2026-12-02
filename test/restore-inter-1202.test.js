import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {restoreInter1202} from '../versus/restore-inter-1202.js';
import inter from '../versus/repairs/inter-before-1202-takeover.json' with {type:'json'};
import {aiEquippedCard} from '../versus/public/s4-card-priority.js';

test('the Inter correction waits for a locked round and restores only the original registration once',t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'inter-slot-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const statePath=path.join(dir,'league.json'),owner='P-DE0B76182C';
  const boot=()=>new YellowDogsLeagueService({statePath,preserveBootSchedule:true});
  const game=boot(),s=game.state,team=s.teams.find(t=>t.id==='ydl-team-5');
  Object.assign(team,{ownerId:owner,name:'冠军教父',joinedAt:1796179796132,division:'B',rosterIds:[]});
  delete team.aiClub;delete team.aiDevelopment;
  assert.equal(restoreInter1202(game),false);
  team.joinedAt++;team.table.points=11;team.form=['W','D'];s.season.currentRound=3;
  s.wallets[owner]={balance:123};s.wallets.spectator={balance:79};
  s.v4LocalCupEvents={active:'locked',events:{},revision:0};
  game.save();assert.equal(boot().accountTeam(owner).name,'冠军教父');
  s.v4LocalCupEvents.active=null;game.save();
  const repaired=boot(),after=repaired.state.teams.find(t=>t.id===team.id);
  assert.equal(after.ownerId,null);assert.equal(after.name,'国际米兰');
  assert.equal(after.rosterIds.length,23);assert.equal(Object.values(after.aiDevelopment.cards).flat().length,78);
  assert.deepEqual(after.form,['W','D']);assert.equal(after.table.points,11);assert.equal(after.division,'B');
  assert.equal(repaired.state.wallets[owner].balance,0);assert.equal(repaired.state.wallets.spectator.balance,79);
  const backup=JSON.parse(readFileSync(path.join(repaired.backupDir,'before-inter-1202-takeover.json')));
  assert.equal(backup.teams.find(t=>t.id===after.id).ownerId,owner);
  const reopened=boot();assert.equal(restoreInter1202(reopened),false);
  assert.equal(reopened.state.ledger.filter(e=>e.type==='team-withdrawal').length,1);
});

test('restoring Inter private rights and cards preserves independent human rights to the same players',t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'inter-rights-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const boot=()=>new YellowDogsLeagueService({statePath:path.join(dir,'league.json'),preserveBootSchedule:true});
  const game=boot(),team=game.state.teams.find(t=>t.id===inter.id);
  const other=game.state.teams.find(t=>t.id!==inter.id);
  const [shared,released]=inter.aiDevelopment.privateIds.filter(id=>inter.rosterIds.includes(id)&&aiEquippedCard(inter,id));
  for(const [club,ownerId] of [[team,'P-DE0B76182C'],[other,'existing-player']]){
    Object.assign(club,{ownerId,rosterIds:[],preferredStarterIds:[]});
    delete club.aiClub;
    delete club.aiDevelopment;
  }
  Object.assign(team,{name:'冠军教父',joinedAt:1796179796133});
  const heldCard=structuredClone(game.grantS4Card(other,shared,{upgradeLevel:4}));
  const altCard=game.grantS4Card(team,released);
  const expectedRights={...game.state.s4Assets.ownerships};
  assert.equal(expectedRights[shared],other.ownerId);
  assert.equal(expectedRights[released],team.ownerId);
  delete expectedRights[released];
  game.save();

  const reopened=boot(),assets=reopened.state.s4Assets,restored=reopened.state.teams.find(t=>t.id===inter.id);
  assert.deepEqual(restored.aiDevelopment,inter.aiDevelopment);
  assert.deepEqual(assets.ownerships,expectedRights);
  assert.deepEqual(assets.cards[heldCard.id],heldCard);
  assert.equal(assets.cards[altCard.id].status,'recycled');
  for(const id of [shared,released]){
    const privateCard=aiEquippedCard(restored,id);
    assert.ok(privateCard);
    assert.equal(assets.cards[privateCard.id],undefined);
  }
});
