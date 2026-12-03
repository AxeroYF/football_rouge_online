import {decisionTrace as summarize} from '../../v4/opportunity.js';
import {round} from '../../v4/world.js';

export function decisionTrace(choice,candidates) {
  const trace=summarize(choice,candidates);
  const enrich=summary=>{
    const c=candidates.find(c=>c.type===summary.type && (c.to??null)===summary.to &&
      (c.trajectory??'ground')===summary.trajectory && (c.intent??null)===(summary.intent??null));
    if (!c) return;
    if (c.target) summary.plannedTarget={x:round(c.target.x),y:round(c.target.y)};
    if (c.spatial) summary.spatial=Object.fromEntries(Object.entries(c.spatial).map(([key,v])=>[key,round(v)]));
  };
  trace.candidates.forEach(enrich);
  if (trace.alternative) enrich(trace.alternative);
  return trace;
}
