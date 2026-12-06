import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createHash} from 'node:crypto';
import {bank,matches} from '../bank.js';import {makeServer} from '../server.js';import {room,join,act,view} from '../engine.js';
const json=n=>JSON.parse(fs.readFileSync(new URL(n,import.meta.url)));
test('release and complete queue correspond exactly to reviewed decisions, identities and hints',()=>{
 const queue=json('queue.json'),proof=json('evidence.json');
 assert.deepEqual(queue.map(x=>x.id),json('cards.json').map(c=>c.cardId));
 assert.deepEqual(new Set(queue.filter(c=>c.status==='reviewed').map(x=>x.id)),new Set(bank.map(x=>x.id)));
 const shapes=new Set(),people=new Set();
 const byRoute=new Map();
 for(const q of bank){
 const p=proof[q.id];const key=p.tm||p.nft||p.identitySource;assert(p.note&&p.wiki&&key);assert(!people.has(key));people.add(key);assert(matches(q,q.name));
 const routeKey=q.steps.map(x=>x.badge+' '+x.type+(x.type==='reserve'?x.name:'')).join('/');
 const shape=routeKey+(q.hint||'');assert(!shapes.has(shape));shapes.add(shape);
 (byRoute.get(routeKey)||byRoute.set(routeKey,[]).get(routeKey)).push(q);
 }
 for(const group of byRoute.values())if(group.length>1){
 const needYear=new Set(group.map(q=>q.role)).size!==group.length;
 for(const q of group){assert(q.hint,q.name+' needs hint');if(needYear)assert.match(q.hint,/\d{4}\s*年生/,q.name+' needs symmetric birth-year hint')}
 }
});
test('priority and remainder partitioned exactly, uncertain IDs never released',()=>{
 const a=json('batch-audit.json'),held=json('withheld.json'),first=json('priority.json'),ap=json('approvals.json');
 assert.equal(first.length,41);assert.equal(a.length,524);assert.equal(new Set(a.map(x=>x.id)).size,524);
 assert.deepEqual(new Set(a.slice(0,41).map(x=>x.id)),new Set(first));
 assert.deepEqual(a.filter(x=>x.reasons.length).map(x=>[x.id,x.reasons]),held.map(x=>[x.id,x.reasons]));
 assert.equal(bank.length+held.length,567);
 const ids=new Set(bank.map(q=>q.id));
 for(const d of a){
   assert.equal(ids.has(d.id),!d.reasons.length,d.name);
   if(ids.has(d.id)){
    assert.equal(ap[d.id],d.fingerprint);
    const fp=createHash('sha256').update(JSON.stringify([d.id,d.tm,d.dob,d.route.map(s=>[s.tmClub,s.type,s.loan,s.year,s.badge])])).digest('hex');
    assert.equal(d.fingerprint,fp);
   }
 }
});
test('early C team, direct promotion, first team before reserves, back-to-back loans',()=>{
 const by=name=>bank.find(q=>matches(q,name)).steps;
 assert.deepEqual(by('Nacho').slice(1,3).map(s=>s.level),['C','B']);
 assert.deepEqual(by('Willian Pacho').slice(0,4).map(s=>s.badge),['tm-19309','tm-19309','tm-62074','tm-19309']);
 assert.equal(by('Maicon').filter(s=>s.badge==='tm-7178').length,1);
 assert.equal(by('Juan Mata')[1].id,'cast');
 assert.deepEqual(by('布教授').slice(1,3).map(s=>s.level),['C','B']);
 assert.deepEqual(by('Yamal').map(s=>s.type),['youth','first','reserve','first']);
 assert.deepEqual(by('丁丁').slice(0,5).map(s=>s.type),['youth','first','loan','loan','first']);
 assert.equal(by('丁丁')[4].badge,'chelsea');
 assert.deepEqual(by('Pedri').map(s=>s.type),['youth','first','loan','first']);
 assert.deepEqual(by('Marcos Llorente').map(s=>s.type),['youth','reserve','first','loan','first','first']);
 assert.equal(by('Marc Cucurella')[2].type,'first');
 for(const q of bank)for(const a of q.aliases)assert(matches(q,a));
});
test('selected careers expose scope and preserve confirmed order, omissions stay private',()=>{
 const audit=new Map(json('batch-audit.json').map(d=>[d.id,d]));
 const by=name=>bank.find(q=>matches(q,name));
 const th=by('老图拉姆');assert.equal(th.scope,'highlights');
 assert.deepEqual(th.steps.map(s=>s.badge),['monaco','parma','juventus','barcelona']);
 assert(th.steps.every(s=>s.type==='first'));
 assert.equal(by('Guti').scope,undefined);assert.equal(by('Guti').steps[1].level,'C');
 assert.deepEqual(by('Wu Lei').steps.map(x=>x.badge),['tm-27190','espanyol','tm-27190']);
 assert.notEqual(by('大罗').id,by('CR7').id);assert(!matches(by('CR7'),'大罗'));
 for(const q of bank.filter(q=>q.scope==='highlights')){
  const d=audit.get(q.id);assert(d.priorIssues.length);assert.deepEqual(q.steps.map(s=>s.badge),d.route.map(s=>s.badge));
  assert(new Set(q.steps.map(s=>s.badge)).size>=2);
  const r=room('TEST');join(r,'a');r.q=q;r.phase='play';r.end=1000;const v=view(r,0,10);
  assert.equal(v.scope,'highlights');assert.equal(v.answer,null);assert(!('priorIssues' in v||'omitted' in v));
 }
});
test('loan returns, non-playing contract years and reserve teams',()=>{
 const by=name=>bank.find(x=>matches(x,name)).steps;
 assert.deepEqual(by('Beckham').map(x=>x.badge),['manchester-united','manchester-united','preston','manchester-united','real-madrid','la-galaxy','ac-milan','la-galaxy','ac-milan','la-galaxy','paris-saint-germain']);
 assert.equal(by('Valverde').at(-2).badge,'deportivo');assert.equal(by('Valverde').at(-1).type,'first');
 assert.equal(by('Courtois')[2].type,'loan');assert.equal(by('CR7')[1].type,'reserve');assert.equal(by('CR7').filter(x=>x.badge==='manchester-united').length,2);
});
test('each reviewed question can be judged and revealed, draws vary',()=>{
 const draws=new Set();
 for(const q of bank){
 const r=room('test');for(const i of [0,1]){join(r,'player',i);act(r,i,{action:'ready',game:0},1000)}
 assert.equal(r.deck.length,5);draws.add(r.deck.map(p=>p.id).sort().join());r.q=q;
 const v=view(r,1,1100);assert.equal(v.answer,null);assert.equal(v.hint,q.hint);
 act(r,0,{action:'guess',text:q.name,game:1,round:1},1200);
 assert.equal(view(r,0,1300).answer.id,q.id);
 assert.equal(view(r,1,1300).phase,'reveal');
 }assert(draws.size>1)
});
test('HTTP badges (including six original gaps), frames, portraits, and private evidence',async()=>{
 const s=makeServer(':memory:','');await new Promise(r=>s.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+s.address().port;
 try{const manifest=json('../badges/index.json');
 for(const id of new Set(bank.flatMap(x=>x.steps.map(s=>s.badge)))){
 const res=await fetch(url+'/badge/'+id);assert.equal(res.status,200,id);const buf=Buffer.from(await res.arrayBuffer());assert.equal(buf.toString('ascii',8,12),'WEBP');if(manifest[id])assert.equal(createHash('sha256').update(buf).digest('hex'),manifest[id].sha256)}
 for(const q of bank.filter(q=>q.art))assert.equal((await fetch(url+'/art/'+q.id)).status,200);
 for(const g of ['s','a','b'])for(const p of ['background','frame','plate'])assert.equal((await fetch(url+'/frame/'+g+'-'+p)).status,200);
 for(const path of ['/research/evidence.json','/released.json','/bank.js'])assert.equal((await fetch(url+path)).status,404);
 }finally{s.close()}
});
