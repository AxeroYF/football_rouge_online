// Only these visible presentation fields can cross from a private match into a replay.
const motionEvents = new Set(['pass','receive','shot','goal','save','parry','restart','kickoff','tackle','interception','miscontrol','stoppage']);
const cm = value => Math.round(value * 100) / 100;
export function replayMotionEvent(event) {
  if (!motionEvents.has(event.type)) return null;
  const {id,time,type,actor,side,bodyPart,ownGoal} = event;
  const position = event.position && {x:event.position.x,y:event.position.y};
  if (position && Number.isFinite(event.position.z)) position.z = event.position.z;
  return {id,time,type,actor,side,position,bodyPart,ownGoal,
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
  const end = eventWindow.find(e=>String(e.id)===id);
  if (!end?.position || end.ownGoal || !['goal','save','parry'].includes(end.type)) return null;
  const shot = eventWindow.find(e=>e.id===end.sourceShotId && e.type==='shot');
  if (!shot?.position || !shot.actor || shot.time>end.time || end.time-shot.time>6) return null;
  const prior = eventWindow.filter(e=>e.id<shot.id && e.time>=shot.time-5);
  const release = prior.findLast(e=>['shot','pass','restart','kickoff','tackle','interception','miscontrol','stoppage'].includes(e.type));
  const reception = prior.findLast(e=>e.type==='receive');
  const head = shot.bodyPart==='head' || end.bodyPart==='head';
  const pass = release?.type==='pass' && release.position && release.side===shot.side && release.actor!==shot.actor &&
    (head || reception?.actor===shot.actor && reception.id>release.id) ? release : null;
  const from = (pass ?? shot).time - 1.9;
  const unique = new Map(frameWindow.filter(f=>f.t>=from && f.t<=end.time+1).map(f=>[f.t,f]));
  const source = [...unique.values()].sort((a,b)=>a.t-b.t);
  if (source.length<2 || source[0].t>shot.time || source.at(-1).t<end.time) return null;
  const identities = new Map();
  for (const frame of source) for (const {pose,...player} of frame.players) identities.set(player.key,player);
  if (!identities.has(shot.actor) || !identities.has(end.actor)) return null;
  const squad = [...identities.values()];
  const frames = source.map(({players,...f})=>{
    const poses = new Map(players.map(p=>[p.key,p.pose]));
    return {...f,p:squad.map(p=>poses.get(p.key) ?? null)};
  });
  const direction = shot.direction ?? (end.position.x>=52.5 ? 1 : -1);
  const highPass = pass && (head || frames.some(f=>f.t>pass.time && f.t<shot.time && f.b[2]>1.2));
  return {version:1,squad,frames,end,shot:{...shot,target:{x:direction===1?105:0,y:end.position.y}},head,
    pass:pass && {...pass,target:shot.position,loft:Boolean(highPass)},
    receive:pass && reception?.id>pass.id && reception.actor===shot.actor ? reception : null};
}
