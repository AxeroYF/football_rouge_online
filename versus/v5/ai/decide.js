import {direction,round, playerByKey, random} from '../../v4/world.js';
import {dutyFor} from '../../v4/execution.js';
import {readyToDecide, touchReady, noteCarry} from './tempo.js';
import {decisionTrace} from './decision-trace.js';
import {actionCandidates} from './utility-scorer.js';
import {emit} from '../core/events.js';
import {release} from '../core/kicking.js';

const openDelivery=c=>c.spatial?.shadowDelivery>.35 || c.spatial?.secondOutletValue>1;

export function decide(match, field) {
  const s=match.state,carrier=playerByKey(s,s.ball.holder);
  if(s.shootout)return;
  if(!carrier)return;
  const early=!readyToDecide(s,carrier);
  if(early) {
    const gx=direction(carrier.side,s)===1?105:0;
    const carrying=!carrier.control && s.ball.carryTarget && carrier.nextDecision-s.time<=.6;
    if(Math.abs(gx-carrier.x)>40 || !(carrying || touchReady(s,carrier)) || !s.players.some(p=>
      p.active && p!==carrier && p.side===carrier.side && Math.hypot(gx-p.x,34-p.y)<24 &&
      (p.task?.secondOutlet?.carrier===carrier.key || dutyFor(s,p)==='shadowStriker')))return;
  }
  const candidates=actionCandidates(s,carrier,{field}),best=candidates[0].utility;
  // Only bring forward the delivery itself. A better carry, shot or other
  // pass keeps its normal clock; an unsuccessful look consumes no RNG.
  if(early && !openDelivery(candidates[0]))return;
  const tolerance=.02+Math.max(0,100-carrier.attributes.decisions)*.002;
  const eligible=candidates.filter(c=>c.utility>=best-tolerance && (!early || openDelivery(c)));
  const choice=eligible[Math.floor(random(s,'decision')*eligible.length)];
  if(early) choice.spatial.earlyReleaseSeconds=carrier.nextDecision-s.time;
  carrier.control=null;carrier.nextDecision=round(s.time+1.2);
  if(choice.type!=='carry')release(match,carrier,choice,candidates);
  else {
    noteCarry(s,carrier);
    s.ball.carryTarget = choice.target;
    emit(match,'carry',carrier,{text:`${carrier.name}继续持球推进`,reason:choice.reason,task:'carry',
      decision:decisionTrace(choice,candidates)});
  }
}
