import {readFile, writeFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {fixture} from './benchmark.js';
import {loadReserveBundle} from '../../../scripts/v5-kernel.mjs';
import * as current from '../core/engine.js';

const {values} = parseArgs({options:{matches:{type:'string'},out:{type:'string'},bundle:{type:'string'},digest:{type:'string'}}});
const count=Number(values.matches??16);
if (!Number.isSafeInteger(count)||count<1||count>200||!values.out) throw new Error('需要 1–200 场和输出路径');
let engine=current;
if (values.bundle) {
  const bundle=JSON.parse(await readFile(values.bundle+'/manifest.json','utf8'));
  engine=await loadReserveBundle(values.bundle,{engineVersion:bundle.engineVersion,sourceDigest:values.digest});
}
const median = xs => {
  const a=xs.toSorted((x,y)=>x-y), half=Math.floor(a.length/2);
  return a.length%2?a[half]:(a[half-1]+a[half])/2;
};
const rows=[];
for (let i=0;i<count;i++) {
  const m=engine.createMatch(fixture(i,5400),{recording:false});
  const values={};
  while (m.state.phase!=='finished') {
    engine.advanceMatch(m,10);
    const s=m.state;
    if (s.phase!=='playing' || !['flight','held'].includes(s.ball.mode)) continue;
    for (const side of [0,1]) {
      const players=s.players.filter(p=>p.active&&p.side===side&&p.role!=='GK');
      if (players.length!==10) continue;
      const xs=players.map(p=>p.x),ys=players.map(p=>p.y);
      const group=values[s.brain.phases[side]]??={length:[],width:[]};
      group.length.push(Math.max(...xs)-Math.min(...xs)); group.width.push(Math.max(...ys)-Math.min(...ys));
    }
  }
  rows.push(Object.fromEntries(Object.entries(values).map(([key,s])=>[key,{length:median(s.length),width:median(s.width),teamFrames:s.length.length}])));
}
const phases=[...new Set(rows.flatMap(row=>Object.keys(row)))].sort();
const summary=Object.fromEntries(phases.map(key=>{
  const samples=rows.map(r=>r[key]).filter(Boolean);
  return [key,{length:median(samples.map(s=>s.length)),width:median(samples.map(s=>s.width)),matches:samples.length}];
}));
await writeFile(values.out,JSON.stringify({count,summary,rows})+'\n');
console.log(JSON.stringify(summary,null,2));
