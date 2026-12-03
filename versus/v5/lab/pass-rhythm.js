import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {fixture} from './benchmark.js';
import {openFriendlyKernel} from './friendly.js';

const {values}=parseArgs({options:Object.fromEntries(['engine','matches','bundle','digest','seed-prefix','out'].map(k=>[k,{type:'string'}]))});
const count=Number(values.matches??64),seedPrefix=values['seed-prefix']??'reserve-rhythm-1-';
if(!values.out || !Number.isSafeInteger(count) || count<1 || count>500)throw new Error('需要有效的场次和输出文件');
const kernel=await openFriendlyKernel(values.engine??'v5',{bundle:values.bundle,digest:values.digest});
const rows=[];
for(let i=0;i<count;i++) {
  const m=kernel.api.simulateMatch(fixture(i,5400,seedPrefix),{recording:false});
  const kicks=new Map();
  const flights=[],possessions=[];
  let lastReceipt=null,attempts=0;
  for(const e of m.events) {
    if(e.type==='pass') {
      attempts++;
      if(lastReceipt && !e.restartType && e.to && e.actor===lastReceipt.player && e.clock.period===lastReceipt.period) {
        possessions.push([e.time-lastReceipt.time,e.to===lastReceipt.sender?1:0,lastReceipt.third]);
      }
      kicks.set(e.id,e);
    }
    if(e.type==='receive') {
      lastReceipt=null;
      const kick=kicks.get(e.decisionId);
      if(!kick || kick.trajectory!=='ground' || kick.side!==e.side || kick.to!==e.actor || kick.clock.period!==e.clock.period)continue;
      const dt=e.time-kick.time,dist=Math.hypot(e.position.x-kick.position.x,e.position.y-kick.position.y);
      if(dt<.2 || dt>5 || dist<2 || dist>76 || dist/dt<2 || dist/dt>40)continue;
      const direction=e.clock.attackDirections[e.side];
      const depth=direction===1?e.position.x:105-e.position.x;
      const third=Math.max(0,Math.min(2,Math.floor(depth/35)));
      flights.push([dt,dist,(e.position.x-kick.position.x)*direction]);
      lastReceipt={player:e.actor,sender:kick.actor,time:e.time,period:e.clock.period,third};
    } else if(['pass','shot','tackle','interception','secondBall','stoppage','restart','save','header','clearance','goal'].includes(e.type)) {
      lastReceipt=null;
    }
  }
  rows.push({id:seedPrefix+i,attempts,inPlayMinutes:m.state.clock.played.reduce((a,b)=>a+b)/60,flights,possessions});
}
await mkdir(path.dirname(values.out),{recursive:true});
await writeFile(values.out,JSON.stringify({sourceDigest:kernel.sourceDigest,engine:kernel.engine,rows})+'\n');
