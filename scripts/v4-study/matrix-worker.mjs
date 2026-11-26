import {parentPort,workerData} from 'node:worker_threads';
import {axesFor,catalogFor,makeInput} from './design.mjs';
import {openKernel} from './observe.mjs';
import {simulate} from './match.mjs';
import {digest} from './io.mjs';

const catalog=catalogFor(workerData.pack),axes=axesFor(catalog);
const kernel=await openKernel(workerData.bundle,true);
parentPort.on('message',task=>{
  try{
    const seed=digest([workerData.origin,task.vector,workerData.phase,task.rep]);
    const input=makeInput(axes,task.vector,catalog,seed,workerData.duration);
    const r=simulate(kernel,input),d=r.diagnostics,[h,a]=r.sides;
    const targets={shots:h.stats.shots+a.stats.shots,netShots:h.stats.shots-a.stats.shots,
      goals:h.goals+a.goals,goalDifference:h.goals-a.goals,penalties:d.awardedPenalties,
      repeats:d.repeatShots,corners:d.corners,offsides:d.offsides,reds:h.stats.redCards+a.stats.redCards,
      keeperStolen:d.keeperStolen};
    parentPort.postMessage({targets,check:r.check,examples:r.examples,diagnostics:d});
  }catch(e){parentPort.postMessage({error:e.stack});}
});
