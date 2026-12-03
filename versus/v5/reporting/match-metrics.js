import {createMatchMetrics} from '../../v4-host/match-metrics.js';
import {publicEvent as projectEvent,publicFrame as projectFrame} from '../../v4-stream/codec.js';
import {MODEL_REVISION,estimateShotXg} from './shot-xg.js';

const playEvents=new Set(['playStart','playStage','playEnd']);
const definitions={model:'v5-playtest-xg-'+MODEL_REVISION,xg:'V5 合成对局留出集验证的射门前估值，点球单独校准。'};

export function publicEvent(event,ownerSide=null) {
  if (playEvents.has(event.type)) {
    if (ownerSide===null || event.side!==ownerSide) return null;
    const {id,time,tick,type,side,clock,playId,playKind,stage,actors,reason,text}=event;
    return structuredClone({id,time,tick,type,side,clock,playId,playKind,stage,actors,reason,text});
  }
  const out=projectEvent(event,ownerSide);
  if (out?.type==='shot') {
    const xg=estimateShotXg(event);
    if (xg!==null) out.shotContext={...out.shotContext,modelRevision:MODEL_REVISION,xg};
  }
  return out;
}

export function publicFrame(frame,ownerSide=null) {
  const out=projectFrame(frame,ownerSide);
  if (ownerSide===0||ownerSide===1) {
    out.tacticalPhase=frame.tacticalPhase?.[ownerSide]??null;
    out.activePlays=structuredClone((frame.activePlays??[]).filter(p=>p.side===ownerSide));
  }
  return out;
}

// The Patch 35 ledger still owns all counting and clock rules. V5 supplies
// a separate, read-only xG column and a model-pinned reporting checkpoint.
export function createReserveMetrics(saved) {
  if (saved && (saved.modelRevision!==MODEL_REVISION || !Array.isArray(saved.shots) ||
      !saved.base || !Array.isArray(saved.totals) || saved.totals.length!==2 || !saved.totals.every(Number.isFinite))) {
    throw new Error('V5 报告检查点损坏');
  }
  const base=createMatchMetrics(saved?.base,'4.0.0-prototype.35');
  const totals=saved?[...saved.totals]:[0,0], shots=new Map(saved?.shots);
  let cursor=saved?.base.cursor??0,shootout=saved?.base.shootout??false;
  return {
    consume(events) {
      for (const event of events) {
        if (!event || event.id<=cursor) continue;
        cursor=event.id;
        if (event.type==='shootoutStart') shootout=true;
        if (event.type==='shot' && !shootout && [0,1].includes(event.side)) {
          const xg=estimateShotXg(event);
          if (xg!==null) {shots.set('v4-'+event.id,xg);totals[event.side]+=xg;}
        }
        base.consume([event]);
      }
    },
    view(time) {
      const result=base.view(time);
      for (const [i,stats] of result.stats.entries()) stats.xg=Number(totals[i].toFixed(4));
      for (const row of result.events) if (row.type==='shot') row.xg=shots.get(row.id)??null;
      result.metricDefinitions={...result.metricDefinitions,...definitions};
      return result;
    },
    checkpoint() {
      return {modelRevision:MODEL_REVISION,base:base.checkpoint(),totals:[...totals],shots:[...shots]};
    },
  };
}
