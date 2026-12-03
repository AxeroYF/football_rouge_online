import {explainEvent as explainFootballEvent} from '../../v4/explanation.js';

export function explainEvent(events, id, asOf=Infinity) {
  const chain = explainFootballEvent(events,id,asOf);
  if (!chain?.decision) return chain;
  const decision = events.find(event => event.id === chain.decision.id);
  const play = decision?.playContext;
  if (!play) return chain;
  const nodes = events.filter(e => e.playId === play.id && e.id < decision.id &&
    e.time <= asOf && ['playStart','playStage','playHandoff'].includes(e.type))
    .map(e => ({id:e.id, time:e.time, type:e.type, text:e.text, reason:e.reason, relation:'context'}));
  chain.context = [...chain.context, ...nodes].sort((a,b) => a.id-b.id);
  chain.decision.play = {...play};
  return chain;
}
