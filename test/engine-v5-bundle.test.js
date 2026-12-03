import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyLock, loadReserveBundle, packReserveKernel,readBundleReport} from '../scripts/v5-kernel.mjs';
import {createEngineBundle} from '../versus/v4-rollout/bundle.js';
import {demoInput} from '../versus/v4/fixtures.js';
import * as current from '../versus/v5/core/engine.js';
import {openFriendlyKernel,saveFriendly,resumeFriendly} from '../versus/v5/lab/friendly.js';
import {DEFAULT_MODEL} from '../versus/v5/reporting/shot-xg.js';

test('a sealed V5 kernel reproduces in-flight state and rejects a changed dependency or engine identity',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'yffm-v5-bundle-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const directory=path.join(root,'fresh','kernel'), expected=await verifyLock();
  await packReserveKernel(directory,expected);
  const archived=await loadReserveBundle(directory,expected);
  const match=current.createMatch(demoInput({seed:'v5-pack',duration:35}));
  while (match.state.ball.mode!=='flight' && match.state.phase!=='finished') current.advanceMatch(match);
  assert.equal(match.state.ball.mode,'flight');
  const copy=archived.restoreCheckpoint(current.exportCheckpoint(match));
  while (match.state.phase!=='finished') current.advanceMatch(match,17);
  while (copy.state.phase!=='finished') archived.advanceMatch(copy,31);
  assert.equal(archived.exportCheckpoint(copy),current.exportCheckpoint(match));
  await assert.rejects(loadReserveBundle(directory,{...expected,sourceDigest:'0'.repeat(64)}),/版本不一致/);
  await assert.rejects(loadReserveBundle(directory,{...expected,engineVersion:'4.0.0-prototype.35'}),/版本不一致/);
  const manifestPath=path.join(directory,'manifest.json'), original=await readFile(manifestPath,'utf8');
  await writeFile(manifestPath,JSON.stringify({...expected,entry:'versus/v4/world.js'}));
  await assert.rejects(loadReserveBundle(directory,expected),/入口无效/);
  await writeFile(manifestPath,original);
  const reporting=await readBundleReport(directory,expected.sourceDigest);
  const lab=await openFriendlyKernel('v5',{bundle:directory,digest:expected.sourceDigest});
  assert.equal(lab.reportModel.modelId,reporting.modelId);
  const modelPath=path.join(directory,'report-model.json'),savedModel=JSON.parse(await readFile(modelPath,'utf8'));
  await rm(modelPath);
  await assert.rejects(openFriendlyKernel('v5',{bundle:directory,digest:expected.sourceDigest}),/封存报告模型缺失/);
  savedModel.model.weights[0]+=1;
  await writeFile(modelPath,JSON.stringify(savedModel));
  await assert.rejects(openFriendlyKernel('v5',{bundle:directory,digest:expected.sourceDigest}),/封存报告模型/);
  const weightPath=path.join(directory,'versus/v5/tactics/weights/area-epv.json');
  await writeFile(weightPath,(await readFile(weightPath,'utf8'))+' ');
  await assert.rejects(loadReserveBundle(directory,expected),/文件校验失败/);
});

test('a failed pack leaves no published kernel and the same target can be retried',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'yffm-v5-pack-retry-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const expected=await verifyLock(),target=path.join(root,'sealed');
  const files={...expected.files,[expected.entry]:'0'.repeat(64)};
  await assert.rejects(packReserveKernel(target,{...expected,files}),/打包期间源码发生变化/);
  assert.deepEqual(await readdir(root),[]);
  await packReserveKernel(target,expected);
  await assert.rejects(packReserveKernel(target,expected),/已经存在/);
  assert.deepEqual(await readdir(root),['sealed']);
});

test('a candidate kernel can be sealed for training without attaching weights from an earlier simulation',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'yffm-v5-training-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const expected=await verifyLock(),target=path.join(root,'candidate');
  await packReserveKernel(target,expected,{...DEFAULT_MODEL,simulationDigest:'0'.repeat(64)});
  assert.equal(await readBundleReport(target,expected.sourceDigest),null);
  assert.equal(JSON.parse(await readFile(path.join(target,'manifest.json'))).reportDigest,undefined);
  assert.equal(typeof (await loadReserveBundle(target,expected)).simulateMatch,'function');
});

test('a Patch 35 local friendly resumes using the saved digest and its own historical bundle',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'yffm-reserve-v4-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const directory=path.join(root,'historical');
  const manifest=JSON.parse(await readFile(new URL('../versus/v4-rollout/scheduled-kernel.json',import.meta.url)));
  await createEngineBundle(directory,{...manifest,sourceRoot:fileURLToPath(new URL('..',import.meta.url))});
  const kernel=await openFriendlyKernel('v4',{bundle:directory,digest:manifest.sourceDigest});
  const m=kernel.api.createMatch(demoInput({duration:16}),{recording:false});
  kernel.api.advanceMatch(m,7);
  const saved=saveFriendly(kernel,m);
  const restored=await resumeFriendly(saved,{bundle:directory});
  kernel.api.advanceMatch(m,100);
  restored.kernel.api.advanceMatch(restored.match,100);
  assert.deepEqual(restored.match,m);
  await assert.rejects(openFriendlyKernel('v5',{bundle:directory,digest:manifest.sourceDigest}),/入口无效/);
});
