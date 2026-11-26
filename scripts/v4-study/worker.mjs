import {parentPort,workerData} from 'node:worker_threads';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {openKernel} from './observe.mjs';
import {simulate,withScenario} from './match.mjs';
import {child,digest,read,write} from './io.mjs';

const kernels=new Map();
parentPort.on('message',async task=>{
  try {
    const {fixture,engine,seed,scenario,key}=task;
    const file=path.join(workerData.out,'matches',key+'.json');
    let result;
    const cached=fs.existsSync(file);
    if(cached){
      const saved=read(file);
      assert.equal(saved.key,key);assert.equal(saved.checksum,digest(saved.result),'断点损坏 '+file);
      result=saved.result;
    }else{
      const directory=workerData.engines[engine];
      if(!kernels.has(engine)){
        const kernel=await openKernel(directory,workerData.probe);
        assert.equal(kernel.pin.sourceDigest,engine);kernels.set(engine,kernel);
      }
      const input=read(child(workerData.pack,fixture.file));
      assert.equal(digest(input),fixture.inputDigest,'输入包内容不符 '+fixture.id);
      result=simulate(kernels.get(engine),withScenario(input,seed,scenario));
      write(file,{key,checksum:digest(result),result});
    }
    parentPort.postMessage({key,result,cached});
  }catch(error){parentPort.postMessage({error:error.stack});}
});
