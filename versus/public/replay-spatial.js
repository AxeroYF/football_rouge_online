// Only these visible presentation fields can cross from a private match into a replay.
export const REPLAY_LOOKBACK = 20;
const possessionEvents=new Set(['carry','pass','receive','shot','restart','kickoff','tackle','interception','miscontrol','stoppage','out']);
const motionEvents = new Set([...possessionEvents,'goal','save','parry','woodwork','deflection','loose','secondBall','redCard','keeperCommitment','shootoutShot','shootoutResult','shootoutGoal','shootoutMiss']);
const cm = value => Math.round(value * 100) / 100;
export function replayMotionEvent(event) {
  if (!motionEvents.has(event.type)) return null;
  const {id,time,type,actor,side,bodyPart,ownGoal} = event;
  const ball=event.contact?.point??event.position, position=ball&&{x:ball.x,y:ball.y};
  if (position && Number.isFinite(ball.z)) position.z = ball.z;
  const player=event.contact?.playerPoint;
  return {id,time,type,actor,side,position,bodyPart,ownGoal,
    ...(type==='parry'&&Number.isFinite(event.rebound?.vx)&&Number.isFinite(event.rebound?.vy)
      ?{reboundVelocity:{vx:cm(event.rebound.vx),vy:cm(event.rebound.vy)}}:{}),
    ...(type==='tackle'&&typeof event.from==='string'&&Number.isFinite(event.contactDistance)
      ?{opponent:event.from,gap:cm(event.contactDistance)}:{}),
    ...(type==='shot'&&['bicycle','divingHeader'].includes(event.technique)||type==='tackle'&&event.technique==='slide'
      ?{technique:event.technique}:{}),
    ...(player&&{playerPoint:{x:player.x,y:player.y}}),
    ...(event.duel?.candidates && {challengers:event.duel.candidates.map(c=>c.key).filter(k=>k!==actor)}),
    ...(type==='redCard' && event.foulId!=null && event.victimPosition && {foulId:event.foulId,victim:event.victim,
      victimPosition:{x:event.victimPosition.x,y:event.victimPosition.y}}),
    ...(type==='keeperCommitment' && {sign:event.direction}),
    restartType:event.restartType, goal:event.goal, cardKind:event.cardKind,
    sourceShotId:['goal','save','parry'].includes(type) ? event.sourceShotId ?? event.decisionId : undefined,
    direction:event.clock?.attackDirections?.[side]};
}

export function replayMotionFrame(frame) {
  const {time,ball,players} = frame;
  return {t:time,b:[cm(ball.x),cm(ball.y),cm(ball.z ?? 0)],h:ball.holder,
    players:players.filter(p=>p.active).map(p=>({
      key:p.key,name:p.name,side:p.side,number:p.number,role:p.role,
      pose:[cm(p.x),cm(p.y),cm(p.facing ?? 0),cm(p.vx ?? 0),cm(p.vy ?? 0)]
    }))};
}

