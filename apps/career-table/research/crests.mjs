import fs from 'node:fs';import {setTimeout as delay} from 'node:timers/promises';import {createHash} from 'node:crypto';
const sharp=(await import(process.env.SHARP_MODULE||'sharp')).default;
const out='../../../outputs/career-quiz/research/',dir=out+'crests/';fs.mkdirSync(dir,{recursive:true});
const list=JSON.parse(fs.readFileSync(out+'targets.json')),file=dir+'manifest.json';
const data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{};
const todo=Object.keys(list).filter(id=>!data[id]?.sha256&&(process.argv.length<3||process.argv.slice(2).includes(id)));let next=0,stop=false;
async function worker(){while(todo.length&&!stop){
 const k=todo.shift(),t=next;next=Math.max(t,Date.now())+220;await delay(Math.max(0,t-Date.now()));
 const url='https://tmssl.akamaized.net/images/wappen/big/'+k+'.png';
 try{
 const r=await fetch(url,{signal:AbortSignal.timeout(7000)});if(r.status===429)stop=true;if(!r.ok){await r.body?.cancel();throw Error('HTTP '+r.status)}
 const buf=await sharp(Buffer.from(await r.arrayBuffer())).resize(128,128,{fit:'contain',background:'#0000'}).webp({quality:92}).toBuffer();
 fs.writeFileSync(dir+k+'.webp',buf);data[k]={name:list[k],src:url,sha256:createHash('sha256').update(buf).digest('hex')};
 }catch(e){data[k]={error:e.message}}
 fs.writeFileSync(file,JSON.stringify(data));
}}
await Promise.all([worker(),worker(),worker()]);console.log('remaining',todo.length)

