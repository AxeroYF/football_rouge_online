// Audit the public ordering of private lab signals. This observes emitted
// starts, real pivot receptions and ends without reading or changing the AI.
export function auditPlays(events) {
  const active=new Map(),owners=new Map(),bySide=[null,null],lastEnd=new Map(),kinds={};
  let longest=0,shortestCooldown=null;
  for (const e of events) {
    if (!['playStart','playStage','playHandoff','playEnd'].includes(e.type)) continue;
    const keys=Object.values(e.actors);
    const group=kinds[e.playKind]??={starts:0,pivotReceptions:0,ends:0,completed:0,seconds:0,endReasons:{}};
    if (e.type==='playStart') {
      if (active.has(e.playId) || bySide[e.side]!==null || new Set(keys).size!==keys.length) throw new Error('剧本重复启用');
      for (const k of keys) {
        if (owners.has(k)) throw new Error('球员同时被两个剧本占用');
        if (lastEnd.has(k)) {
          const gap=e.time-lastEnd.get(k);
          shortestCooldown=Math.min(shortestCooldown??Infinity,gap);
          if (gap<1.5-1e-6) throw new Error('球员在冷却期内被重新占用');
        }
        owners.set(k,e.playId);
      }
      active.set(e.playId,e);bySide[e.side]=e.playId;group.starts++;
    } else {
      const start=active.get(e.playId);
      if (!start || bySide[e.side]!==e.playId || !keys.every(k=>owners.get(k)===e.playId)) throw new Error('剧本参与者或事件关联不匹配');
      if (e.type==='playStage') {
        group.pivotReceptions++;
        continue;
      }
      if (e.type==='playHandoff') {
        if (e.playKind!=='shiftHandoff' || e.fromMarker!==e.actors.far || e.toMarker!==e.actors.central ||
            !e.runner || keys.includes(e.runner)) throw new Error('远点交接参与者不匹配');
        group.handoffs=(group.handoffs??0)+1;
        continue;
      }
      const duration=e.time-start.time;
      if (duration<0 || duration>5.41) throw new Error('异常剧本时长 '+duration);
      group.ends++;group.seconds+=duration;longest=Math.max(longest,duration);
      group.endReasons[e.reason]=(group.endReasons[e.reason]??0)+1;
      if (e.reason==='completed') group.completed++;
      for (const k of keys) {owners.delete(k);lastEnd.set(k,e.time);}
      active.delete(e.playId);bySide[e.side]=null;
    }
  }
  if (active.size) throw new Error('终场仍有被占用的剧本参与者');
  return {kinds,longest,shortestCooldown};
}
