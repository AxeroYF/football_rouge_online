import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../versus/v5/core/engine.js';
import * as v4 from '../versus/v4/engine.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {encodeFrames, decodeFrames, publicFrame} from '../versus/v4-stream/codec.js';
import {explainEvent} from '../versus/v5/lab/explanation.js';
import {sampleReplay} from '../versus/v4/replay.js';
import {createMatchMetrics} from '../versus/v4-host/match-metrics.js';

const input = () => demoInput({seed:'v5-contract',duration:100,home:'left',away:'press'});

test('V5 keeps frame, event and RNG results across step batches and recording modes', () => {
  const all = engine.simulateMatch(input()), batched = engine.createMatch(input());
  while (batched.state.phase !== 'finished') engine.advanceMatch(batched,7);
  assert.deepEqual(batched,all);
  const silent = engine.simulateMatch(input(),{recording:false});
  assert.deepEqual(silent.state,all.state);
  assert.deepEqual(silent.events,all.events);
  assert.deepEqual(silent.frames,[]);
});

test('an in-flight and a between-decisions checkpoint each replay through full time', () => {
  for (const condition of [s => s.ball.mode === 'flight', s => s.brain.lastTick < s.tick && s.brain.nextTick > s.tick]) {
    const a = engine.createMatch(input());
    do {engine.advanceMatch(a);} while (!condition(a.state) && a.state.tick < 150);
    assert.ok(condition(a.state));
    const b = engine.restoreCheckpoint(engine.exportCheckpoint(a));
    assert.ok(Object.isFrozen(b.state.input.teams[0]));
    while (a.state.phase !== 'finished') engine.advanceMatch(a,13);
    while (b.state.phase !== 'finished') engine.advanceMatch(b,19);
    assert.deepEqual(b,a);
  }
});

test('the V5 and Patch 35 save formats reject crossing versions', () => {
  const old = v4.createMatch(input()), fresh = engine.createMatch(input());
  assert.throws(() => engine.restoreCheckpoint(v4.exportCheckpoint(old)), /V5/);
  assert.throws(() => v4.restoreCheckpoint(engine.exportCheckpoint(fresh)), /V4/);
  assert.throws(() => engine.advanceMatch(old), /版本/);
  const bad = JSON.parse(engine.exportCheckpoint(fresh));
  bad.state.brain.nextTick += 50;
  assert.throws(() => engine.restoreCheckpoint(bad), /决策检查点/);
});

test('extended snapshots work in V4 replay, presentation codec and match metrics', () => {
  const m = engine.simulateMatch(input(),{frameInterval:1});
  const frames = m.frames.slice(0,25);
  assert.deepEqual(decodeFrames(encodeFrames(frames)),frames);
  const sampled = sampleReplay(frames,frames[3].time);
  assert.equal(sampled.tacticalPhase.length,2);
  assert.ok(Array.isArray(sampled.activePlays));
  const guest = publicFrame(sampled);
  assert.equal(guest.players.length,22);
  assert.ok(guest.players.every(p => !Object.hasOwn(p,'task')));
  const metrics = createMatchMetrics(undefined,'4.0.0-prototype.35');
  metrics.consume(m.events);
  assert.equal(metrics.view().stats.reduce((sum,s)=>sum+s.passes,0),m.events.filter(e=>e.type==='pass').length);
});

test('restore validates in-flight references, ball timing, and the recent pass used by tactical triggers',()=>{
  const match=engine.createMatch(input(),{recording:false});
  while (match.state.phase!=='finished' && !(match.state.ball.mode==='flight' && match.state.lastReception)) engine.advanceMatch(match);
  assert.equal(match.state.ball.mode,'flight');
  const pristine=engine.exportCheckpoint(match);
  for (const change of [
    s=>{s.ball.flight.endsAt=s.ball.flight.startedAt-1;},
    s=>{s.ball.flight.from='absent';},
    s=>{s.ball.flight.decisionId=s.nextEventId;},
    s=>{s.lastPass.at=s.time+10;},
    s=>{s.lastReception.to='missing';},
    s=>{s.lastReception.restart=s.restartSerial+1;},
    s=>{s.lastKeeperRelease=[null,-1];},
  ]) {
    const saved=JSON.parse(pristine);change(saved.state);
    assert.throws(()=>engine.restoreCheckpoint(saved),/记录损坏/);
  }
  assert.deepEqual(engine.restoreCheckpoint(pristine),match);
});

test('L2 explanations link only an actual participant and stop at the playback cursor', () => {
  const m = engine.simulateMatch(input());
  const choices = m.events.filter(e => e.decision && e.playContext);
  assert.ok(choices.length > 0);
  for (const choice of choices) {
    const chain = explainEvent(m.events,choice.id,choice.time);
    assert.equal(chain.decision.play.id,choice.playContext.id);
    assert.ok(chain.context.some(n => n.type === 'playStart'));
    assert.ok(chain.context.every(n => n.id < choice.id && n.time <= choice.time));
    assert.equal(explainEvent(m.events,choice.id,choice.time-.01),null);
  }
});
