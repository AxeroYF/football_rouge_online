export function isGoalEvent(event) {
  return event?.type === 'goal' || event?.type === 'ownGoal' ||
    (event?.type === 'penaltyShootoutKick' && (event.shootoutGoal === true || event.scored === true)) ||
    (event?.type === 'shootoutResult' && event.goal === true);
}

export const isRedCardEvent = event => event?.type==='redCard'||event?.type==='red';
export const isReplayEvent = event => isGoalEvent(event)||isRedCardEvent(event);

// Both the raw engine event and the public report use this clip metadata.
export function replayClipDetails(event){
  if(!isRedCardEvent(event))return {type:event.type==='ownGoal'?'ownGoal':'goal'};
  const toPitch=p=>({x:p.y/68*100,y:(1-p.x/105)*100});
  return {type:'red',cardKind:event.cardKind??(event.text?.includes('两黄')?'secondYellow':'direct'),
    actorId:event.actorId??event.actor?.slice(2),teamIndex:event.teamIndex??event.side,
    victimId:event.victimId??event.victim?.slice(2),reason:event.reason??event.detail,
    cardPoint:event.cardPoint??(event.foulId&&event.position?toPitch(event.position):undefined),
    victimPoint:event.victimPoint??(event.victimPosition?toPitch(event.victimPosition):undefined)};
}
