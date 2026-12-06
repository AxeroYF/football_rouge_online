// Reproduce the main server's effective catalog. Its loader can persist migrations,
// so point it only at disposable copies of the two player-content files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const args = process.argv.slice(2);
assert(args.length === 2, 'Usage: node audit-art.mjs <content-directory> <public-manifest.json>');
const manifest = JSON.parse(fs.readFileSync(args[1]));
const assets = new Map(manifest.files.map(f=>[decodeURIComponent(f.url), f]));
const sources = {};
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'career-roles-'));
try {
  for (const [key, name] of Object.entries({
    YDL_CONTENT_OVERRIDES_PATH: 'ydl-content-overrides.json',
    YDL_PLAYER_CARD_STUDIO_PATH: 'ydl-player-card-studio.json'
  })) {
    const bytes = fs.readFileSync(path.join(args[0], name));
    const section = name.includes('overrides') ? 'players' : 'published';
    const data = JSON.parse(bytes)[section];
    assert(data && typeof data === 'object' && !Array.isArray(data), 'Invalid ' + name);
    sources[name] = createHash('sha256').update(bytes).digest('hex');
    process.env[key] = path.join(scratch, name);
    fs.writeFileSync(process.env[key], bytes);
  }
  process.env.YDL_PLAYER_PROFILE_ROOT = path.join(scratch,'profiles');
  const {REAL_PLAYER_BY_ID} = await import('../../../versus/player-pool.js');
  const {flushContentWrites} = await import('../../../versus/ydl-content-store.js');
  await flushContentWrites();
  const {bank} = await import('../bank.js');
  const {enrichCard} = await import('../card-catalog.js');
  const {A_PLAYER_PROFILE_BY_PLAYER_ID:as} = await import('../../../versus/public/a-player-profiles.js');
  const {LEGENDARY_PROFILE_BY_PLAYER_ID:ss} = await import('../../../versus/public/legendary-profiles.js');
  const rows = bank.map(q=>{
    const card = enrichCard({...q,portrait:!!q.art},true);
    const real = REAL_PLAYER_BY_ID[q.id];
    const expected = real?.cardProfile ?? ss[q.id] ?? as[q.id];
    if(expected){
      assert.equal(card.portraitUrl,expected.imageUrl,q.id);
      assert.deepEqual(card.profile,{x:expected.xPercent,y:expected.yPercent,width:expected.widthPercent},q.id);
      assert(Object.values(card.profile).every(Number.isFinite) && card.profile.width>0,q.id);
    }
    const asset = assets.get(decodeURIComponent(card.portraitUrl?.split('?')[0]||''));
    return {id:q.id,name:q.name,grade:q.grade,old:!!q.art,studio:!!real?.cardProfile,
      url:card.portraitUrl,profile:card.profile,sha:asset?.sha,found:asset?.bytes>0};
  });
  console.log(JSON.stringify({revision:manifest.revision,sources,rows}));
  if(rows.some(x=>!x.found))process.exitCode=1;
} finally { fs.rmSync(scratch,{recursive:true,force:true}); }
