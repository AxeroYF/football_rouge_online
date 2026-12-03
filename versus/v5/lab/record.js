import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstat,mkdir,mkdtemp,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {gzipSync} from 'node:zlib';
import {compileRealMatch} from '../../v4-adapter/compile-match.js';
import {openArchive} from '../../v4-stream/archive.js';
import {createViewer} from '../../v4-stream/publisher.js';
import {sampleReplay} from '../../v4/replay.js';
import {createReserveMetrics} from '../reporting/match-metrics.js';
import {createReserveBroadcast} from '../reporting/broadcast.js';
import {openFriendlyKernel,sampleLeague} from './friendly.js';

const sides=[null,0,1];
const hash=value=>createHash('sha256').update(value).digest('hex');

// Exercise the same archive reader, delta decoder and interpolation used by
// the existing playback client, including its duplicate delivery handling.
export async function verifyReserveReplay(directory,model) {
  const archive=await openArchive(directory);
  const m=archive.manifest;
  assert.ok(m.complete && m.reportModelId===model.modelId);
  archive.publishUntil(archive.producedThrough);
  const views=[];
  for(const ownerSide of sides) {
    const v=createViewer({matchId:m.matchId,engineVersion:m.engineVersion,ownerSide,maxFrames:96,maxEvents:192});
    const ledger=createReserveMetrics(null,model);
    let bytes=0,privateEvents=0,frames=0;
    for(const e of m.segments) {
      const packet=await archive.read(e.index,ownerSide);
      assert.equal(v.accept(packet),true);
      if(e.index%17===0) assert.equal(v.accept(packet),false);
      ledger.consume(packet.events);
      bytes+=e.files.find(f=>f.ownerSide===ownerSide).bytes;
      frames+=packet.to.frame-packet.from.frame;
      for(const p of packet.events) if(['playStart','playStage','playHandoff','playEnd'].includes(p.type)) {
        assert.equal(p.side,ownerSide);privateEvents++;
      }
      const frame=v.frames.at(-1);
      if(ownerSide===null) {assert.equal(frame.tacticalPhase,undefined);assert.equal(frame.activePlays,undefined);}
      else assert.ok(frame.activePlays.every(p=>p.side===ownerSide));
      const middle=sampleReplay(v.frames,Math.max(v.frames[0].time,v.through-.11));
      assert.ok(Number.isFinite(middle.ball.x) && Number.isFinite(middle.ball.z));
      assert.ok(v.frames.length<=96 && v.events.length<=192);
    }
    assert.ok(v.complete);assert.deepEqual(v.frames.at(-1).score,m.score);
    const stats=ledger.view(v.through).stats.map(s=>({shots:s.shots,xg:s.xg}));
    assert.deepEqual(stats,m.shotSummary);
    views.push({ownerSide,bytes,frames,privateEvents,stats,cursor:v.cursor});
  }
  return {format:'yffm-reserve-broadcast-verification-1',engineVersion:m.engineVersion,sourceDigest:m.sourceDigest,
    reportModelId:m.reportModelId,matchId:m.matchId,segments:m.segments.length,through:archive.producedThrough,score:m.score,views};
}

