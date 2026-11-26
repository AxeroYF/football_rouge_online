import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createEngineBundle} from '../../versus/v4-rollout/bundle.js';
import {dependencyHashes} from '../v4-source-hashes.mjs';
import {child, digest, hash, read, requireArg, write} from './io.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const entry = 'versus/v4/engine.js';
export async function packEngine(source, dest) {
  const files = dependencyHashes([entry], source);
  const world = fs.readFileSync(path.join(source,'versus/v4/world.js'),'utf8');
  const version = world.match(/export const VERSION\s*=\s*['"]([^'"]+)['"]/);
  if (!version) throw Error('找不到 V4 VERSION');
  return createEngineBundle(dest, {sourceRoot:source, engineVersion:version[1], files});
}
function reference(game, report, season) {
  assert.deepEqual(game.score, report.score);
  const events = report.importantEvents;
  return {id:game.id, season, round:game.round, competition:game.competition, division:game.division ?? null,
    fixture:report.fixtureId, fingerprint:report.inputFingerprint, engine:report.v4ReviewArchive.sourceDigest,
    version:report.engineVersion, expected:{score:report.score, penalties:report.penalties ?? null,
      shots:report.teams.map(t=>t.stats.shots), shotIds:digest(events.filter(e=>e.type==='shot').map(e=>e.id)),
      penaltyKicks:events.filter(e=>e.type==='penalty').length}};
}
function references(shards, manifest) {
  const rows = new Map();
  const get = name => read(child(shards,name));
  function add(game, report, season) {
    if (!['cup','league'].includes(game.competition)) return;
    assert.ok(!rows.has(game.id),'重复比赛 '+game.id);
    rows.set(game.id,reference(game,report,season));
  }
  for (const ref of manifest.shards.archives?.entries ?? []) {
    const archive = get(ref.path);
    for (const game of archive.matches) add(game, game.report, archive.season.id);
    assert.equal(archive.matches.length,ref.matchCount);
  }
  const season = get(manifest.shards.core).season.id;
  for (const item of get(manifest.shards.matches).entries) add(item.match,get(item.reportPath),season);
  return rows;
}
function scrub(input) {
  // Keep game identifiers, seeds and numeric effects. Team display names are user-supplied.
  for (const team of input.teams) {
    team.name = team.id;
    for(const player of [...team.players,...team.bench]){
      if(player.matchCardId) player.matchCardId=digest(['card',player.matchCardId]);
      if(player.sourceCard?.id) player.sourceCard.id=digest(['card',player.sourceCard.id]);
    }
  }
  JSON.stringify(input,(key,value)=>{
    if (/^(password|email|token|secret|ownerId|ownerName|username|accountId|sessionId|authorization|managerId)$/i.test(key))
      throw Error('赛前输入出现账户字段 '+key);
    return value;
  });
  return input;
}
export async function exportPack(args) {
  const world = requireArg(args,'world'), dest = requireArg(args,'out');
  if (fs.existsSync(dest)) throw Error('导出目录已存在，请选择新目录');
  const stage = dest + '.partial-' + randomUUID();
  const shards = path.join(world,'yellowdogs-league.json.shards');
  const queue = path.join(world,'yellowdogs-league.json.v4-schedule');
  const manifest = read(path.join(shards,'manifest.json'));
  const refs = references(shards,manifest), fixtures=[], engines=new Map();
  assert.ok(refs.size,'存档没有正式比赛');
  const baseline = read(path.join(repo,'versus/v4-rollout/scheduled-kernel.json')).sourceDigest;
  async function copyKernel(id) {
    if (engines.has(id)) return;
    assert.match(id,/^[0-9a-f]{64}$/);
    const source = path.join(queue,id), pin = read(path.join(source,'manifest.json'));
    const built = await createEngineBundle(path.join(stage,'engines',id),{...pin,sourceRoot:source});
    assert.equal(built.sourceDigest,id); engines.set(id,built.engineVersion);
  }
  fs.mkdirSync(path.join(stage,'engines'),{recursive:true});
  await copyKernel(baseline);
  for (const dir of fs.readdirSync(queue).filter(n=>n.includes('-queue-')).sort()) {
    for (const job of read(path.join(queue,dir,'dispatch.json')).jobs) {
      const row = refs.get(job.receipt?.matchId);
      if (!row || job.status!=='settled') continue;
      assert.ok(!row.file,'一场比赛有两个结算任务');
      const {input, engineVersion, fingerprint} = job.envelope;
      assert.equal(row.fingerprint,fingerprint);
      assert.equal(row.fixture,input.fixtureId); assert.equal(row.version,engineVersion);
      assert.equal(job.receipt.seasonId,row.season); assert.equal(job.receipt.sourceDigest,row.engine);
      assert.equal(digest({engineVersion,input}),fingerprint);
      await copyKernel(row.engine);
      const clean = scrub(input);
      row.inputDigest=digest(clean);
      row.file='fixtures/'+row.inputDigest+'.json.gz';
      write(path.join(stage,row.file),clean); fixtures.push(row);
    }
  }
  assert.equal(fixtures.length,refs.size,'有正式比赛缺少已结算的赛前输入');
  fixtures.sort((a,b)=>a.season.localeCompare(b.season)||a.round-b.round||a.id.localeCompare(b.id));
  const portable = ['scripts/v4-study.mjs','scripts/v4-study/gpu_screen.py','V4-Colab.ipynb','versus/v2/match-parameters-v2.json','docs/V4-FULL-STUDY.md', ...Object.keys(dependencyHashes([
    'scripts/v4-study/run.mjs','scripts/v4-study/worker.mjs','scripts/v4-study/season.mjs','scripts/v4-study/matrix.mjs','scripts/v4-study/matrix-worker.mjs'],repo))];
  for (const name of new Set(portable)) {
    const destFile=child(stage,name);
    fs.mkdirSync(path.dirname(destFile),{recursive:true});fs.copyFileSync(child(repo,name),destFile);
  }
  write(path.join(stage,'package.json'),{private:true,type:'module'});
  const content=read(path.join(world,'ydl-content-overrides.json'));
  const studio=read(path.join(world,'ydl-player-card-studio.json'));
  const fields=(obj,keys)=>Object.fromEntries(Object.entries(obj??{}).filter(([k])=>keys.includes(k)));
  const entries=(obj,keys)=>Object.fromEntries(Object.entries(obj??{}).map(([k,v])=>[k,fields(v,keys)]));
  const playerKeys=['id','name','overall','grade','role','secondaryRole','nationality','club','heightCm','attributes','balanceRevision'];
  const traitKeys=['id','name','summary','category','eligibleRoleGroups','rules','status','custom'];
  write(path.join(stage,'data/ydl-content-overrides.json'),{schemaVersion:content.schemaVersion,players:entries(content.players,playerKeys),
    traits:entries(content.traits,traitKeys),traitDrafts:entries(content.traitDrafts,traitKeys)});
  write(path.join(stage,'data/ydl-player-card-studio.json'),{schemaVersion:studio.schemaVersion,published:entries(studio.published,playerKeys)});
  const index={format:'yffm-v4-study-1',revision:manifest.revision,baseline,
    engines:Object.fromEntries(engines),fixtures};
  write(path.join(stage,'study.json'),index);
  fs.renameSync(stage,dest);
  console.log(JSON.stringify({pack:dest,matches:fixtures.length,revision:manifest.revision,baseline,
    seasons:Object.fromEntries([...new Set(fixtures.map(r=>r.season))].map(s=>[s,fixtures.filter(r=>r.season===s).length])),
    manifestHash:hash(fs.readFileSync(path.join(dest,'study.json')))},null,2));
}
