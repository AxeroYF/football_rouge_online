import fs from 'node:fs';
import assert from 'node:assert/strict';
import {CLUB_BADGES} from '../../../versus/cosmetic-items.js';
const read=f=>fs.readFileSync(new URL(f,import.meta.url),'utf8'),lines=f=>read(f).trim().split(/\r?\n/),json=f=>JSON.parse(read(f)),records=f=>new Map(lines(f+'.jsonl').map(JSON.parse).map(x=>[x.id,x]));
const cards=json('cards.json'),obs=records('observations'),tm=records('transfers'),perf=records('appearances'),refs=json('references.json'),zhClubs=fs.existsSync(new URL('club-names-zh.json',import.meta.url))?json('club-names-zh.json'):{},curatedAliases=fs.existsSync(new URL('aliases-curated.json',import.meta.url))?json('aliases-curated.json'):{};
function localizeStep(s){
 const zh=zhClubs[s.badge];if(!zh||s.id==='cast')return s;
 if(s.type==='reserve'){const level=s.level||(s.name.includes('C 队')||/\b(C|III)\b/.test(s.name)?'C':'B');return {...s,name:zh+' '+level+' 队'}}
 return {...s,name:zh};
}
const badge={rm:'real-madrid',mu:'manchester-united',sp:'sporting-cp',ju:'juventus',ns:'al-nassr',do:'borussia-dortmund',in:'inter-milan',ps:'paris-saint-germain',lev:'bayer-leverkusen',ba:'barcelona',mi:'inter-miami',pe:'penarol',de:'deportivo',pr:'preston',la:'la-galaxy',ac:'ac-milan',at:'atletico-madrid',ch:'chelsea',by:'bayern-munich',po:'porto',ro:'as-roma',li:'liverpool',mc:'manchester-city',be:'benfica',se:'sevilla',wh:'west-ham-united',ar:'arsenal',forest:'nottingham-forest',newcastle:'newcastle-united',bilbao:'athletic-club',mar:'marseille',villa:'aston-villa',fen:'fenerbahce',red:'red-star-belgrade',laz:'lazio'};
const names={...Object.fromEntries(CLUB_BADGES.map(b=>[b.clubId,b.clubName])),'al-nassr':'利雅得胜利','inter-miami':'迈阿密国际',penarol:'佩纳罗尔',deportivo:'拉科鲁尼亚',preston:'普雷斯顿','la-galaxy':'洛杉矶银河',genk:'亨克',parma:'帕尔马',schalke:'沙尔克04',karlsruhe:'卡尔斯鲁厄',internacional:'巴西国际',stuttgart:'斯图加特',monterrey:'蒙特雷',birmingham:'伯明翰城',santos:'桑托斯','al-hilal':'利雅得新月','al-sadd':'萨德',fiorentina:'佛罗伦萨',espanyol:'西班牙人'};
const shorten={cast:'rm:B',spb:'sp:B',bb:'ba:B',bc:'ba:C'};
const en={'al-sadd':'Al Sadd',rm:'Real Madrid',mu:'Manchester United',sp:'Sporting CP',ju:'Juventus',ns:'Al-Nassr',do:'Borussia Dortmund',in:'Inter Milan',ps:'Paris Saint-Germain',lev:'Bayer Leverkusen',ba:'Barcelona',mi:'Inter Miami',pe:'Peñarol',de:'Deportivo La Coruña',pr:'Preston North End',la:'LA Galaxy',ac:'AC Milan',at:'Atlético Madrid',ch:'Chelsea',by:'Bayern Munich',po:'Porto',ro:'Roma',li:'Liverpool',mc:'Manchester City',be:'Benfica',se:'Sevilla',wh:'West Ham United',ar:'Arsenal',forest:'Nottingham Forest',newcastle:'Newcastle United',bilbao:'Athletic Bilbao',mar:'Marseille',villa:'Aston Villa',fen:'Fenerbahçe',red:'Red Star Belgrade',laz:'Lazio',karlsruhe:'Karlsruher SC',stuttgart:'VfB Stuttgart',schalke:'Schalke 04',birmingham:'Birmingham City'};
const norm=s=>s.toLowerCase().replace(/→|\(loan\)/g,'').trim().replace(/^milan$/,'ac milan').replace(/ ii$/,' b').replace('sevilla atlético','sevilla b').replace('bilbao athletic','athletic bilbao b');
function step(raw,i){
 const loan=raw.endsWith('*'),[id,level]=(shorten[raw]||raw.replace('*','')).split(':');
 const key=badge[id]||id;assert(names[key],key);
 const name=({'rm:B':'皇马卡斯蒂亚','se:B':'塞维利亚竞技','valencia:B':'瓦伦西亚梅斯塔利亚'})[id+':'+level]||names[key]+(level?' '+level+' 队':'');
 return {id:raw==='cast'?'cast':key+(level?'-'+level:''),name,badge:key,type:i===0?'youth':level?'reserve':loan?'loan':'first',comparison:norm((en[id]||id)+(level?' '+level:''))};
}
const bank=[],proof={},used=new Set();
const priorDob={'s4-retired-paolo-maldini':'1968-06-26'};
for(const l of lines('decisions.txt')){
 const [title,portrait,path,extra,ref,note]=l.split('|');
 const matches=[...obs.values()].filter(x=>x.title===title);assert.equal(matches.length,1,title);
 const o=matches[0],id=o.id,c=cards.find(x=>x.cardId===id),t=tm.get(id),p=perf.get(id);
 assert(t&&p&&t.tm===p.tm&&!used.has(t.tm),title+' needs independent identity');used.add(t.tm);
 const steps=path.split(' ').map(step),source=[o.rows.filter(r=>r.phase==='youth').at(-1),...o.rows.filter(r=>r.phase==='senior')];
 const key=r=>r.comparison+'|'+(r.type==='youth'?'y':r.type==='loan'?'l':'s');
 const have=new Set(steps.map(key)),want=new Set(source.map(r=>norm(r.club)+'|'+(r.phase==='youth'?'y':r.loan?'l':'s')));
 const order=source.map(r=>norm(r.club)+'|'+(r.phase==='youth'?'y':r.loan?'l':'s'));
 // Explicit reorderings and second spells collapsed by the summary's contract ranges.
 const idx=({'Federico Valverde':[0,1,2,4,3],'Thibaut Courtois':[0,1,3,2,4],'David Beckham':[0,1,2,1,3,4,5,4,6,4,7],'Toni Kroos':[0,1,2,3,2,4]})[title];
 assert.deepEqual(steps.map(key),idx?idx.map(i=>order[i]):order,title+' order');
 assert.deepEqual(have,want,title+' clubs mismatch '+[...want]);
 const art=portrait?portrait.replace('A/','A_profile/webp/').replace('S/','legendary_profile/webp/')+'.webp':null;
 if(art)assert(fs.existsSync(new URL('../../../'+art,import.meta.url)),art);
 for(const s of steps){delete s.comparison;assert(['../badges/','../../../versus/public/assets/club-badges/'].some(dir=>fs.existsSync(new URL(dir+s.badge+'.webp',import.meta.url))),s.badge)}
 const urls=ref?ref.split(',').map(k=>{assert(refs[k]);return refs[k]}):[];
 const person=title.replace(/ \(.*$/,'');
 bank.push({name:c.displayName,id,grade:c.grade,role:c.role,art,aliases:[...new Set([c.displayName,c.sourceName,person,...extra.split(',')].filter(Boolean))],steps,status:'reviewed'});
 proof[id]={title,reviewed:'2026-12-05',...(priorDob[id]?{dob:priorDob[id]}:{}),wiki:o.revision?'https://en.wikipedia.org/w/index.php?oldid='+o.revision:o.url,tm:t.tm,additional:urls,note};
}
const batch=json('batch.json'),audit=new Map(json('batch-audit.json').map(d=>[d.id,d])),approvals=json('approvals.json');
assert.equal(audit.size+bank.length,cards.length);
assert.deepEqual(new Set(batch.bank.map(q=>q.id)),new Set([...audit.values()].filter(d=>!d.reasons.length).map(d=>d.id)));
for(const q of batch.bank){
 const d=audit.get(q.id),p=batch.proof[q.id],identity=p.tm||p.nft||p.identitySource;
 assert(identity&&!used.has(identity)&&!proof[q.id]&&d.fingerprint&&approvals[q.id]===d.fingerprint&&p.fingerprint===d.fingerprint);
 assert.equal(q.scope||'standard',d.scope);assert.equal(q.name,d.name);assert.deepEqual(q.steps.map(s=>[s.type,s.badge,s.loan]),d.route.map(s=>[s.type,s.badge,s.loan]));
 for(const s of q.steps)assert(['../badges/','../../../versus/public/assets/club-badges/'].some(dir=>fs.existsSync(new URL(dir+s.badge+'.webp',import.meta.url))),s.badge);
 q.steps=q.steps.map(localizeStep);
 bank.push(q);proof[q.id]=p;used.add(identity);
}
import { primaryRole } from '../card-catalog.js';
for (const q of bank) {
 const role = primaryRole(q.id);
 assert(role, 'Missing primary role in exported effective YFFM catalog: ' + q.id);
 q.role = role;
}
const normAlias = s => String(s).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const bankIds = new Set(bank.map(q => q.id));
for (const id of Object.keys(curatedAliases)) assert(bankIds.has(id), 'Orphan curated alias ID: ' + id);
const allowedHomonyms = new Set(['埃德松', 'ederson', '米林科维奇', 'savio']);
const aliasOwners = new Map();
for (const q of bank) {
 const seen = new Set();
 const merged = [];
 for (const a of [...q.aliases, ...(curatedAliases[q.id] || [])]) {
  const k = normAlias(a);
  if (!k || seen.has(k)) continue;
  seen.add(k);
  merged.push(a);
  if (!aliasOwners.has(k)) aliasOwners.set(k, new Set());
  aliasOwners.get(k).add(q.id);
 }
 q.aliases = merged;
}
for (const [k, ids] of aliasOwners) {
 if (ids.size > 1 && !allowedHomonyms.has(k)) {
  throw Error(`Alias collision "${k}": ${[...ids].join(', ')}`);
 }
}
// Keep the symmetric birth-year hints on the two Milan careers reviewed in B01.
const yearHints = new Set(['s4-retired-paolo-maldini','s4-retired-franco-baresi']);
const visible=q=>q.steps.map(s=>s.badge+'/'+s.type+'/'+(s.level==='C'||s.name.includes('C 队')?'C':'')+'/'+(s.type!=='loan'&&s.loan?'租':'')).join(' ');
for(const group of Object.values(Object.groupBy(bank,visible)))if(group.length>1){
 const needYear=group.some(q=>yearHints.has(q.id))||new Set(group.map(q=>q.role)).size!==group.length;
 for(const q of group){const year=proof[q.id].dob?.slice(0,4)||records('biographies').get(q.id)?.dob?.slice(0,4);if(needYear)assert(/^\d{4}$/.test(year),q.id+' missing birth year');q.hint='位置 '+q.role+(needYear&&year?' · '+year+' 年生':'')}
 assert.equal(new Set(group.map(q=>q.hint)).size,group.length);
}
const queue=cards.map(c=>{const id=c.cardId,o=obs.get(id);return {id,name:c.displayName,grade:c.grade,title:audit.get(id)?.title||o?.title||null,status:proof[id]?'reviewed':'withheld',reasons:audit.get(id)?.reasons||[],secondCandidate:tm.get(id)?.tm||null}});
for(const [f,v] of [['../released.json',bank],['evidence.json',proof],['queue.json',queue]])fs.writeFileSync(new URL(f,import.meta.url),JSON.stringify(v,null,1)+'\n');
console.log(bank.length);


