// Collect factual rows only. No automated promotion to released questions.
import fs from 'node:fs';import {setTimeout as sleep} from 'node:timers/promises';
const names={'库尔图瓦':'Thibaut Courtois','贝肯鲍尔':'Franz Beckenbauer','齐达内':'Zinedine Zidane','罗纳尔迪尼奥':'Ronaldinho','克罗斯':'Toni Kroos','贝克汉姆':'David Beckham','莫德里奇':'Luka Modrić','贝利':'Pelé','马拉多纳':'Diego Maradona','大罗':'Ronaldo (Brazilian footballer)','梅西':'Lionel Messi','C罗':'Cristiano Ronaldo','姆巴佩':'Kylian Mbappé','哈兰德':'Erling Haaland','范志毅':'Fan Zhiyi','孙继海':'Sun Jihai','杨晨':'Yang Chen (footballer, born 1974)','宿茂臻':'Su Maozhen','李玮锋':'Li Weifeng','郑智':'Zheng Zhi','武磊':'Wu Lei','张琳芃':'Zhang Linpeng','艾克森':'Elkeson'};
const special={Alisson:'Alisson Becker',Ederson:'Ederson (footballer, born 1993)',Gabriel:'Gabriel Magalhães',Bremer:'Gleison Bremer',Carvajal:'Dani Carvajal',Vivian:'Dani Vivian',Balde:'Alejandro Balde',Murillo:'Murillo (footballer, born 2002)',Ibañez:'Roger Ibañez',Gayà:'José Gayà',Marcelo:'Marcelo (footballer, born 1988)',Maicon:'Maicon (footballer, born 1981)',Pepe:'Pepe (footballer, born 1983)',Rodri:'Rodri (footballer)',Sancet:'Oihan Sancet',Grimaldo:'Alejandro Grimaldo',Gavi:'Gavi (footballer)',Palhinha:'João Palhinha',Zubimendi:'Martín Zubimendi',Trincão:'Francisco Trincão',Pedro:'Pedro (footballer, born 1987)',Didi:'Didi (footballer, born 1928)',Chalana:'Fernando Chalana',Guti:'Guti (footballer)',Ayoze:'Ayoze Pérez',Oyarzabal:'Mikel Oyarzabal',Morata:'Álvaro Morata',Antony:'Antony (footballer, born 2000)',Adriano:'Adriano (footballer, born 1982)','Neymar Jr':'Neymar','Júlio César':'Júlio César (footballer, born 1979)'};
Object.assign(special,JSON.parse(fs.readFileSync(new URL('./disambiguation.json',import.meta.url))));
const inventory=JSON.parse(fs.readFileSync(new URL('./cards.json',import.meta.url)));
const corrected=process.argv.includes('--b05')?{'s4-fc26-261865':'Miguel Gutiérrez (footballer, born 2001)','s4-dlc2-20260803-050':'Fernando Gomes (Portuguese footballer)'}:null;
const file=new URL(corrected?'./b05-observations.jsonl':'./observations.jsonl',import.meta.url);
const seen=new Map((fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[]).map(x=>[x.id,x]));
const clean=s=>s.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi,'').replace(/<[^>]*>/g,'').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/\s+/g,' ').trim();
function parse(s){
 const box=s.match(/<table[^>]*class="[^"]*infobox[^"]*"[^>]*>([\s\S]*?)<\/table>/i)?.[1]||'';
 const rows=[];let phase='',position='';
 for(const m of box.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
 const cells=[...m[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(x=>x[1]);const [year='',club='',apps]=cells.map(clean);
 if(/^Position/i.test(year))position=club;
 if(cells.length===1){phase=/youth career/i.test(year)?'youth':/senior career/i.test(year)?'senior':'';continue}
 if(!phase||!club||year==='Years'||/total/i.test(year))continue;
 const title=cells[1]?.match(/<a\b[^>]*title="([^"]+)"/)?.[1]||null;
 rows.push({phase,year,club,article:title,loan:/loan|→/i.test(club),...(apps?{leagueApps:apps}:{})});
 }
 return {title:clean(s.match(/<title>([^<]*)/)?.[1]||'').replace(/ - Wikipedia$/,''),revision:s.match(/"wgRevisionId":(\d+)|Special:Redirect\/revision\/(\d+)/)?.slice(1).find(Boolean)||null,rows};
}
const priority=['C罗','梅西','贝克汉姆','阿什拉夫','巴尔韦德'];
const items=inventory.filter(c=>!corrected||corrected[c.cardId]).filter(c=>seen.get(c.cardId)?.status!=='single-source').sort((a,b)=>Number(priority.includes(b.displayName))-Number(priority.includes(a.displayName)));
let next=0,blocked=0,halt=false;
async function worker(){while(items.length&&!halt){
 const c=items.shift(),name=corrected?.[c.cardId]||names[c.displayName]||special[c.sourceName]||c.sourceName;
 let rec={id:c.cardId,date:new Date().toISOString().slice(0,10),status:'identity-needed'};
 if(name&&!['legend-messi-rat','cn-103'].includes(c.cardId)){
 const at=next;next=Math.max(Date.now(),next)+520;await sleep(Math.max(0,at-Date.now()));
 rec.url='https://en.wikipedia.org/wiki/'+encodeURIComponent(name.replaceAll(' ','_'));
 try{const res=await fetch(rec.url,{headers:{'User-Agent':'CareerTableResearch/1.0 (football quiz; yellowdogsleague.online)'},signal:AbortSignal.timeout(12000)});
 if(res.ok){blocked=0;Object.assign(rec,parse(await res.text()));if(rec.rows.some(x=>x.phase==='senior'))rec.status='single-source'}
 else{rec.status='http-'+res.status;await res.body?.cancel();if(res.status===429){blocked++;const wait=Number(res.headers.get('retry-after'));if(wait>0||blocked>=5)halt=true;else next+=1800}}
 }catch{rec.status='request-failed'}
 }
 fs.appendFileSync(file,JSON.stringify(rec)+'\n');
}}
await Promise.all([worker(),worker()]);console.log('remaining',items.length);


