// Reproduce the main server's effective catalog. Its loader can persist migrations,
// so point it only at disposable copies of the two player-content files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const args = process.argv.slice(2);
assert(args.length === 1 || args.length === 2 && args[1] === '--check',
  'Usage: node research/export-primary-roles.mjs <content-directory> [--check]');
const file = name => new URL(name, import.meta.url);
const read = name => JSON.parse(fs.readFileSync(file(name)));
const cards = read('cards.json');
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
  const base = new Map(Object.values(REAL_PLAYER_BY_ID).map(p=>[p.id,p.role]));
  const {flushContentWrites} = await import('../../../versus/ydl-content-store.js');
  await flushContentWrites();
  const roles = {}, changes = [];
  for (const {cardId:id, role:original} of cards) {
    const role = REAL_PLAYER_BY_ID[id]?.role;
    assert(role && /^[A-Z]{2,3}$/.test(role), 'Missing primary role for ' + id);
    assert(!Object.hasOwn(roles,id), 'Duplicate ' + id);
    roles[id] = role;
    if (role !== base.get(id) || role !== original)
      changes.push({id,base:base.get(id) ?? null,original,effective:role});
  }
  const snapshot = {sources, changes, roles};
  console.log(cards.length + ' card IDs verified', changes);
  const dest = 'primary-roles.json';
  if (args[1] === '--check') {
    assert.deepEqual(read(dest),snapshot,'Role snapshot is stale. Review and regenerate.');
  } else {
    const tmp = fileURLToPath(file(dest)) + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(snapshot,null,2)+'\n');
    fs.renameSync(tmp,file(dest));
  }
} finally {
  fs.rmSync(scratch,{recursive:true,force:true});
}
