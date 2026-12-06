import fs from 'node:fs';import {setTimeout as sleep} from 'node:timers/promises';
const read=f=>fs.existsSync(f)?fs.readFileSync(f,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
const file='opta.jsonl',seen=new Set(read(file).map(x=>x.id)),base='https://theanalyst.com/';
const tidy=s=>s.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&#8211;|&ndash;/g,'–').replace(/\s+/g,' ').trim();
const norm=s=>s.toLowerCase().replace(/ø/g,'o').replace(/ł/g,'l').replace(/ı/g,'i').normalize('NFKD').replace(/[^a-z0-9]/g,'');
let next=0,stop=false;
async function get(url){const t=next;next=Math.max(t,Date.now())+520;await sleep(Math.max(0,t-Date.now()));try{const r=await fetch(url,{signal:AbortSignal.timeout(12000),headers:{'User-Agent':'CareerTableResearch/1.0 (football quiz; yellowdogsleague.online)'}});if(r.status===429||r.status===403)stop=true;return r.ok?await r.text():''}catch{return ''}}
const sites=Array.from((await get(base+'sitemap_index.xml')).matchAll(/<loc>(https:\/\/theanalyst.com\/players-sitemap\d*.xml)/g),m=>m[1]);
const map=new Map();
async function site(){while(sites.length&&!stop){const xml=await get(sites.shift());for(let m of xml.matchAll(/<loc>(https:\/\/theanalyst.com\/players\/\d+\/([a-z0-9-]+))/g)){const n=norm(m[2]);if(!map.has(n))map.set(n,new Set());map.get(n).add(m[1]+'/career')}}}
await Promise.all([site(),site(),site()]);console.log('indexed',map.size);
const links=JSON.parse(fs.readFileSync('opta-links.json')),cards=new Map(JSON.parse(fs.readFileSync('cards.json')).map(x=>[x.cardId,x])),ids=new Set(JSON.parse(fs.readFileSync('../../../outputs/career-quiz/research/review.json')).map(x=>x.id));
const q=read('observations.jsonl').filter(x=>!seen.has(x.id)&&ids.has(x.id)).sort((a,b)=>Number(!!links[b.title])-Number(!!links[a.title]));
async function work(){while(q.length&&!stop){
 const o=q.shift();const name=o.title?.split(' (')[0];if(!name)continue;let url;
 for(const n of [name,cards.get(o.id)?.sourceName||'']){const options=map.get(norm(n));if(options?.size===1){url=[...options][0];break}}
 if(!url&&norm(links[name]?.split('/').at(-2)||'')===norm(name))url=links[name];
 if(!url)continue;const html=await get(url);const rows=[];
 for(const tr of html.matchAll(/<tr[^>]*class="[^"]*career-history__row--team[^"]*"[^>]*>(.*?)<\/tr>/gs)){
 const cells=Array.from(tr[1].matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gs),m=>tidy(m[1]));
 if(cells.length>=3)rows.push(cells.slice(0,3))
 }
 if(rows.length)fs.appendFileSync(file,JSON.stringify({id:o.id,url,rows:[...new Set(rows.map(x=>JSON.stringify(x)))].map(s=>JSON.parse(s))})+'\n');
}}
await Promise.all([work(),work(),work(),work()]);console.log('remaining',q.length);

