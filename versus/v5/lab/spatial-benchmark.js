import {performance} from 'node:perf_hooks';
import {createMatch, advanceMatch} from '../../v4/engine.js';
import {demoInput} from '../../v4/fixtures.js';
import {createAwareness, refreshAwareness} from '../spatial/awareness.js';

const field = createAwareness();
const match = createMatch(demoInput({seed:'pitch-control-timing',duration:180}),{recording:false});
const samples = [];
for (let index = 0; index < 45; index++) {
  advanceMatch(match,20);
  samples.push(structuredClone(match.state));
}
for (let warmup = 0; warmup < 1500; warmup++) refreshAwareness(field,samples[warmup % samples.length]);
const timings = [];
for (let i = 0; i < 6000; i++) {
  const s = samples[i % samples.length], start = performance.now();
  refreshAwareness(field,s);
  timings.push(performance.now()-start);
}
timings.sort((a,b) => a-b);
const percentile = q => timings[Math.ceil(timings.length*q)-1];
console.log(JSON.stringify({node:process.version,players:22,cells:field.control.length,distinctStates:samples.length,
  warmup:1500,observations:timings.length,medianMs:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),
  targetP95Ms:.15,passes:percentile(.95)<.15},null,2));
