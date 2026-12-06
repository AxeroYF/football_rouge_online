import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {gzipSync,gunzipSync} from 'node:zlib';
import {Worker} from 'node:worker_threads';
import assert from 'node:assert/strict';
import {plan} from './schedule.mjs';
import {report} from './report.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
const hash=b=>createHash('sha256').update(b).digest('hex');
function options(args) {
  const opt={workers:Math.min(6,Math.max(1,os.availableParallelism()-2),Math.max(1,Math.floor(os.freemem()/1.3e9)))};
  for(let i=0;i<args.length;i++) {
    const k=args[i];
    if(['--smoke','--plan','--help'].includes(k)) opt[k.slice(2)]=true;
    else if(['--out','--workers','--candidate'].includes(k)&&args[i+1]&&!args[i+1].startsWith('--')) opt[k.slice(2)]=args[++i];
    else throw Error('无法识别的参数 '+k);
  }
  opt.workers=Number(opt.workers);
  assert(Number.isInteger(opt.workers)&&opt.workers>=1&&opt.workers<=64,'workers 范围 1 到 64');
  return opt;
}
const opt=options(process.argv.slice(2));
if(opt.help) {console.log('node run.mjs [--plan] [--smoke] [--workers 4] [--out 目录] [--candidate 独立引擎目录]');process.exit(0);}
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
for(const [name,digest] of Object.entries(manifest)) assert.equal(hash(fs.readFileSync(path.join(root,name))),digest,'文件不一致 '+name);
const study=hash(JSON.stringify(manifest));
// The original worker rejected any coach-adjusted opening controls before simulating.
// Only this audited data/engine/worker revision can read those already successful games.
const repairedInputs=hash(JSON.stringify(Object.entries(manifest).filter(([name])=>name!=='run.mjs')));
const previousStudy=repairedInputs==='54373767fd4bfb0fe4eccc29141e0d3acd598c1a640ba43617822d97a7d0c5a0'
  ?'e75f11647df39cc87353dbb4ede13de556f0e0794df689f6c7aa639bea5d852f':null;
let candidate=null, candidateId=null;
if(opt.candidate) {
  const dir=fs.realpathSync(opt.candidate);
  candidate=path.join(dir,'versus/v4/engine.js');
  assert(fs.existsSync(candidate),'候选目录应包含 versus/v4/engine.js');
  // Candidate distributions are offline copies of the included engine directory.
  const names=fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.relative(dir,path.join(e.parentPath,e.name)).split(path.sep).join('/')).sort();
  const fingerprints=Object.fromEntries(names.map(n=>[n,hash(fs.readFileSync(path.join(dir,n)))]));
  const original=Object.fromEntries(Object.entries(manifest).filter(([n])=>n.startsWith('engine/')).map(([n,h])=>[n.slice(7),h]));
  assert(Object.keys(original).every(n=>n in fingerprints),'候选目录须为完整独立引擎包');
  assert(names.some(n=>n.startsWith('versus/v4/')&&original[n]!==fingerprints[n]),'候选比赛内核与 .31 相同');
  candidateId=hash(JSON.stringify(fingerprints));
}
let jobs=plan(Boolean(candidate));
if(opt.smoke) {
  const pick=jobs.filter(j=>j.kind==='press');
  const blocks=[...new Set(pick.map(j=>j.block))].slice(0,2);
  jobs=[...jobs.slice(0,3),...pick.filter(j=>blocks.includes(j.block))];
}
console.log('比赛数 '+jobs.length+'，并发 '+opt.workers+'，其中历史重放 '+jobs.filter(j=>j.kind==='replay').length+' 场。');
if(opt.plan) process.exit(0);
const out=path.resolve(opt.out??path.join(root,opt.smoke?'results-smoke':'results'));
fs.mkdirSync(out,{recursive:true});
const outId=hash(process.platform==='win32'?fs.realpathSync(out).toLowerCase():fs.realpathSync(out)).slice(0,24);
const lock=net.createServer();
const at=process.platform==='win32'?'\\\\.\\pipe\\yffm-'+outId:path.join(os.tmpdir(),'yffm-'+outId+'.sock');
await new Promise((resolve,reject)=>lock.once('error',reject).listen(at,resolve)).catch(()=>{throw Error('无法锁定结果目录，请检查其他运行进程或目录权限 '+out);});
const workers=new Set();
const stamp=(j,id=study)=>j.version==='base'?id:id+'-'+candidateId;
const file=(j,id=study)=>path.join(out,'games',stamp(j,id),j.key+'.json.gz');
function atomic(name,bytes) {
  fs.mkdirSync(path.dirname(name),{recursive:true});
  const tmp=name+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,bytes);
  fs.renameSync(tmp,name);
}
const summaries=[], calibration=[];
function record(result) {
  summaries.push(result.summary);
  if(result.summary.job.kind==='replay') {
    const {shots,goals,people}=result.data;
    const {group,original}=result.summary.job;
    calibration.push({group,original,shots,goals,people});
  }
}
try {
  const pending=[];
  for(const j of jobs) {
    const source=fs.existsSync(file(j))?study:previousStudy;
    if(!source||!fs.existsSync(file(j,source))) {pending.push(j);continue;}
    let saved;
    try {saved=JSON.parse(gunzipSync(fs.readFileSync(file(j,source))));}
    catch(e) {throw Error('无法读取单场断点 '+file(j,source),{cause:e});}
    assert.equal(saved.stamp,stamp(j,source));
    assert.deepEqual(saved.summary.job,j,'断点与赛程不符 '+j.key);
    record(saved);
  }
  const start=Date.now(),old=summaries.length;
  console.log('已有 '+old+' 场，剩余 '+pending.length+' 场。结果目录 '+out);
  let next=0, last=start;
  function dispatch() {
    return new Promise((resolve,reject)=>{
      const w=new Worker(new URL('worker.mjs',import.meta.url),{workerData:{candidate}});
      workers.add(w);
      let j;
      w.once('error',reject);
      w.once('exit',code=>{if(code!==0&&j)reject(Error('工作线程退出 '+code));});
      function send() {
        j=pending[next++];
        if(!j) {resolve();return;}
        w.postMessage(j);
      }
      w.on('message',res=>{
        try {
          if(res.error) throw Error(j.key+' '+res.error);
          assert.deepEqual(res.summary.job,j);
          atomic(file(j),gzipSync(JSON.stringify({stamp:stamp(j),...res}),{level:1}));
          record(res);
          const done=summaries.length,now=Date.now();
          if(done-old===1||now-last>=15000||done===jobs.length) {
            console.log(done+'/'+jobs.length+'，按本次吞吐估计剩余 '+Math.ceil((now-start)*(jobs.length-done)/(done-old)/60000)+' 分钟');
            last=now;
          }
          send();
        } catch(e) {reject(e);}
      });
      send();
    });
  }
  await Promise.all(Array.from({length:Math.min(opt.workers,pending.length)},dispatch));
  const r=report(summaries,calibration,{study,candidateId,smoke:Boolean(opt.smoke),expected:jobs.length});
  const name=(opt.smoke?'smoke':'balance')+(candidateId?'-'+candidateId.slice(0,10):'');
  atomic(path.join(out,name+'.json'),JSON.stringify(r.data,null,2));
  atomic(path.join(out,name+'.md'),r.markdown);
  console.log('报告已写入 '+path.join(out,name+'.md'));
} finally {
  await Promise.all([...workers].map(w=>w.terminate()));
  lock.close();
}
