import {kickoffTraitAnnouncements} from '../../v4/kickoff-traits.js';
import {possessionAnnouncement} from '../../public/spirit-form.js';
import {emit} from '../core/events.js';

export const commentary = {
  id:'commentary',
  hooks:{
    kickoffLineup(match) {
      const {input,players} = match.state;
      for (const p of players) {
        if (p.active && (p.allInMultiplier || p.sponsorEntry || p.loyaltyTrigger || p.redemption || p.warmupKing)) {
          for (const line of kickoffTraitAnnouncements(p,input.teams[p.side].name,input.seed,p.side)) {
            emit(match,'traitActivated',p,{...line,traitOpening:true});
          }
        }
        if (p.spiritForm) emit(match,'spiritPossession',p,{text:possessionAnnouncement(p)});
      }
    },
    beforeEvent(match,{event,actor}) {
      if (event.type === 'goal' && actor?.sponsorEntry && !event.ownGoal && !event.special && event.scoringSide === actor.side) {
        event.sponsorGoal = true;
        event.text = `谁说带资进组不会踢球？！${actor.name}顶着减益一脚破门打脸全场，赞助商在看台上笑开了花，${event.score.join(' : ')}！`;
      }
    },
  },
};
