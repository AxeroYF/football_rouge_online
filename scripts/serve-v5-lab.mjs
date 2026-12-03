import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {dependencyHashes} from './v4-source-hashes.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const prefix = 'versus/v5/lab/';
const types = {'.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json'};

export async function startV5Lab({port=4315}={}) {
  const entries = ['index.html','style.css','app.js','simulation-worker.js'].map(name=>path.join(root,prefix,name));
  const assets = new Map(Object.keys(dependencyHashes(entries,root)).map(file=>['/'+file,path.join(root,file)]));
  assets.set('/',path.join(root,prefix,'index.html'));
  const server = http.createServer(async (req,res) => {
    if (!['HEAD','GET'].includes(req.method)) {res.writeHead(405);res.end();return;}
    try {
      const file = assets.get(new URL(req.url,'http://localhost').pathname);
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
  console.log('V5 空间实验室 '+(await startV5Lab({port})).url);
}
