import {createScenario as createV4} from '../../v4/scenarios.js';
import {advanceMatch as advanceV4} from '../../v4/engine.js';
import {createScenario as createV5} from './scenarios.js';
import {advanceMatch as advanceV5} from '../core/engine.js';

self.onmessage = ({data}) => {
  try {
    const isV5 = data.engine === 'v5';
    const match = (isV5 ? createV5 : createV4)(data.scenario,data.options);
    match.frameInterval = .4;
    const advance = isV5 ? advanceV5 : advanceV4;
    while (match.state.phase !== 'finished') {
      advance(match,250);
      if (match.state.time > data.options.duration*3+1800) throw new Error('比赛超出预计时长');
    }
    // A replay frame intentionally omits full attribute tables. Pace is the
    // single extra input needed to reconstruct the lab's arrival-time map.
    const pace = Object.fromEntries(match.state.input.teams.flatMap((team,side) =>
      [...team.players,...team.bench].map(p=>[side+':'+p.id,p.attributes.pace])));
    self.postMessage({frames:match.frames,events:match.events,pace});
  } catch (error) {self.postMessage({error:error.message});}
};
