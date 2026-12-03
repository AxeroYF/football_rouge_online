import test from 'node:test';
import assert from 'node:assert/strict';
import {cellAt, CELLS, centerX, centerY} from '../versus/v5/spatial/grid.js';
import {createAwareness, refreshAwareness} from '../versus/v5/spatial/awareness.js';
import {createMatch} from '../versus/v4/engine.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {snapshot} from '../versus/v4/world.js';

const runner = (key, side, x, y, extra = {}) => ({
  key, side, x, y, role: 'CM', vx: 0, vy: 0, active: true, fitness: 100, ...extra,
});
const state = players => ({players, ball: {x: 12.5, y: centerY[147], holder:'a'}, clock: {period: 1}});

test('all 294 centers round trip, including boundaries and outside samples', () => {
  for (let i = 0; i < CELLS; i++) assert.equal(cellAt(centerX[i], centerY[i]), i);
  assert.equal(cellAt(105, 68), 293);
  assert.equal(cellAt(-1, -4), 0);
});

test('spatial control uses velocity, ability, fitness and only active players', () => {
  const cell = cellAt(52.5, 34), x = centerX[cell], y = centerY[cell];
  const a = runner('a', 0, x - 6, y), b = runner('b', 1, x + 6, y);
  const s = state([a, b, runner('c', 0, x, y, {active:false})]), f = createAwareness();
  const control = () => refreshAwareness(f, s).control[cell];
  assert.equal(control(), .5);
  a.vx = 4;
  assert.ok(control() > .5);
  a.vx = 0;
  a.attributes = {pace:96};
  assert.ok(control() > .5);
  a.fitness = 0;
  assert.ok(control() < .5);
  b.active = false;
  assert.equal(control(), 1);
  a.active = false;
  assert.equal(control(), .5);
});

test('defender between ball and target shadows a ground lane; a player beyond it does not', () => {
  const y = centerY[147], target = cellAt(52.5, y);
  const s = state([runner('a', 0, 12.5, y), runner('b', 1, 32.5, y)]);
  const f = refreshAwareness(createAwareness(), s);
  assert.equal(f.openness[0][target], 0);
  s.players[1].x = 57.5;
  refreshAwareness(f, s);
  assert.equal(f.openness[0][target], 1);
  s.players[1].x = 32.5; s.players[1].y += 12;
  refreshAwareness(f, s);
  assert.equal(f.openness[0][target], 1);
});

test('threat follows ends, control and shadow rotate with both teams and ball', () => {
  const s = state([runner('a', 0, 12.5, 20), runner('b', 1, 77, 41), runner('k', 1, 99, 31, {role:'GK'})]);
  const original = refreshAwareness(createAwareness(), s);
  assert.ok(original.threat[0][cellAt(96, 32)] > original.threat[0][cellAt(50, 32)]);
  const rotated = structuredClone(s);
  rotated.clock.period = 2;
  for (const p of [...rotated.players, rotated.ball]) {p.x = 105 - p.x; p.y = 68 - p.y;}
  const mirrored = refreshAwareness(createAwareness(), rotated);
  for (let i = 0; i < CELLS; i++) {
    const j = CELLS - i - 1;
    for (const [a,b] of [[original.control,mirrored.control],[original.threat[0],mirrored.threat[0]],
      [original.openness[0],mirrored.openness[0]]]) assert.ok(Math.abs(a[i] - b[j]) < 1e-6);
  }
});

test('Patch 35 replay frames can be inspected without changing recorded data or buffers', () => {
  const frame = snapshot(createMatch(demoInput()).state), before = structuredClone(frame);
  const f = createAwareness(), buffer = f.control.buffer;
  for (let i = 0; i < 3; i++) refreshAwareness(f, frame);
  assert.equal(f.control.buffer, buffer);
  for (const map of [f.control, ...f.threat, ...f.openness]) assert.ok(map.every(v => v >= 0 && v <= 1));
  assert.deepEqual(frame, before);
});
