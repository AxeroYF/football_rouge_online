import {availableParallelism} from 'node:os';
import {mkdir, readFile, writeFile, rename} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {parseArgs} from 'node:util';
import {demoInput} from '../../v4/fixtures.js';
import {shotDiagnostics, mergeShotDiagnostics} from '../../v4/diagnostics.js';
import {createMatchMetrics} from '../../v4-host/match-metrics.js';
import {bundleDigest} from '../../v4-rollout/bundle.js';
import {dependencyHashes} from '../../../scripts/v4-source-hashes.mjs';
import {loadReserveBundle, sourceManifest} from '../../../scripts/v5-kernel.mjs';
import {labeledShots} from './shot-samples.js';
import {auditPlays} from './play-audit.js';

const styles = ['balanced', 'left', 'press', 'counter'];
const touchEvents = new Set(['pass', 'shot', 'receive', 'carry', 'interception', 'tackle', 'secondBall', 'save']);
const metricVersion = '4.0.0-prototype.35';

export function fixture(index, duration, seedPrefix='engine-ab-1-') {
  // First eight matches cover all presets at home and away; 16 cover all pairings.
  const home = styles[index % 4];
  const away = styles[(index + Math.floor(index / 4) + 1) % 4];
  return demoInput({seed: seedPrefix + index, duration, home, away});
}

