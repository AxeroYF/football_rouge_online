import fs from 'node:fs';import {setTimeout as sleep} from 'node:timers/promises';
const read=f=>fs.existsSync(f)?fs.readFileSync(f,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[];
const prior=new Set(fs.readFileSync('decisions.txt','utf8').trim().split('\n').map(s=>s.split('|')[0]));
const dest='biographies.jsonl',seen=new Set(read(dest).map(x=>x.id)),queue=read('observations.jsonl').filter(p=>p.url&&!prior.has(p.title)&&!seen.has(p.id));
const clean=s=>s.replace(/<style\b[^>]*>[\s\S]*?<\/style>|<sup\b[^>]*>[\s\S]*?<\/sup>/gi,'').replace(/<[^>]+>/g,'').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim();
let next=0,stop=false,blocks=0;
async function get(url){
 const at=next;next=Math.max(Date.now(),at)+430;await sleep(Math.max(0,at-Date.now()));
 try{const r=await fetch(url,{signal:AbortSignal.timeout(12000),headers:{'User-Agent':'CareerTableResearch/1.0 (football quiz; yellowdogsleague.online)'}});if(r.ok){blocks=0;return await r.text()}
 if(r.status===429){if(++blocks>=4||r.headers.has('retry-after'))stop=true;else next+=2000}await r.body?.cancel()
 }catch{}return ''
}
function german(s){
 const start=s.search(/>(Junioren|Herren)<\/th>/i);if(start<0)return [];
 const block=s.slice(s.lastIndexOf('<tr',start),s.indexOf('</table>',start));const rows=[];let phase='';
 for(const m of block.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
 const cells=[...m[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(a=>clean(a[1]));
 if(cells.length===1){phase=({Junioren:'youth',Herren:'senior'})[cells[0]];continue}
 if(!phase||!cells[1]||cells[0]==='Jahre')continue;
 rows.push({phase,year:cells[0],club:cells[1],loan:/→|Leihe|Leih/i.test(cells[1]),apps:cells[2]||''});
 }return rows
}
const tm=s=>[...new Set([...s.matchAll(/transfermarkt\.[a-z.]+\/[^"<> ]*?profil\/spieler\/(\d+)/g)].map(x=>x[1]))];
async function work(){while(queue.length&&!stop){const p=queue.shift(),s=await get(p.url);
 const dob=s.match(/class="bday"[^>]*>(\d{4}-\d\d-\d\d)/)?.[1]||null;
 const lang=s.match(/href="(https:\/\/de\.wikipedia\.org\/wiki\/[^"]+)"[^>]*(?:hreflang="de"|lang="de")/)?.[1]||s.match(/href="(https:\/\/de\.wikipedia\.org\/wiki\/[^"]+)"[^>]*title="[^"]*Deutsch/)?.[1];
 const de=lang||'https://de.wikipedia.org/wiki/'+encodeURIComponent((p.title||'').replace(/ \(.*/,'').replaceAll(' ','_'));
 const ds=await get(de);const rev=ds.match(/"wgRevisionId":(\d+)|Special:Redirect\/revision\/(\d+)/)?.slice(1).find(Boolean);
 const rec={id:p.id,dob,tm:tm(s),de,linked:!!lang,revision:rev,deTM:tm(ds),rows:german(ds)};
 fs.appendFileSync(dest,JSON.stringify(rec)+'\n')
}}
await Promise.all([work(),work(),work()]);console.log('remaining',queue.length);

