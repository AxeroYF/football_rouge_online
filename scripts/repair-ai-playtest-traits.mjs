import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import {LeagueShardStore} from '../versus/league-shard-store.js';
import {replaceAiSponsorTraits} from '../versus/ai-development.js';

const mode=process.argv[2]??'--preview';
assert.ok(['--apply','--preview','--verify'].includes(mode));
const world=path.resolve('data/s4-test/yffm1-beta/worlds/playtest-01');
process.env.YDL_CONTENT_OVERRIDES_PATH=path.join(world,'ydl-content-overrides.json');
process.env.YDL_PLAYER_CARD_STUDIO_PATH=path.join(world,'ydl-player-card-studio.json');
await import('../versus/ydl-content-store.js');
const root=path.join(world,'yellowdogs-league.json.shards'),store=new LeagueShardStore(root);
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const manifest=read('manifest.json'),original=read(manifest.shards.core);
const expected=structuredClone(original),changes=expected.teams.flatMap(replaceAiSponsorTraits);
const summary={mode,revision:manifest.revision,clubs:expected.teams.filter(t=>t.aiClub&&!t.ownerId).length,changes};
if(mode==='--verify')assert.equal(changes.length,0);
if(mode==='--apply'&&changes.length){
  await new Promise((resolve,reject)=>{
    const socket=net.connect(4338,'127.0.0.1');
    socket.on('connect',()=>{socket.destroy();reject(Error('请先正常关闭测试服'));});
    socket.on('error',err=>err.code==='ECONNREFUSED'?resolve():reject(err));
  });
  assert.deepEqual(read('manifest.json'),manifest);
  const state=store.loadManifest(manifest);
  store.manifest=manifest;
  // Write only the reviewed trait slots; compare the complete core against that exact edit.
  const ai=state.teams.filter(t=>t.aiClub&&!t.ownerId);
  for(const change of changes){
    const card=ai.flatMap(t=>Object.values(t.aiDevelopment?.cards??{}).flat()).find(c=>c.id===change.cardId);
    assert.equal(card.traitIds[change.slot],change.old);
    card.traitIds[change.slot]=change.selected;
  }
  assert.deepEqual(state.teams,expected.teams);
  const backup=path.join(store.backupDir,'before-ai-traits-r'+manifest.revision+'.manifest.json');
  if(!fs.existsSync(backup))store.backupSnapshot(backup);
  assert.deepEqual(JSON.parse(fs.readFileSync(backup,'utf8')),manifest);
  const saved=store.save(state,{scopes:['core'],deferCleanup:true});
  assert.deepEqual(read(saved.shards.core),expected);
  assert.deepEqual({...saved.shards,core:null},{...manifest.shards,core:null});
  summary.afterRevision=saved.revision;summary.backup=path.basename(backup);
}
console.log(JSON.stringify(summary));
