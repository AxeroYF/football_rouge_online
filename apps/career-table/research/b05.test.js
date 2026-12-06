import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bank,matches} from '../bank.js';
const json=f=>JSON.parse(fs.readFileSync(new URL(f,import.meta.url)));
const by=id=>bank.find(q=>q.id===id);
test('B05 covers every pending ID and binds each released route to its original review',()=>{
 const input=json('b05-input.json'), plans=json('b05-decisions.json');
 const audit=new Map(json('batch-audit.json').map(x=>[x.id,x]));
 assert.equal(input.length,238);
 assert.deepEqual(new Set(input.map(x=>x.id)),new Set(Object.keys(plans)));
 for(const {id,reasons} of input){
   const p=plans[id],d=audit.get(id);
   assert.match(p.base,/^[0-9a-f]{64}$/);
   assert.equal(p.base,d.b05Input,id);
   assert.deepEqual(d.baselineIssues,reasons);
   if(p.held){assert(!by(id));assert(d.reasons.includes(p.held));continue}
   const q=by(id);assert(q,id);
   assert.equal(q.steps.length,p.seq.length);
   assert.equal(q.scope||'standard',p.scope);
   assert.deepEqual(q.steps.map(s=>[s.type,s.badge]),d.route.map(s=>[s.type,s.badge]));
   assert(d.route.every(r=>r.dated?.length||r.seasons?.length||r.corroboration||r.german||p.sources.length));
 }
});
test('Kane and Caicedo have real first-team spells on each side of loans',()=>{
 const sig=q=>q.steps.map(s=>s.badge+'/'+s.type);
 const kane=by('s4-fc26-202126');
 assert(matches(kane,'哈里·凯恩')&&matches(kane,'Harry Kane'));
 assert.deepEqual(sig(kane),['tottenham-hotspur/youth','tm-1150/loan','tottenham-hotspur/first','tm-1028/loan','tottenham-hotspur/first','tm-1123/loan','tm-1003/loan','tottenham-hotspur/first','bayern-munich/first']);
 assert.deepEqual(sig(by('s4-fc26-256079')).slice(2),['brighton/first','tm-41274/loan','brighton/first','chelsea/first']);
});
test('Castilla, loan-back, corrected identity and historical birthday',()=>{
 const o=by('s4-fc26-222665');
 assert.equal(o.steps[2].id,'cast');
 assert.deepEqual(o.steps.slice(2).map(s=>s.type),['reserve','first','loan','loan','loan','first','loan','first']);
 const g=by('s4-fc26-251517');
 assert.equal(g.steps[3].type,'loan');assert.equal(g.steps[4].badge,'rb-leipzig');
 const e=json('evidence.json');
 assert.equal(e['s4-fc26-261865'].dob,'2001-07-27');
 assert.equal(e['s4-dlc2-20260803-050'].dob,'1956-11-22');
 assert.equal(e['s4-dlc3-20260808-010'].dob,'1927-04-01');
});

