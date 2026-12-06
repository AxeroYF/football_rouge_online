import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {YellowDogsLeagueService} from '../versus/league-service.js';

for(const store of ['league.json','shards']) test('season recap persists per manager and renews next season in '+store,t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yffm-recap-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const options={statePath:path.join(dir,store),backupDir:null,now:()=>1800000000000};
  let service=new YellowDogsLeagueService(options);
  const owners=[{id:'first',nickname:'First'},{id:'second',nickname:'Second'}];
  for(const owner of owners){
    service.beginDraft(owner,owner.nickname+' FC');service.autoDraft(owner);service.finishDraft(owner);
  }
  function seed(id){
    service.state.archives.push({season:{id,name:id}});
    for(const owner of owners){
      const team=service.accountTeam(owner.id);
      (service.state.inbox[team.id]??=[]).push({id:'wage-plan:'+id+':'+team.id,summary:'wages'});
    }
  }
  const get=i=>service.homeHighlights(service.accountTeam(owners[i].id)).recap;
  const seen=id=>service.markSeasonRecapSeen(owners[0],id);
  seed('last');
  assert.equal(get(0).seasonId,'last');
  assert.equal(seen('stale'),false);
  const save=service.save;
  service.save=()=>{throw Error('save failed')};
  assert.throws(()=>seen('last'),/save failed/);
  assert.equal(get(0).seasonId,'last');
  service.save=save;
  assert.ok(seen('last'));
  service=new YellowDogsLeagueService(options);
  assert.equal(get(0),null);
  assert.equal(get(1).seasonId,'last');
  assert.ok(seen('last'));
  seed('next');
  assert.equal(seen('last'),false);
  assert.equal(get(0).seasonId,'next');
});
