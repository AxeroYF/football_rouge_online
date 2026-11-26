import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {loadEngineBundle} from '../../versus/v4-rollout/bundle.js';
import {read} from './io.mjs';

// Insert read-only observations in the worker's module loader. The on-disk bundle
// is verified by loadEngineBundle and remains usable for an uninstrumented run.
export async function openKernel(directory, probe=true) {
  const pin=read(path.join(directory,'manifest.json'));
  const target=pathToFileURL(path.resolve(directory,pin.entry)).href;
  let observed=false;
  const hook=probe && registerHooks({load(url,context,next){
    const result=next(url,context);
    if(url!==target) return result;
    let source=Buffer.from(result.source).toString('utf8');
    const inserts=[
      ['const opponents=activePlayers(s).filter(p=>p.side!==carrier.side&&distance(p,carrier)<1.45',
       'if(match.study && inPenaltyArea(carrier,1-carrier.side,s)) match.study.box.add([carrier.side,s.transitionSerial,s.restartSerial].join("/"));'],
      ['const challengeIntent=tackleIntent(defender,foul)', 'if(match.study && foul.penalty) match.study.decisions++;'],
      ["const foulRoll=random(s,'execution');", 'if(match.study && foul.penalty) match.study.attempts++;'],
    ];
    // A new implementation may move an observation point. Never report invented zeroes.
    if(inserts.some(([anchor])=>source.split(anchor).length!==2)) return result;
    for(const [anchor,code] of inserts) source=source.replace(anchor,code+'\n  '+anchor);
    observed=true;
    return {...result,source};
  }});
  try {return {engine:await loadEngineBundle(directory,pin),pin,observed};}
  finally {if(hook) hook.deregister();}
}
