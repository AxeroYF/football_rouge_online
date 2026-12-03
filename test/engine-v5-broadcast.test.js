import assert from 'node:assert/strict';
import test from 'node:test';
import {demoInput} from '../versus/v4/fixtures.js';
import {createViewer} from '../versus/v4-stream/publisher.js';
import {sampleReplay} from '../versus/v4/replay.js';
import {advanceMatch,createMatch,simulateMatch} from '../versus/v5/core/engine.js';
import {createReserveMetrics} from '../versus/v5/reporting/match-metrics.js';
import {createReserveBroadcast} from '../versus/v5/reporting/broadcast.js';

test('the existing viewer can retry a partially delivered V5 batch and see only its own tactics',async()=>{
  const input=demoInput({seed:'reserve-broadcast-privacy',duration:90,home:'left',away:'press'});
  const match=createMatch(input,{frameInterval:1}),matchId='broadcast-test';
  const broadcast=createReserveBroadcast(match,{matchId});
  const viewers=new Map([null,0,1].map(ownerSide=>[ownerSide,createViewer({matchId,engineVersion:match.state.version,ownerSide,maxFrames:45,maxEvents:50})]));
  const ledgers=new Map([null,0,1].map(s=>[s,createReserveMetrics()]));
  let retry=0,privateEvents=0;
  const deliver=p=>{
    const viewer=viewers.get(p.ownerSide),advanced=viewer.accept(p);
    if(!advanced){retry++;return;}
    for(const e of p.events) {
      if(e.type.startsWith('play') && ['playStart','playStage','playHandoff','playEnd'].includes(e.type)) {
        assert.equal(e.side,p.ownerSide);privateEvents++;
      }
      if(p.ownerSide===null){assert.equal(e.decision,undefined);assert.equal(e.actors,undefined);}
    }
    const frame=viewer.frames.at(-1);
    if(p.ownerSide===null){assert.equal(frame.activePlays,undefined);assert.equal(frame.tacticalPhase,undefined);}
    else assert.ok(frame.activePlays.every(play=>play.side===p.ownerSide));
    ledgers.get(p.ownerSide).consume(p.events);
  };
  advanceMatch(match,33);
  await assert.rejects(broadcast.flush(p=>{if(p.ownerSide===0) throw new Error('test interrupted delivery');deliver(p);}),/interrupted/);
  advanceMatch(match,13);
  await broadcast.flush(deliver);assert.equal(retry,1);
  while(match.state.phase!=='finished'){advanceMatch(match,39);await broadcast.flush(deliver);}
  assert.equal(await broadcast.flush(deliver),false);
  const reference=simulateMatch(input,{recording:false}),raw=createReserveMetrics();raw.consume(reference.events);
  assert.deepEqual(match.state,reference.state);assert.equal(match.frames.length,1);assert.equal(match.events.length,0);
  assert.ok(privateEvents>0);
  for(const [side,viewer] of viewers) {
    assert.ok(viewer.complete);assert.deepEqual(viewer.cursor,broadcast.cursor);
    assert.ok(viewer.frames.length<=45 && viewer.events.length<=50);
    assert.deepEqual(sampleReplay(viewer.frames,viewer.through).score,match.state.score);
    assert.deepEqual(ledgers.get(side).view(viewer.through).stats.map(s=>s.xg),raw.view(viewer.through).stats.map(s=>s.xg));
  }
});
