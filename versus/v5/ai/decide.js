import {round, playerByKey, random} from '../../v4/world.js';
import {readyToDecide, noteCarry} from './tempo.js';
import {decisionTrace} from '../../v4/opportunity.js';
import {actionCandidates} from './utility-scorer.js';
import {emit} from '../core/events.js';
import {release} from '../core/kicking.js';

export function decide(match, field) {
  const s=match.state,carrier=playerByKey(s,s.ball.holder);
  if(s.shootout)return;
  if(!carrier || !readyToDecide(s,carrier))return;
  carrier.control=null;carrier.nextDecision=round(s.time+1.2);
  const candidates=actionCandidates(s,carrier,{field}),best=candidates[0].utility;
  const tolerance=.02+Math.max(0,100-carrier.attributes.decisions)*.002;
  const eligible=candidates.filter(c=>c.utility>=best-tolerance);
  const choice=eligible[Math.floor(random(s,'decision')*eligible.length)];
  if(choice.type!=='carry')release(match,carrier,choice,candidates);
  else {
    noteCarry(s,carrier);
    s.ball.carryTarget = choice.target;
    emit(match,'carry',carrier,{text:`${carrier.name}继续持球推进`,reason:choice.reason,task:'carry',
      decision:decisionTrace(choice,candidates)});
  }
}
