import fs from 'node:fs';import {setTimeout as sleep} from 'node:timers/promises';
const read=f=>fs.existsSync(f)?fs.readFileSync(f,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
const file='national.jsonl',seen=new Set(read(file).filter(x=>!x.error).map(x=>x.id)),bio=new Map(read('biographies.jsonl').map(x=>[x.id,x])),priority=new Set(JSON.parse(fs.readFileSync('priority.json')));
const audits=new Map(JSON.parse(fs.readFileSync('../../../outputs/career-quiz/research/review.json')).map(x=>[x.id,x]));
const score=id=>{let r=audits.get(id);return !r?0:!r.tm?5:r.reasons.some(x=>x.includes('2026'))?4:r.reasons.length?2:0};
const pending=read('observations.jsonl').filter(x=>bio.get(x.id)?.dob&&!seen.has(x.id)).sort((a,b)=>score(b.id)-score(a.id));
const base='https://www.national-football-teams.com';let next=0,stop=false;
async function get(path,retry=true){
 const t=next;next=Math.max(t,Date.now())+1050;await sleep(Math.max(0,t-Date.now()));
 const res=await fetch(base+path,{signal:AbortSignal.timeout(8500),headers:{'User-Agent':'CareerTableResearch/1.0 (football quiz; yellowdogsleague.online)'}});
 if(res.status===429&&retry){const n=Number(res.headers.get('retry-after'))||65;if(n<=120){await sleep(n*1000);return get(path,false)}}if([429,403].includes(res.status))stop=true;if(!res.ok)throw Error(String(res.status));return res.text()
}
const clean=s=>s.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').trim();
async function work(){while(pending.length&&!stop){const o=pending.shift(),dob=bio.get(o.id).dob,name=o.title.split(' (')[0];const answer={id:o.id};
 try{
 const result=JSON.parse(await get('/search/suggest.json?term='+encodeURIComponent(name)));
 const items=result.groups.find(g=>g.category==='person')?.items.filter(x=>x.detail.includes(dob.slice(0,4))&&x.href.startsWith('/player/'))||[];
 if(items.length===1){
 const s=await get(items[0].href);if(s.includes('"birthDate":"'+dob+'"')){
 answer.url=base+items[0].href;answer.dob=dob;answer.rows=[];
 for(const row of s.matchAll(/<tr class="season[^"]*"[^>]*>(.*?)<\/tr>/gs)){
 const cells=Array.from(row[1].matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gs),m=>clean(m[1]));if(cells[1]&&row[1].includes('club-col'))answer.rows.push(cells.slice(0,5))
 }
 }}
 }catch(e){answer.error=e.message}
 fs.appendFileSync(file,JSON.stringify(answer)+'\n');
}}
await Promise.all([work(),work()]);console.log('remaining',pending.length)

