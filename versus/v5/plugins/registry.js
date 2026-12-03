import {createEventBus} from '../core/event-bus.js';
import {emit} from '../core/events.js';
import {applyKickoffTraits} from '../../v4/kickoff-traits.js';
import {planChinaTraits, runKungfu} from '../../v4/china-traits.js';
import {planMatchIncidents, runMatchIncidents} from '../../v4/match-incidents.js';
import {resolveMatchAttributes} from '../../v4/player-effects.js';
import {refreshEffectsWithBroadcast, refreshMatchPlayerEffects, announceTrailingCaptain} from './traits-bridge.js';
import {contactInjuries} from './availability.js';
import {commentary} from './commentary.js';
import {PLAY_LABELS} from '../ai/plays/patterns.js';

const incidents = {
  id:'match-incidents',
  hooks:{
    rosterReady({state}) {
      if (state.input.matchIncidents) state.incidents = planMatchIncidents(state);
    },
    afterTick(match, actions) {
      if (match.state.incidents) runMatchIncidents(match,actions);
    },
  },
};

const traits = {
  id:'player-traits',
  hooks:{
    rosterReady(match) {
      const {state} = match, input = state.input;
      if (input.playerEffects) {
        state.players = state.players.map(p => applyKickoffTraits(p,p.traitDefinitions ?? [],input.seed,p.side,input.competitionMode,p.active,Infinity));
        planChinaTraits(match,emit);
      } else {
        for (const p of state.players) resolveMatchAttributes(p.attributes);
      }
      refreshEffectsWithBroadcast(match,0);
    },
    beforeTick(match) {
      if (match.state.input.playerEffects) refreshMatchPlayerEffects(match);
    },
    afterTick(match, actions) {
      if (match.state.kungfu) runKungfu(match,actions);
    },
    afterGoal(match,{side,time}) {
      if (match.state.input.playerEffects) announceTrailingCaptain(match,1-side,time);
    },
  },
};

const stoppages = new Set(['stoppage','halfTime','fulltime','abandoned','shootoutStart']);
const playLifecycle = {
  id:'play-lifecycle',
  hooks:{
    beforeSignal(match,{type,time}) {
      const b = match.state.brain;
      if (!b.plays.length || !stoppages.has(type)) return;
      const ended = b.plays;
      b.plays = [];
      for (const play of ended) {
        for (const key of Object.values(play.actors)) b.cooldown[key] = match.state.tick+10;
        emit(match,'playEnd',null,{time,side:play.side,playId:play.id,playKind:play.kind,stage:play.stage,
          actors:{...play.actors},reason:type,text:PLAY_LABELS[play.kind]});
      }
    },
  },
};

export const matchPlugins = createEventBus([incidents,traits,contactInjuries,commentary,playLifecycle]);
