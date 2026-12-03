import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {compileRealMatch} from '../../v4-adapter/compile-match.js';
import {createSourceSnapshot} from '../../v4-adapter/source-snapshot.js';
import {dependencyHashes} from '../../../scripts/v4-source-hashes.mjs';
import {publishRecord} from './record-file.js';
import {verifyLock,loadReserveBundle,readBundleReport} from '../../../scripts/v5-kernel.mjs';
import {bundleDigest,loadEngineBundle} from '../../v4-rollout/bundle.js';
import {createReserveMetrics} from '../reporting/match-metrics.js';
import {DEFAULT_MODEL,validateModel} from '../reporting/shot-xg.js';
import {createMatchMetrics} from '../../v4-host/match-metrics.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const kinds={'yffm-v4-checkpoint-1':'v4','yffm-v5-checkpoint-1':'v5'};

export async function openFriendlyKernel(engine,{bundle,digest}={}) {
  if (!['v4','v5'].includes(engine)) throw new Error('储备实验室引擎选择无效');
  if (bundle) {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('封存引擎包需要固定摘要');
    const manifest=JSON.parse(await readFile(path.join(bundle,'manifest.json'),'utf8'));
    const expected={engineVersion:manifest.engineVersion,sourceDigest:digest};
    if (engine==='v4') {
      if (manifest.entry!=='versus/v4/engine.js' || !manifest.engineVersion.startsWith('4.')) throw new Error('V4 引擎包入口无效');
      return {engine,...expected,api:await loadEngineBundle(bundle,expected)};
    }
    const api=await loadReserveBundle(bundle,expected);
    const candidate=await readBundleReport(bundle,digest);
    const reportModel=candidate?.simulationDigest===digest?candidate:DEFAULT_MODEL.simulationDigest===digest?DEFAULT_MODEL:null;
    return {engine,...expected,reportModel,api};
  }
  if (engine==='v5') {
    const {engineVersion,sourceDigest}=await verifyLock();
    return {engine,engineVersion,sourceDigest,reportModel:DEFAULT_MODEL.simulationDigest===sourceDigest?DEFAULT_MODEL:null,api:await import('../core/engine.js')};
  }
  const m=JSON.parse(await readFile(new URL('../../v4-rollout/scheduled-kernel.json',import.meta.url),'utf8'));
  if (bundleDigest(dependencyHashes([path.join(root,m.entry)],root))!==m.sourceDigest) throw new Error('Patch 35 内核锁不匹配');
  return {engine,engineVersion:m.engineVersion,sourceDigest:m.sourceDigest,api:await import('../../v4/engine.js')};
}

export function startFriendly(kernel,snapshot,options) {
  const compiled=compileRealMatch(snapshot,{...options,competition:'friendly'});
  return kernel.api.createMatch(compiled.input,{recording:false});
}

export function saveFriendly(kernel,match) {
  const checkpoint=JSON.parse(kernel.api.exportCheckpoint(match));
  if (kinds[checkpoint.format]!==kernel.engine || checkpoint.state.version!==kernel.engineVersion) throw new Error('保存时引擎身份不匹配');
  return {format:'yffm-reserve-friendly-1',engineVersion:kernel.engineVersion,sourceDigest:kernel.sourceDigest,
    inputDigest:hash(match.state.input),checkpoint,...(kernel.reportModel?{reportModel:structuredClone(kernel.reportModel),reportDigest:hash(kernel.reportModel)}:{})};
}

export async function resumeFriendly(saved,options={}) {
  if (saved?.format!=='yffm-reserve-friendly-1') throw new Error('储备友谊赛存档格式不匹配');
  const kernel=await openFriendlyKernel(kinds[saved.checkpoint?.format],{...options,digest:options.digest??saved.sourceDigest});
  if (kernel.engineVersion!==saved.engineVersion || kernel.sourceDigest!==saved.sourceDigest ||
      saved.inputDigest!==hash(saved.checkpoint.state.input)) throw new Error('友谊赛存档与锁定的内核或输入不匹配');
  if (saved.reportModel || saved.reportDigest) {
    if (kernel.engine!=='v5' || hash(saved.reportModel)!==saved.reportDigest) throw new Error('友谊赛报告参数校验失败');
    kernel.reportModel=validateModel(structuredClone(saved.reportModel));
  }
  return {kernel,match:kernel.api.restoreCheckpoint(saved.checkpoint)};
}

