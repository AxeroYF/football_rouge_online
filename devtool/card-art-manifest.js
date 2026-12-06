import {createHash} from 'node:crypto';
import {readdir, readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {CLUB_BADGE_ASSET_VERSION, COUNTRY_BADGE_ASSET_VERSION} from '../versus/cosmetic-items.js';

const imageFile = /\.(?:webp|png|svg|ico|jpe?g|avif|gif)$/i;
const hash = data => createHash('sha256').update(data).digest('hex');

// Match the public image routes, including the configured studio upload directory.
export function createCardArtManifest(publicRoot, profiles) {
  const roots = Object.entries(profiles).map(([name, directory]) =>
    [name + '/webp', path.join(directory, 'webp')]);
  for (const name of ['assets', 'coach_assets', 'honor_assets', 'world-cup-flags']) {
    roots.push([name, path.join(publicRoot, name)]);
  }
  let previous = new Map(), cached, expires = 0, running;

  async function scan() {
    const files = [], next = new Map();
    async function add(url, diskPath) {
      const info = await stat(diskPath);
      const stamp = [info.size, info.mtimeMs, info.ctimeMs].join(':');
      const prior = previous.get(url);
      const sha = prior?.stamp === stamp ? prior.sha : hash(await readFile(diskPath));
      next.set(url, {stamp, sha});
      const entry = {url, bytes:info.size, sha};
      if (url.startsWith('/versus/assets/club-badges/')) entry.alias = CLUB_BADGE_ASSET_VERSION;
      if (url.startsWith('/versus/assets/country-badges/')) entry.alias = COUNTRY_BADGE_ASSET_VERSION;
      files.push(entry);
    }
    async function walk(directory, prefix) {
      let children;
      try { children = await readdir(directory, {withFileTypes:true}); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      for (const child of children) {
        const diskPath = path.join(directory, child.name);
        const url = prefix + '/' + encodeURIComponent(child.name);
        if (child.isDirectory()) await walk(diskPath, url);
        else if (child.isFile() && imageFile.test(child.name)) await add(url, diskPath);
      }
    }
    await Promise.all(roots.map(([prefix, diskPath]) => walk(diskPath, '/versus/' + prefix)));
    for (const child of await readdir(publicRoot, {withFileTypes:true})) {
      if (child.isFile() && imageFile.test(child.name)) await add('/versus/' + encodeURIComponent(child.name), path.join(publicRoot, child.name));
    }
    files.sort((a,b) => a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
    previous = next;
    cached = {revision:hash(JSON.stringify(files)), files};
    expires = Date.now() + 10_000;
    return cached;
  }
  return () => {
    if (Date.now() < expires) return cached;
    running ??= scan().finally(() => { running = null; });
    return running;
  };
}
