import {availableParallelism} from 'node:os';
import {mkdir, readFile, writeFile, rename} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {parseArgs} from 'node:util';
import {demoInput} from '../../v4/fixtures.js';
import {shotDiagnostics, mergeShotDiagnostics} from '../../v4/diagnostics.js';
import {createMatchMetrics} from '../../v4-host/match-metrics.js';

const styles = ['balanced', 'left', 'press', 'counter'];
const touchEvents = new Set(['pass', 'shot', 'receive', 'carry', 'interception', 'tackle', 'secondBall', 'save']);
const metricVersion = '4.0.0-prototype.35';

export function fixture(index, duration) {
  // First eight matches cover all presets at home and away; 16 cover all pairings.
  const home = styles[index % 4];
  const away = styles[(index + Math.floor(index / 4) + 1) % 4];
  return demoInput({seed: 'engine-ab-1-' + index, duration, home, away});
}

export function measureMatch(match) {
  const {state, events} = match;
  const metrics = createMatchMetrics(undefined, metricVersion);
  metrics.consume(events);
  const stats = metrics.view(state.time).stats;
  const touches = [0, 0, 0];
  for (const e of events) {
    if (!touchEvents.has(e.type) || (e.side !== 0 && e.side !== 1)) continue;
    const x = e.clock.attackDirections[e.side] === 1 ? e.position.x : 105 - e.position.x;
    touches[Math.max(0, Math.min(2, Math.floor(x / 35)))]++;
  }
  const active = state.players.filter(p => p.active && p.role !== 'GK');
  return {
    score: state.score, stats, touches,
    fitnessSum: active.reduce((sum, p) => sum + p.fitness, 0), fitnessCount: active.length,
    diagnostics: shotDiagnostics(events),
  };
}

const sum = values => values.reduce((a, b) => a + b, 0);
const ratio = (value, total) => total ? value / total : null;
const p95 = values => values.toSorted((a, b) => a - b)[Math.ceil(values.length * .95) - 1];

export function summarize(rows) {
  const stats = rows.flatMap(row => row.stats);
  const stat = key => sum(stats.map(s => s[key]));
  const touches = [0, 1, 2].map(i => sum(rows.map(row => row.touches[i])));
  return {
    matches: rows.length, goalsPerMatch: sum(rows.map(row => sum(row.score))) / rows.length,
    shotsPerMatch: stat('shots') / rows.length, onTargetPerMatch: stat('shotsOnTarget') / rows.length,
    xgPerMatch: stat('xg') / rows.length, passCompletion: ratio(stat('completed'), stat('passes')),
    thirdTouchShare: touches.map(n => ratio(n, sum(touches))),
    finalOutfieldFitness: ratio(sum(rows.map(row => row.fitnessSum)), sum(rows.map(row => row.fitnessCount))),
    p95SimulationMs: p95(rows.map(row => row.simulationMs)),
    diagnostics: mergeShotDiagnostics(rows.map(row => row.diagnostics)),
  };
}

async function runWorker({engine, duration, start, stride, matches}) {
  const {simulateMatch} = engine === 'v4' ? await import('../../v4/engine.js') : await import('../core/engine.js');
  for (let i = start; i < matches; i += stride) {
    const input = fixture(i, duration);
    const before = performance.now();
    const match = simulateMatch(input, {recording: false});
    const simulationMs = performance.now() - before;
    parentPort.postMessage({index: i, home: input.teams[0].preset, away: input.teams[1].preset,
      simulationMs, ...measureMatch(match)});
  }
}

export async function benchmark({engine, duration, matches, workers}) {
  const rows = new Array(matches);
  const pool = [];
  let done = 0;
  try {
    await Promise.all(Array.from({length: workers}, (_, start) => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), {workerData: {engine, duration, matches, start, stride: workers}});
      pool.push(worker);
      worker.on('message', row => {
        rows[row.index] = row;
        if (++done % 25 === 0) console.error(done + '/' + matches);
      });
      worker.once('error', reject);
      worker.once('exit', code => code === 0 ? resolve() : reject(new Error('Benchmark worker exited ' + code)));
    })));
    if (done !== matches) throw new Error('Incomplete benchmark');
  } finally {
    await Promise.all(pool.map(worker => worker.terminate()));
  }
  const manifest = JSON.parse(await readFile(new URL('../../v4-rollout/scheduled-kernel.json', import.meta.url)));
  return {
    schema: 'yffm-engine-benchmark-1', engine, comparisonKernel: manifest.sourceDigest, metricVersion,
    scenario: {duration, format: duration === 5400 ? 'full' : 'clip', seedPrefix: 'engine-ab-1-', styles},
    environment: {node: process.version, arch: process.arch, platform: process.platform, workers},
    summary: summarize(rows),
    // Sufficient paired observations for later comparisons without persisting event logs.
    matches: rows.map(({diagnostics, ...row}) => row),
  };
}

function integer(text, min, max, label) {
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error('Invalid ' + label);
  return n;
}

if (!isMainThread && workerData?.stride) {
  await runWorker(workerData);
} else if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({options: Object.fromEntries(['engine','matches','workers','duration','out'].map(k => [k, {type:'string'}]))});
  const matches = integer(values.matches ?? 200, 1, 10000, 'matches');
  const workers = Math.min(matches, integer(values.workers ?? Math.min(4, availableParallelism()), 1, 64, 'workers'));
  const duration = integer(values.duration ?? 5400, 10, 5400, 'duration');
  const engine = values.engine ?? 'v4';
  if (!['v4', 'v5'].includes(engine)) throw new Error('Unknown engine');
  const report = await benchmark({engine, duration, matches, workers});
  if (values.out) {
    await mkdir(path.dirname(values.out), {recursive:true});
    const temporary = values.out + '.' + process.pid + '.tmp';
    await writeFile(temporary, JSON.stringify(report) + '\n', {flag:'wx'});
    await rename(temporary, values.out);
  }
  const {diagnostics, ...summary} = report.summary;
  console.log(JSON.stringify(summary, null, 2));
}
