import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import {LeagueShardStore} from '../versus/league-shard-store.js';
import {grantAiReward,developAiClub} from '../versus/ai-development.js';
import {isS4Legend,REAL_PLAYER_BY_ID} from '../versus/player-pool.js';
import {S4_ECONOMY} from '../versus/s4-balance.js';

const world=path.resolve('data/s4-test/yffm1-beta/worlds/playtest-01');
process.env.YDL_CONTENT_OVERRIDES_PATH=path.join(world,'ydl-content-overrides.json');
process.env.YDL_PLAYER_CARD_STUDIO_PATH=path.join(world,'ydl-player-card-studio.json');
await import('../versus/ydl-content-store.js');
const root=path.join(world,'yellowdogs-league.json.shards'),store=new LeagueShardStore(root);
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const manifest=read('manifest.json'),state=store.loadManifest(manifest);store.manifest=manifest;
const currentAi=state.teams.filter(t=>t.aiClub&&!t.ownerId);
const humanRows=teams=>JSON.stringify(teams.filter(t=>t.ownerId));
const humans=humanRows(state.teams);
const after=[],seasons=[];
const mode=process.argv[2]??'--preview';
assert.ok(['--preview','--apply','--verify'].includes(mode));
for(const file of ['2026-11-24.manifest.json','2026-11-25.manifest.json']){
  const history=read('yellowdogs-league-backups/'+file),core=read(history.shards.core);
  const rows=read(history.shards.matches).entries.map(e=>e.match),season=core.season.id;
  assert.equal(core.season.currentRound,14);assert.equal(core.season.status,'completed');assert.equal(core.cup.status,'completed');
  const summary={season,leagueCards:0,cupCards:0,newLeagueLegendHits:0,clubsDeveloped:0};
  for(const t of currentAi){
    const old=core.teams.find(entry=>entry.id===t.id);
    if(!old?.aiClub||old.ownerId||old.aiClub.clubId!==t.aiClub.clubId)continue;
    const settled=t.aiDevelopment?.offseasons?.[season];
    if(mode==='--verify')assert.ok(settled,'未执行休赛期 '+t.name+' '+season);
    const grant=(key,type,count)=>{
      const existing=t.aiDevelopment?.grants[season+':'+key];
      if(settled)assert.ok(existing,'休赛期已结算但缺少奖励 '+key);
      const receipt=existing??grantAiReward(t,season,key,type,count);
      assert.equal(receipt.pack,type);assert.equal(receipt.cardIds.length,count);
      if(type==='private-mixed'){
        summary.leagueCards+=count;
        if(!existing)for(const cards of Object.values(t.aiDevelopment.cards)){
          if(isS4Legend(REAL_PLAYER_BY_ID[cards[0].playerId]))summary.newLeagueLegendHits+=cards.filter(c=>receipt.cardIds.includes(c.id)).length;
        }
      }else summary.cupCards+=count;
    };
    const league=rows.filter(m=>m.competition==='league'&&(m.homeId===t.id||m.awayId===t.id));
    assert.equal(league.length,14);
    for(const m of league){assert.equal(m.homeId===t.id?m.homeName:m.awayName,old.name);grant('league:'+m.id,'private-mixed',8);}
    assert.equal(core.cup.format,'knockout-16-v1');
    for(const [stage,ties] of Object.entries(core.cup.knockout)){
      const event=core.cup.events.find(e=>e.stage===stage&&e.status==='complete'&&(stage==='final'||e.leg===2));
      assert.ok(event);
      for(const tie of ties.filter(x=>x.teams.includes(t.id))){
        if(stage==='final'){const win=tie.winnerId===t.id;grant(event.id+':'+(win?'champion':'runnerUp'),win?'admin-legend-choice-plus2':'admin-legend-choice-plus1',1);}
        else if(tie.winnerId===t.id){const reward=S4_ECONOMY.cupAdvanceRewards[stage];grant(event.id+':advance',reward.packType,reward.quantity);}
      }
    }
    if(!settled&&developAiClub(t,season))summary.clubsDeveloped++;
  }
  seasons.push(summary);
}
for(const t of currentAi){
  const active=t.rosterIds.map(id=>t.aiDevelopment.cards[id].find(c=>c.id===t.aiDevelopment.equipped[id]));
  assert.equal(active.length,23);assert.ok(active.every(Boolean));
  after.push({club:t.name,levelSum:active.reduce((a,c)=>a+c.upgradeLevel,0),level4:active.filter(c=>c.upgradeLevel>=4).length,traits:active.filter(c=>c.traitIds.length).length,inventory:Object.values(t.aiDevelopment.cards).flat().length});
}
assert.equal(humanRows(state.teams),humans);
const summary={mode,beforeRevision:manifest.revision,seasons,after};
if(mode==='--apply'&&seasons.some(s=>s.clubsDeveloped)){
  // Invocation runs on the host, after the normal game process has flushed and exited.
  await new Promise((ok,fail)=>{const probe=net.connect(4338,'127.0.0.1');
    probe.on('connect',()=>{probe.destroy();fail(Error('测试服仍在运行'));});
    probe.on('error',e=>e.code==='ECONNREFUSED'?ok():fail(e));});
  assert.deepEqual(read('manifest.json'),manifest);
  assert.equal(state.season.id,seasons.at(-1).season);assert.equal(state.season.status,'completed');assert.equal(state.cup.status,'completed');
  const backup=path.join(store.backupDir,'before-ai-growth-r'+manifest.revision+'.manifest.json');
  if(!fs.existsSync(backup))store.backupSnapshot(backup);
  const saved=store.save(state,{scopes:['core'],deferCleanup:true});
  const other=({core,...shards})=>shards;
  assert.deepEqual(other(saved.shards),other(manifest.shards));
  const persisted=read(saved.shards.core);
  assert.equal(humanRows(persisted.teams),humans);
  for(const t of currentAi)assert.deepEqual(persisted.teams.find(v=>v.id===t.id).aiDevelopment,t.aiDevelopment);
  summary.afterRevision=saved.revision;summary.backup=path.basename(backup);
}
console.log(JSON.stringify(summary));
