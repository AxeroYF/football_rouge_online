import {shotFeatures} from '../reporting/shot-features.js';

export function labeledShots(events) {
  const goals=new Map();
  for (const e of events) {
    if (e.type==='goal' && !e.ownGoal) goals.set(e.sourceShotId??e.decisionId,e.scoringSide);
  }
  const samples=[];
  for (const e of events) {
    if (e.type!=='shot') continue;
    const shot=shotFeatures(e);
    if (!shot) throw new Error('V5 射门缺少有效的出脚前特征');
    samples.push({...shot,id:e.id,goal:Number(goals.get(e.id)===e.side)});
  }
  return samples;
}
