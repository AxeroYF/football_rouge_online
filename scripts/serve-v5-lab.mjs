import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {dependencyHashes} from './v4-source-hashes.mjs';
import {randomBytes} from 'node:crypto';
import {openArchive} from '../versus/v4-stream/archive.js';
import {createStreamService} from '../versus/v4-stream/http-service.js';

const root = fileURLToPath(new URL('../',import.meta.url));
const prefix = 'versus/v5/lab/';
const types = {'.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json'};

async function mountRecording(directory) {
  const archive=await openArchive(path.resolve(directory));
  const {matchId,engineVersion,sourceDigest,reportModelId,complete}=archive.manifest;
  if(!complete || !engineVersion?.startsWith('5.') || !/^[a-f0-9]{64}$/.test(sourceDigest) || !/^[a-f0-9]{64}$/.test(reportModelId)) {
    throw new Error('请选择已完成的 V5 实验录像目录');
  }
  archive.publishUntil(archive.producedThrough);
  const identities=new Map();
  const sessions=Object.fromEntries(['spectator','home','away'].map((role,index)=>{
    const token=randomBytes(24).toString('hex');
    identities.set(token,{subject:'reserve-lab-'+role,ownerSide:index===0?null:index-1});
    return [role,token];
  }));
  const service=createStreamService({requestsPerMinute:600,authorize:req=>{
    const header=req.headers.authorization??'';
    return header.startsWith('Bearer ')?identities.get(header.slice(7)):null;
  }});
  service.register(matchId,archive);
  return {service,info:{matchId,engineVersion,sourceDigest,reportModelId,sessions}};
}

export async function startV5Lab({port=4315,archiveDirectory}={}) {
  const recording=archiveDirectory?await mountRecording(archiveDirectory):null;
  const names=recording?['archive.html','archive-app.js','style.css']:['index.html','style.css','app.js','simulation-worker.js'];
  const entries = names.map(name=>path.join(root,prefix,name));
  const assets = new Map(Object.keys(dependencyHashes(entries,root)).map(file=>['/'+file,path.join(root,file)]));
  assets.set('/',entries[0]);
  const server = http.createServer(async (req,res) => {
    if (!['HEAD','GET'].includes(req.method)) {res.writeHead(405);res.end();return;}
    try {
      const route=new URL(req.url,'http://localhost').pathname;
      if(recording && route==='/recording') {
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(req.method==='HEAD'?undefined:JSON.stringify(recording.info));
        return;
      }
      if(recording && route.startsWith('/v4/matches/') && await recording.service.handle(req,res))return;
      const file = assets.get(route);
      if (!file) {res.writeHead(404);res.end();return;}
      const body = await readFile(file);
      res.writeHead(200,{'Content-Type':types[path.extname(file)]+'; charset=utf-8',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'"});
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {res.writeHead(404);res.end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  return {url:'http://127.0.0.1:'+server.address().port, stop:()=>new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()))};
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.argv.find(arg=>arg.startsWith('--port='))?.slice(7) ?? 4315);
  const archiveDirectory=process.argv.find(arg=>arg.startsWith('--archive='))?.slice(10);
  console.log((archiveDirectory?'V5 整场录像 ':'V5 空间实验室 ')+(await startV5Lab({port,archiveDirectory})).url);
}
