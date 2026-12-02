export function isGoalEvent(event) {
  return event?.type === 'goal' || event?.type === 'ownGoal' || event?.type === 'penaltyGoal' ||
    (event?.type === 'penaltyShootoutKick' && (event.shootoutGoal === true || event.scored === true)) ||
    (event?.type === 'shootoutResult' && event.goal === true);
}

export const isRedCardEvent = event => event?.type==='redCard'||event?.type==='red';
export const isPenaltyReplay = event => ['penaltyShootoutKick','shootoutResult','penaltyGoal','penaltyKick'].includes(event?.type) ||
  (event?.type==='shot' && event.restartType==='penalty' && !event.goal);
export const isReplayEvent = event => isGoalEvent(event)||isRedCardEvent(event)||isPenaltyReplay(event);

// When the penalty scores, the goal is the canonical replay for the kick.
export function supersededPenalty(goals, event) {
  const source=event.sourceShotId??event.decisionId;
  return event.type==='goal' && source!=null && goals.find(c=>c.type==='penaltyKick' && c.eventId==='v4-'+source);
}

// Both the raw engine event and the public report use this clip metadata.
export function replayClipDetails(event){
  if(isPenaltyReplay(event))return {type:'penaltyKick',teamIndex:event.teamIndex??event.side,actorId:event.actorId??event.actor?.slice(2),
    shootout:['penaltyShootoutKick','shootoutResult'].includes(event.type),scored:isGoalEvent(event),
    minute:event.minute??((event.clock?.baseSeconds??0)+(event.clock?.elapsed??event.time))/60,score:event.score};
  if(!isRedCardEvent(event))return {type:event.type==='ownGoal'?'ownGoal':'goal'};
  const toPitch=p=>({x:p.y/68*100,y:(1-p.x/105)*100});
  return {type:'red',cardKind:event.cardKind??(event.text?.includes('两黄')?'secondYellow':'direct'),
    actorId:event.actorId??event.actor?.slice(2),teamIndex:event.teamIndex??event.side,
    victimId:event.victimId??event.victim?.slice(2),reason:event.reason??event.detail,
    cardPoint:event.cardPoint??(event.foulId&&event.position?toPitch(event.position):undefined),
    victimPoint:event.victimPoint??(event.victimPosition?toPitch(event.victimPosition):undefined)};
}