export function reserveResult(kernel,match) {
  if (match.state.phase!=='finished' || match.state.version!==kernel.engineVersion) throw new Error('实验比赛尚未完成或引擎版本不符');
  if (kernel.engine==='v5' && !kernel.reportModel) throw new Error('历史 V5 内核缺少匹配的赛后报告模型，需使用带模型的友谊赛存档');
  const metrics=kernel.engine==='v5'?createReserveMetrics(null,kernel.reportModel):createMatchMetrics(null,kernel.engineVersion);
  metrics.consume(match.events);
  const view=metrics.view(match.state.time);
  return {format:match.state.input.competitionMode==='league'?'yffm-reserve-league-result-1':'yffm-reserve-friendly-result-1',engineVersion:kernel.engineVersion,sourceDigest:kernel.sourceDigest,
    fixture:match.state.input.fixtureId,inputDigest:hash(match.state.input),sourceFingerprint:match.state.input.sourceFingerprint,
    score:match.state.score,result:match.state.result,periods:match.state.clock.completed,
    abandoned:Boolean(match.state.abandoned),metricModel:view.metricDefinitions.model,
    ...(kernel.reportModel?{reportModelId:kernel.reportModel.modelId,trainingKernel:kernel.reportModel.simulationDigest}:{}),
    stats:view.stats,settlementAllowed:false};
}
export const friendlyResult=reserveResult;

// Start a new in-memory league using shipped player/card catalogues. No
// service save, round settlement, listener or scheduler is involved.
export async function sampleLeague() {
  const [{YellowDogsLeagueService,S4_BOND_CATALOG},{REAL_PLAYERS},{YDL_TRAIT_CARDS}]=await Promise.all([
    import('../../league-service.js'),import('../../player-pool.js'),import('../../trait-pool.js')]);
  const service=new YellowDogsLeagueService({statePath:null,now:()=>Date.UTC(2026,10,24,3),rng:()=>.31});
  const snapshot=createSourceSnapshot({league:service.state,catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS,bondCatalog:S4_BOND_CATALOG});
  const schedule=service.state.rounds.map(r=>({number:r.number,fixtures:r.fixtures.map(({homeId,awayId,division})=>({homeId,awayId,division}))}));
  return {snapshot,schedule,fixtures:schedule[0].fixtures.map(({homeId,awayId})=>({homeId,awayId}))};
}

if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values}=parseArgs({options:Object.fromEntries(['engine','out','seed','duration','steps','resume','snapshot','home','away','bundle','digest'].map(k=>[k,{type:'string'}]))});
  if (!values.out) throw new Error('请指定新的实验输出目录 --out');
  const options={bundle:values.bundle,digest:values.digest};
  let kernel,match;
  if (values.resume) {
    ({kernel,match}=await resumeFriendly(JSON.parse(await readFile(values.resume,'utf8')),options));
  } else {
    kernel=await openFriendlyKernel(values.engine??'v5',options);
    let snapshot,fixture;
    if (values.snapshot) {
      if (!values.home||!values.away) throw new Error('现有快照需要 --home 和 --away 球队 ID');
      snapshot=JSON.parse(await readFile(values.snapshot,'utf8'));fixture={homeId:values.home,awayId:values.away};
    } else {
      const sample=await sampleLeague(); snapshot=sample.snapshot;fixture=sample.fixtures[0];
    }
    const seed=values.seed??'reserve-friendly-1';
    match=startFriendly(kernel,snapshot,{...fixture,fixtureId:'reserve-'+seed,seed,duration:Number(values.duration??5400)});
  }
  if (values.steps!==undefined) kernel.api.advanceMatch(match,Number(values.steps));
  else {
    while (match.state.phase!=='finished') {
      kernel.api.advanceMatch(match,250);
      if (match.state.time>match.state.input.duration*3+1800) throw new Error('友谊赛超出预计时长');
    }
  }
  if (match.state.phase==='finished') {
    const result=friendlyResult(kernel,match);
    await publishRecord(values.out,result,'result.json',2);
    console.log(kernel.engineVersion,result.score.join('–'),result.fixture);
  } else {
    await publishRecord(values.out,saveFriendly(kernel,match),'checkpoint.json');
    console.log(kernel.engineVersion,'checkpoint',match.state.time);
  }
}
