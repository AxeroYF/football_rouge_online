import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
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
