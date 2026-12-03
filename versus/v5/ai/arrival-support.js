import {clamp,distance,localPoint,worldPoint} from '../../v4/world.js';
import {cellAt} from '../spatial/grid.js';
import model from '../tactics/weights/receivers.json' with {type:'json'};

const profile=model.runs.support;
const supportRoles=new Set(['DM','CM','LW','RW']);

// An unoccupied teammate can begin a short supporting run just before the
// expected receiver controls a ground pass. It never grants either possession.
export function arrivalSupport(ctx,play) {
  const {state,side,own,field,onside}=ctx;
  if (play || side!==ctx.owner || state.shootout) return null;
  const flight=state.ball.flight, held=state.ball.holder;
  for (const p of own) {
    const run=p.task?.anticipation;
    if (!run || run.restart!==state.restartSerial || state.time>=run.endsAt) continue;
    const incoming=flight?.decisionId===run.flightId;
    const received=held===run.receiver && state.lastReception?.decisionId===run.flightId;
    if (incoming || received) return {player:p,run};
  }
  if (!flight || flight.side!==side || flight.kind!=='pass' || flight.trajectory!=='ground' ||
      flight.restartType || !flight.to || ctx.phase==='BUILD_UP' && ctx.ball.x<16) return null;
  const untilArrival=flight.endsAt-state.time;
  if (untilArrival<0 || untilArrival>Math.max(0,-profile.startOffset)+.000001) return null;
  const receiver=own.find(p=>p.key===flight.to);
  if (!receiver || receiver.role==='GK') return null;
  const destination=flight.receivePoint??flight.target, at=localPoint(destination,side,state);
  if (distance(receiver,destination)>2+untilArrival*8) return null;
  let best=null, bestScore=-Infinity;
  for (const p of own) {
    if (p===receiver||p.key===flight.from||!supportRoles.has(p.role)||p.fitness<30||
        (state.brain.cooldown[p.key]??0)>state.tick) continue;
    const gap=distance(p,destination);
    if (gap<4||gap>24) continue;
    const from=localPoint(p,side,state);
    const x=clamp(from.x+profile.forwardMetres,2,Math.min(99,onside-.5));
    if (x<from.x+2) continue;
    const sign=from.y===at.y?(p.anchor.y<34?-1:1):Math.sign(from.y-at.y);
    const y=clamp(at.y+sign*clamp(Math.abs(from.y-at.y),6,16),2,66);
    const world=worldPoint({x,y},side,state), cell=cellAt(world.x,world.y);
    const control=side===0?field.control[cell]:1-field.control[cell];
    const forward=x-at.x;
    if (control<.32 || forward < -10 || forward>22) continue;
    const score=control+field.openness[side][cell]*.45-Math.abs(forward-5)*.035-gap*.012;
    if (score>bestScore) {
      bestScore=score;
      best={player:p,run:{flightId:flight.decisionId,receiver:receiver.key,restart:state.restartSerial,
        at:state.time,endsAt:state.time+profile.duration,target:{x,y}}};
    }
  }
  return best;
}