export async function recordReserveFixture(kernel,input,directory,{steps=100}={}) {
  if(kernel.engine!=='v5' || !kernel.reportModel || !Number.isSafeInteger(steps) || steps<1 || steps>250) throw new Error('录制参数无效');
  const target=path.resolve(directory),parent=path.dirname(target);
  await mkdir(parent,{recursive:true});
  try {await lstat(target);throw new Error('回放输出目录已经存在');} catch(e){if(e.code!=='ENOENT') throw e;}
  const stage=await mkdtemp(path.join(parent,'.reserve-replay-'));
  const matchId=input.fixtureId,model=kernel.reportModel;
  try {
    const match=kernel.api.createMatch(input,{recording:true,frameInterval:1});
    const recorder=createReserveBroadcast(match,{matchId,model}),ledger=createReserveMetrics(null,model);
    const manifest={format:'yffm-v4-archive-1',matchId,engineVersion:kernel.engineVersion,sourceDigest:kernel.sourceDigest,
      inputFingerprint:hash(JSON.stringify({engineVersion:kernel.engineVersion,input:match.state.input})),reportModelId:model.modelId,
      teams:input.teams.map(({id,name})=>({id,name})),segments:[],complete:false};
    let peakFrames=0,peakEvents=0;
    do {
      kernel.api.advanceMatch(match,steps);
      peakFrames=Math.max(peakFrames,match.frames.length);peakEvents=Math.max(peakEvents,match.events.length);
      ledger.consume(match.events);
      const index=manifest.segments.length;
      let segment;
      const advanced=await recorder.flush(async p=>{
        segment??={index,from:p.from,to:p.to,through:p.through,complete:p.complete,files:[]};
        const view=p.ownerSide===null?'public':'owner'+p.ownerSide;
        const data=gzipSync(JSON.stringify(p),{level:3});
        assert.ok(data.length<=4*1024*1024);
        await writeFile(path.join(stage,String(index).padStart(6,'0')+'-'+view+'.json.gz'),data,{flag:'wx'});
        segment.files.push({ownerSide:p.ownerSide,bytes:data.length,sha256:hash(data)});
      });
      if(advanced) manifest.segments.push(segment);
      if(match.state.time>input.duration*3+1800) throw new Error('实验录制超时');
    } while(match.state.phase!=='finished');
    manifest.complete=true;manifest.score=match.state.score;
    manifest.shotSummary=ledger.view(match.state.time).stats.map(s=>({shots:s.shots,xg:s.xg}));
    await writeFile(path.join(stage,'manifest.json'),JSON.stringify(manifest)+'\n');
    const report=await verifyReserveReplay(stage,model);
    Object.assign(report,{peakRawFrames:peakFrames,peakRawEvents:peakEvents,viewerFramesLimit:96,viewerEventsLimit:192});
    await writeFile(path.join(stage,'verification.json'),JSON.stringify(report,null,2)+'\n');
    await rename(stage,target);
    return report;
  } finally {
    if(path.dirname(stage)===parent && path.basename(stage).startsWith('.reserve-replay-')) await rm(stage,{recursive:true,force:true});
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const {values}=parseArgs({options:Object.fromEntries(['out','verify','bundle','digest','seed','duration','fixture','steps'].map(k=>[k,{type:'string'}]))});
  if(values.verify) {
    if(['out','seed','duration','fixture','steps'].some(k=>values[k]!==undefined))throw new Error('复核既有录像时只需指定录像和封存引擎包');
    const {manifest}=await openArchive(values.verify);
    const kernel=await openFriendlyKernel('v5',{bundle:values.bundle,digest:values.digest??manifest.sourceDigest});
    if(kernel.sourceDigest!==manifest.sourceDigest || !kernel.reportModel)throw new Error('录像需要原始内核和射门报告模型');
    console.log(JSON.stringify(await verifyReserveReplay(values.verify,kernel.reportModel),null,2));
  } else {
    if(!values.out) throw new Error('请指定新的回放目录 --out');
    const kernel=await openFriendlyKernel('v5',{bundle:values.bundle,digest:values.digest});
    const {snapshot,fixtures}=await sampleLeague(),index=Number(values.fixture??0);
    if(!Number.isSafeInteger(index) || index<0 || index>=fixtures.length) throw new Error('首轮对阵序号无效');
    const {input}=compileRealMatch(snapshot,{...fixtures[index],fixtureId:'reserve-replay-'+index,
      seed:values.seed??'reserve-broadcast-1',duration:Number(values.duration??5400),competition:'friendly'});
    console.log(JSON.stringify(await recordReserveFixture(kernel,input,values.out,{steps:Number(values.steps??100)}),null,2));
  }
}
