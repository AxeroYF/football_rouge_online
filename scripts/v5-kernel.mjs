import assert from 'node:assert/strict';
import {lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {dependencyHashes} from './v4-source-hashes.mjs';
import {bundleDigest, createEngineBundle, loadEngineBundle} from '../versus/v4-rollout/bundle.js';
import {VERSION} from '../versus/v5/core/world.js';
import {createHash} from 'node:crypto';
import {DEFAULT_MODEL,validateModel} from '../versus/v5/reporting/shot-xg.js';

const root = fileURLToPath(new URL('../',import.meta.url));
const entry = 'versus/v5/core/engine.js';
const lock = new URL('../versus/v5-rollout/scheduled-kernel.json',import.meta.url);

export function sourceManifest() {
  const files = dependencyHashes([path.join(root,entry)],root);
  return {format:'yffm-v4-engine-bundle-1',engineVersion:VERSION,entry,files,sourceDigest:bundleDigest(files)};
}

export async function verifyLock() {
  const manifest = sourceManifest();
  assert.deepEqual(manifest,JSON.parse(await readFile(lock,'utf8')),'V5 源码与已锁定的版本不一致');
  return manifest;
}

export async function loadReserveBundle(directory, expected) {
  const manifest = JSON.parse(await readFile(path.join(directory,'manifest.json'),'utf8'));
  if (manifest.entry !== entry || !/^5\./.test(manifest.engineVersion) || manifest.format !== 'yffm-v4-engine-bundle-1') throw new Error('V5 引擎包入口无效');
  return loadEngineBundle(directory,expected);
}

const modelHash=model=>createHash('sha256').update(JSON.stringify(model)).digest('hex');
const modelFile='report-model.json';

export async function readBundleReport(directory, sourceDigest) {
  const manifest=JSON.parse(await readFile(path.join(directory,'manifest.json'),'utf8'));
  let text;
  try {text=await readFile(path.join(directory,modelFile),'utf8');}
  catch(error) {
    if(error.code!=='ENOENT')throw error;
    if(manifest.reportDigest) throw new Error('封存报告模型缺失');
    return null;
  }
  const saved=JSON.parse(text);
  if (saved.format!=='yffm-reserve-report-model-1' || saved.sourceDigest!==sourceDigest || modelHash(saved.model)!==saved.digest ||
      manifest.reportDigest && manifest.reportDigest!==saved.digest) {
    throw new Error('封存报告模型与引擎包不符');
  }
  return validateModel(saved.model);
}

export async function packReserveKernel(directory, manifest, model=DEFAULT_MODEL) {
  const target=path.resolve(directory),parent=path.dirname(target);
  try {await lstat(target);throw new Error('封存目录已经存在');}
  catch(e){if(e.code!=='ENOENT')throw e;}
  await mkdir(parent,{recursive:true});
  const temp=await mkdtemp(path.join(parent,'.reserve-pack-'));
  const staging=path.join(temp,'kernel');
  try {
    const packed=await createEngineBundle(staging,{...manifest,sourceRoot:root});
    // A newly changed simulation can be frozen before collecting its training
    // matches. Only attach a reporter fitted on that simulation.
    if (model?.simulationDigest===manifest.sourceDigest) {
      validateModel(model);
      const report={format:'yffm-reserve-report-model-1',sourceDigest:manifest.sourceDigest,digest:modelHash(model),model};
      await writeFile(path.join(staging,modelFile),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
      await writeFile(path.join(staging,'manifest.json'),JSON.stringify({...packed,reportDigest:report.digest},null,2)+'\n');
    }
    await loadReserveBundle(staging,manifest);
    await readBundleReport(staging,manifest.sourceDigest);
    await rename(staging,target);
  } finally {
    if(path.dirname(temp)===parent && path.basename(temp).startsWith('.reserve-pack-')) {
      await rm(temp,{recursive:true,force:true});
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values} = parseArgs({options:{write:{type:'boolean'},check:{type:'boolean'},'check-report':{type:'boolean'},pack:{type:'string'}}});
  if (values.write && (values.pack || values.check || values['check-report'])) throw new Error('请分别执行更新锁与校验');
  if (values.write) {
    await mkdir(new URL('.',lock),{recursive:true});
    const temp = fileURLToPath(lock)+'.'+process.pid+'.tmp';
    await writeFile(temp,JSON.stringify(sourceManifest(),null,2)+'\n',{flag:'wx'});
    await rename(temp,lock);
  }
  const manifest = await verifyLock();
  if(values['check-report']) assert.equal(DEFAULT_MODEL.simulationDigest,manifest.sourceDigest,'V5 报告权重尚未在当前内核上重新校准');
  if (values.pack) await packReserveKernel(values.pack,manifest);
  console.log(manifest.engineVersion,manifest.sourceDigest,Object.keys(manifest.files).length+' source files');
}