export function measureMatch(match) {
  const {state, events} = match;
  const metrics = createMatchMetrics(undefined, metricVersion);
  metrics.consume(events);
  const stats = metrics.view(state.time).stats;
  const touches = [0, 0, 0];
  const styles = [0,1].map(() => ({passMetres:0,forwardMetres:0,widePasses:0,highRegains:0,regains:0,
    earlyPasses:0,playStarts:{},playEnds:{},fitnessSum:0,fitnessCount:0}));
  for (const e of events) {
    const side = styles[e.side];
    if (side && e.type === 'playStart') side.playStarts[e.playKind] = (side.playStarts[e.playKind] ?? 0)+1;
    if (side && e.type === 'playEnd') side.playEnds[e.reason] = (side.playEnds[e.reason] ?? 0)+1;
    if (!touchEvents.has(e.type) || (e.side !== 0 && e.side !== 1)) continue;
    const direction = e.clock.attackDirections[e.side];
    const x = direction === 1 ? e.position.x : 105 - e.position.x;
    touches[Math.max(0, Math.min(2, Math.floor(x / 35)))]++;
    if (e.type === 'pass') {
      side.passMetres += Math.hypot(e.target.x-e.position.x,e.target.y-e.position.y);
      side.forwardMetres += direction * (e.target.x-e.position.x);
      if (Math.abs(e.position.y-34) > 17) side.widePasses++;
      if (x < 35) side.earlyPasses++;
    }
    if (e.type === 'interception' || e.type === 'tackle') {
      side.regains++;
      if (x > 70) side.highRegains++;
    }
  }
  const active = state.players.filter(p => p.active && p.role !== 'GK');
  for (const p of active) {styles[p.side].fitnessSum += p.fitness; styles[p.side].fitnessCount++;}
  return {
    score: state.score, stats, touches, styles, ...(state.brain?{playAudit:auditPlays(events)}:{}),
    periodsCompleted:state.clock.completed.length, abandoned:Boolean(state.abandoned), elapsedSeconds:state.time,
    inPlaySeconds:state.clock.played.reduce((a,b)=>a+b,0),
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

// Keep all paired observations needed by compare.js. Large per-shot training
// samples remain in the original experiment. Lifecycle checks were applied
// while each match's original timeline was available.
export function compactBenchmark(report) {
  const plays={},matches=report.matches.map(({shots,playAudit,...row})=>{
    if(playAudit) for(const [kind,activity] of Object.entries(playAudit.kinds)) {
      const t=plays[kind]??={starts:0,ends:0,completed:0,pivotReceptions:0,handoffs:0,seconds:0,endReasons:{}};
      for(const key of ['starts','ends','completed','pivotReceptions','handoffs','seconds']) t[key]+=activity[key]??0;
      for(const [reason,n] of Object.entries(activity.endReasons)) t.endReasons[reason]=(t.endReasons[reason]??0)+n;
    }
    return row;
  });
  const audits=report.matches.map(m=>m.playAudit).filter(Boolean);
  const cooldowns=audits.map(a=>a.shortestCooldown).filter(Number.isFinite);
  return {...report,matches,...(audits.length?{playAudit:{matches:audits.length,kinds:plays,
    longestSeconds:Math.max(...audits.map(a=>a.longest)),shortestCooldownSeconds:cooldowns.length?Math.min(...cooldowns):null}}:{})};
}

async function runWorker({engine, duration, start, stride, matches, seedPrefix, bundle, expected, collectShots}) {
  const {simulateMatch} = bundle ? await loadReserveBundle(bundle,expected)
    : engine === 'v4' ? await import('../../v4/engine.js') : await import('../core/engine.js');
  for (let i = start; i < matches; i += stride) {
    const input = fixture(i, duration, seedPrefix);
    const before = performance.now();
    const match = simulateMatch(input, {recording: false});
    const simulationMs = performance.now() - before;
    parentPort.postMessage({index: i, home: input.teams[0].preset, away: input.teams[1].preset,
      simulationMs, ...measureMatch(match), ...(collectShots?{shots:labeledShots(match.events)}:{})});
  }
}

export async function benchmark({engine, duration, matches, workers, seedPrefix='engine-ab-1-', bundle, digest, collectShots=false}) {
  const manifest = JSON.parse(await readFile(new URL('../../v4-rollout/scheduled-kernel.json', import.meta.url)));
  const lock = () => {
    if (engine === 'v5') return sourceManifest().sourceDigest;
    const root = fileURLToPath(new URL('../../../',import.meta.url));
    return bundleDigest(dependencyHashes([path.join(root,manifest.entry)],root));
  };
  let expected;
  if (bundle) {
    if (engine !== 'v5' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('实验引擎包需要独立 SHA-256');
    const manifest = JSON.parse(await readFile(path.join(bundle,'manifest.json'),'utf8'));
    expected = {engineVersion:manifest.engineVersion,sourceDigest:digest};
    await loadReserveBundle(bundle,expected);
  }
  const sourceDigest = bundle ? digest : lock();
  if (engine === 'v4' && sourceDigest !== manifest.sourceDigest) throw new Error('Patch 35 source differs from its lock');
  const rows = new Array(matches);
  const pool = [];
  let done = 0;
  try {
    await Promise.all(Array.from({length: workers}, (_, start) => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), {workerData: {job:'v5-benchmark',engine, duration, matches, start, stride: workers, seedPrefix, bundle, expected, collectShots}});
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
  if (bundle) await loadReserveBundle(bundle,expected);
  else if (lock() !== sourceDigest) throw new Error('Engine changed during benchmark');
  return {
    schema: 'yffm-engine-benchmark-1', engine, sourceDigest, comparisonKernel: manifest.sourceDigest, metricVersion,
    scenario: {duration, format: duration === 5400 ? 'full' : 'clip', seedPrefix, styles},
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

if (!isMainThread && workerData?.job==='v5-benchmark') {
  await runWorker(workerData);
} else if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({options:{...Object.fromEntries(['engine','matches','workers','duration','seed-prefix','bundle','digest','out','compact-from'].map(k => [k, {type:'string'}])),
    'collect-shots':{type:'boolean'}}});
  if(values['compact-from']) {
    if(!values.out || path.resolve(values.out)===path.resolve(values['compact-from'])) throw new Error('需要独立的精简报告文件名');
    const input=JSON.parse(await readFile(values['compact-from'],'utf8'));
    if(input.schema!=='yffm-engine-benchmark-1' || !Array.isArray(input.matches)) throw new Error('基准报告格式无效');
    await mkdir(path.dirname(values.out),{recursive:true});
    const temp=values.out+'.'+process.pid+'.tmp';
    await writeFile(temp,JSON.stringify(compactBenchmark(input))+'\n',{flag:'wx'});
    await rename(temp,values.out);
    process.exit(0);
  }
  const matches = integer(values.matches ?? 200, 1, 10000, 'matches');
  const workers = Math.min(matches, integer(values.workers ?? Math.min(4, availableParallelism()), 1, 64, 'workers'));
  const duration = integer(values.duration ?? 5400, 10, 5400, 'duration');
  const engine = values.engine ?? 'v4';
  if (!['v4', 'v5'].includes(engine)) throw new Error('Unknown engine');
  const report = await benchmark({engine, duration, matches, workers, seedPrefix:values['seed-prefix'],bundle:values.bundle,digest:values.digest,collectShots:values['collect-shots']});
  if (values.out) {
    await mkdir(path.dirname(values.out), {recursive:true});
    const temporary = values.out + '.' + process.pid + '.tmp';
    await writeFile(temporary, JSON.stringify(report) + '\n', {flag:'wx'});
    await rename(temporary, values.out);
  }
  const {diagnostics, ...summary} = report.summary;
  console.log(JSON.stringify(summary, null, 2));
}