export function makeSpatialReplay(clip, frameWindow, eventWindow) {
  const id = String(clip.eventId).replace(/^v4-/, '');
  const anchor = eventWindow.find(e=>String(e.id)===id);
  if (!anchor) return null;
  const card = anchor.type==='redCard', shootout = anchor.type==='shootoutResult';
  let shot, end=anchor;
  if (card) shot=anchor;
  else if (shootout) shot=eventWindow.findLast(e=>e.type==='shootoutShot' && e.actor===anchor.actor && e.id<anchor.id);
  else if (anchor.type==='shot' && anchor.restartType==='penalty') shot=anchor;
  else if (anchor.type==='goal') {
    if(anchor.sourceShotId!=null){
      shot=eventWindow.find(e=>e.id===anchor.sourceShotId && e.id<anchor.id && ['shot','pass'].includes(e.type));
    }else{
      // A pass can cross the line without a shot ID. Require an uninterrupted
      // release by the credited player. A loose-ball notification isn't a touch.
      const last=eventWindow.findLast(e=>e.id<anchor.id && e.type!=='loose');
      if(last?.type==='pass' && last.actor===anchor.actor && last.side===anchor.side)shot=last;
    }
  }
  if (!shot?.position || !shot.actor) return null;
  const penalty=shootout || shot.restartType==='penalty';
  if (penalty && anchor.type!=='goal') {
    const following=eventWindow.filter(e=>e.id>shot.id && e.time<=shot.time+2 && (!shootout||e.id<=anchor.id));
    const nextKick=following.find(e=>['shot','pass','shootoutShot','restart'].includes(e.type));
    end=following.find(e=>(!nextKick||e.id<nextKick.id) && e.position && (
      (['save','parry','goal'].includes(e.type) && e.sourceShotId===shot.id) ||
      (e.type==='woodwork' && e.actor===shot.actor && e.side===shot.side) ||
      ['out','shootoutGoal','shootoutMiss'].includes(e.type)));
    if (!end) return null;
  }
  if (!end.position || shot.time>end.time || end.time-shot.time>6) return null;
  const prior = eventWindow.filter(e=>e.id<shot.id && e.time>=shot.time-5);
  const release = prior.findLast(e=>['shot','pass','restart','kickoff','tackle','interception','miscontrol','stoppage'].includes(e.type));
  const reception = prior.findLast(e=>e.type==='receive');
  const head = shot.bodyPart==='head' || end.bodyPart==='head';
  const pass = !card && !penalty && release?.type==='pass' && release.position && release.side===shot.side && release.actor!==shot.actor &&
    (head || reception?.actor===shot.actor && reception.id>release.id) ? release : null;
  const boundary = eventWindow.findLast(e=>e.id<shot.id && (
    ['restart','kickoff','stoppage','out','goal'].includes(e.type) ||
    (e.side!==shot.side && ['receive','pass','tackle','interception','shot','save'].includes(e.type))));
  const from = card ? anchor.time-5 : penalty ? shot.time-2.5 : Math.max(shot.time-16, boundary?.time ?? 0);
  let through=end.time+1;
  if(end.type==='woodwork'){
    // The first periodic frame after impact can be slightly over a second away.
    // Only follow the loose ball up to a measured rebound, before another touch.
    const rebound=frameWindow.find(f=>f.t>end.time && f.t<=end.time+1.5);
    const nextTouch=eventWindow.find(e=>e.id>end.id && e.type!=='loose');
    through=rebound && rebound.h==null && (!nextTouch || rebound.t<nextTouch.time) &&
      Math.hypot(rebound.b[0]-end.position.x,rebound.b[1]-end.position.y)<=32*(rebound.t-end.time)+.25
      ? rebound.t : end.time;
  }
  const unique = new Map(frameWindow.filter(f=>f.t>=from && f.t<=through).map(f=>[f.t,f]));
  const source = [...unique.values()].sort((a,b)=>a.t-b.t);
  if (source.length<2 || source[0].t>shot.time || source.at(-1).t<end.time) return null;
  const identities = new Map();
  for (const frame of source) for (const {pose,...player} of frame.players) identities.set(player.key,player);
  if (!identities.has(shot.actor)) return null;
  const squad = [...identities.values()];
  const frames = source.map(({players,...f})=>{
    const poses = new Map(players.map(p=>[p.key,p.pose]));
    return {...f,p:squad.map(p=>poses.get(p.key) ?? null)};
  });
  const direction = end.type==='goal' ? (end.position.x>=52.5?1:-1) : penalty ? (shot.position.x>52.5?1:-1) : shot.direction ?? (end.position.x>=52.5 ? 1 : -1);
  const highPass = pass && (head || frames.some(f=>f.t>pass.time && f.t<shot.time && f.b[2]>1.2));
  const buildup=[];
  if (!penalty && !card) {
    const touches=eventWindow.filter(e=>e.time>=source[0].t && e.id<shot.id && e.side===shot.side && e.position && !['loose','woodwork','deflection','secondBall'].includes(e.type));
    for(let i=0;i<touches.length-1;i++){
      const kick=touches[i],arrival=touches[i+1];
      if(kick.type==='pass' && (arrival.type==='receive'||arrival.type==='pass'&&arrival.bodyPart==='head') &&
          kick.id!==pass?.id && arrival.actor!==kick.actor)
        buildup.push({pass:{...kick,target:arrival.position,loft:frames.some(f=>f.t>kick.time && f.t<arrival.time && f.b[2]>1.2)},receive:arrival});
    }
  }
  const commitment=penalty && eventWindow.findLast(e=>e.type==='keeperCommitment' && e.side!==shot.side &&
    e.time<=shot.time && e.time>=shot.time-2 && [-1,0,1].includes(e.sign));
  return {version:1,kind:card?'red':penalty?'penalty':'goal',buildup,squad,frames,end,shot:{...shot,target:{x:direction===1?105:0,y:end.position.y}},head,
    ...(end.ownGoal&&{deflections:eventWindow.filter(e=>e.id>shot.id && e.id<end.id && ['deflection','miscontrol'].includes(e.type) && e.position)}),
    ...(!penalty&&{control:eventWindow.filter(e=>e.time>=source[0].t&&e.time<=shot.time&&possessionEvents.has(e.type))
      .map(({time,type,actor,position,technique,opponent,gap})=>({time,type,actor,...(type!=='carry'&&position&&{position}),
        ...(type==='tackle'&&opponent&&{opponent,gap}),
        ...(type==='tackle'&&technique==='slide'&&{technique})}))}),
    ...(commitment&&{keeperCommitment:{actor:commitment.actor,sign:commitment.sign}}),
    pass:pass && {...pass,target:shot.position,loft:Boolean(highPass)},
    receive:pass && reception?.id>pass.id && reception.actor===shot.actor ? reception : null};
}
