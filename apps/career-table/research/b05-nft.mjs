import fs from 'node:fs';import {setTimeout as delay} from 'node:timers/promises';
const read=f=>fs.readFileSync(f,'utf8'),links=JSON.parse(read('b05-nft-links.json')),bio=new Map(read('biographies.jsonl').trim().split('\n').map(JSON.parse).map(d=>[d.id,d]));
const data=fs.existsSync('b05-nft.json')?JSON.parse(read('b05-nft.json')):{};
const verified={'s4-dlc3-20260808-010':'1927-04-02','s4-dlc2-20260803-006':'1918-11-15','s4-dlc2-20260803-050':'1956-11-22'};
for(const [id,urls] of Object.entries(links)){
 if(data[id]||(!verified[id]&&process.argv.includes("--supplement")))continue;
 const dob=verified[id]||bio.get(id)?.dob;if(!dob)continue;
 for(const url of urls){
  try{
   if(!url.startsWith('https://www.national-football-teams.com/player/'))continue;
   await delay(1100);const res=await fetch(url,{signal:AbortSignal.timeout(7000)});if(!res.ok)continue;
   const s=await res.text();if(!s.includes('"birthDate":"'+dob+'"'))continue;
   const rows=[];for(const row of s.matchAll(/<tr class="season[^"]*"[^>]*>(.*?)<\/tr>/gs)){
    const cells=Array.from(row[1].matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gs),m=>m[1].replace(/<[^>]+>/g,'').trim());if(cells[1]&&row[1].includes('club-col'))rows.push(cells.slice(0,5))
   }
   if(rows.length){data[id]={url,dob,rows};break}
  }catch{}
 }
}
fs.writeFileSync('b05-nft.json',JSON.stringify(data));console.log(Object.keys(data))
