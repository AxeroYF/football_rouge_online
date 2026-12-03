import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {posix} from 'node:path';
import test from 'node:test';

test('the landing page changes its asset URLs when its game script or styles change', async () => {
  const base = new URL('../versus/public/', import.meta.url);
  const html = await readFile(new URL('index.html', base), 'utf8');
  for (const file of ['app.js', 'styles.css', 'club-interface.css']) {
    const source = await readFile(new URL(file, base), 'utf8');
    const version = createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12);
    const attribute = file.endsWith('.js') ? 'src' : 'href';
    assert.ok(html.includes(attribute + '="/versus/' + file + '?v=' + version + '"'), 'Update the version for ' + file + ' in index.html to ' + version);
  }
});

test('both paths from the game entry to the 3D replay scene use content-versioned module URLs', async () => {
  const base = new URL('../versus/public/', import.meta.url);
  for (const [parent, child] of [
    ['app.js', 'club-home.js'],
    ['club-home.js', 'broadcast-key-plays.js'],
    ['app.js', 'broadcast-key-plays.js'],
    ['broadcast-key-plays.js', 'replay-3d/scene.js'],
    ['app.js', 'v4-key-clip.js'],
    ['v4-key-clip.js', 'replay-spatial.js'],
    ['replay-3d/motion.js', 'replay-3d/dribble.js'],
    ['replay-3d/scene.js', 'replay-3d/motion.js'],
    ['replay-3d/scene.js', 'replay-3d/contact-ik.js'],
    ['replay-3d/scene.js', 'replay-3d/ball-motion.js'],
  ]) {
    const importer = await readFile(new URL(parent, base), 'utf8');
    const dependency = await readFile(new URL(child, base), 'utf8');
    const hash = createHash('sha256').update(dependency.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12);
    assert.ok(importer.includes('./' + posix.relative(posix.dirname(parent), child) + '?v=' + hash), 'Update ' + child + ' in ' + parent);
  }
});
