import {planTeamMovement} from '../../versus/v5/ai/planner.js';
export {actionCandidates} from '../../versus/v5/ai/utility-scorer.js';

// V4 contract fixtures ask for a read-only task map for a hand-placed position.
// V5 normally stores the same tasks on players at its next decision tick.
export function planTasks(state) {
  const copy = structuredClone(state);
  copy.brain.nextTick = copy.tick;
  planTeamMovement(copy);
  return new Map(copy.players.filter(p=>p.active).map(p=>[p.key,p.task]));
}
