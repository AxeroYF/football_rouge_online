import {STEP, clamp, direction, playerByKey, round} from '../../v4/world.js';
import {weightsFor} from '../tactics/compiler.js';
import {counterPressActive} from './phase-machine.js';
import {dutyFor} from '../../v4/execution.js';

const buffers = new WeakMap();
const watchesBall = new Set(['keeper','mark','screen','receive','pressCover']);
const pressSupport = new Set(['pressCover','screen','recover']);
const attackingRuns=new Set(['run','support','width','overlap','secondSupport']);
const defensiveRuns=new Set(['mark','screen','pressCover','recover','keeper']);
const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const finishingDuties=new Set(['advancedForward','insideForward','shadowStriker']);

function finishingHeading(state,p,type,goalX) {
  const ball=state.ball;
  const second=p.task?.secondOutlet || (ball.flight?.secondOutlet && ball.flight.to===p.key);
  if ((!second && !finishingDuties.has(dutyFor(state,p))) || Math.hypot(goalX-p.x,34-p.y)>19) return null;
  const expecting=type==='receive' && ball.flight?.kind==='pass' && ball.flight.to===p.key;
  const showing=attackingRuns.has(type) && ball.mode==='held' && ball.holder!==p.key && state.lastOwner===p.side &&
    Math.hypot(ball.x-p.x,ball.y-p.y)<=25;
  if (!expecting && !showing) return null;
  const goal=Math.atan2(34-p.y,goalX-p.x),incoming=Math.atan2(ball.y-p.y,ball.x-p.x);
  // Open the body while showing for the ball. With a pass from directly
  // behind, keep the same shoulder as the ball crosses the centre line.
  let turn=angleDelta(goal,incoming);
  if (Math.abs(turn)>Math.PI-.16) {
    const prior=angleDelta(goal,p.facing);
    if (Math.abs(prior)>.2) turn=Math.sign(prior)*Math.abs(turn);
  }
  return goal+clamp(turn*.5,-Math.PI*.40,Math.PI*.40);
}

// Solve all velocities from the same pre-step positions. A player earlier
// in the roster can never push a later player using a future position.
export function steerPlayers(state) {
  const players = state.players, count = players.length;
  let next = buffers.get(state);
  if (!next || next.length !== count * 3) {
    next = new Float64Array(count * 3);
    buffers.set(state, next);
  }
  const effort = [weightsFor(state, 0).press, weightsFor(state, 1).press];
  for (let i = 0; i < count; i++) {
    const p = players[i];
    if (!p.active) continue;
    const {target, type} = p.task;
    const dx = target.x - p.x, dy = target.y - p.y, gap = Math.sqrt(dx * dx + dy * dy);
    const carrying = type === 'carry' || type === 'secure';
    const stride = carrying ? .78 : 1;
    const reading=attackingRuns.has(type)?p.attributes.offBall:defensiveRuns.has(type)?p.attributes.positioning:75;
    const speed = (3.4 + p.attributes.pace * .043) * (.65 + .35 * p.fitness / 100) * stride
      * clamp(1+(reading-75)*.0015,.90,1.12);
    const acceleration = (2 + p.attributes.acceleration * .045) * (.85 + p.attributes.agility * .002);
    const approach = Math.min(speed, gap / STEP, Math.sqrt(2 * acceleration * Math.max(0, gap - .12)));
    let vx = gap > .08 ? dx / gap * approach : 0, vy = gap > .08 ? dy / gap * approach : 0;
    if (type==='mark' && p.role==='CB' && p.task.targetPlayer) {
      const runner=playerByKey(state,p.task.targetPlayer),dir=direction(p.side,state);
      if (runner?.active && (dir===1?p.x:105-p.x)<30 && vx*dir<0) {
        const cushion=(runner.x-p.x)*dir;
        const tracking=Math.max(0,-runner.vx*dir)+Math.sqrt(2*acceleration*Math.max(0,1.7-cushion));
        vx=dir*Math.max(vx*dir,-tracking);
      }
    }
    for (const q of players) {
      if (!q.active || q === p) continue;
      const sx = p.x - q.x, sy = p.y - q.y, squared = sx * sx + sy * sy;
      // Contact at the ball remains possible; avoid body overlap away from it.
      if (squared >= 1.6 ** 2 || squared < .00001) continue;
      const d = Math.sqrt(squared), push = (1.6 - d) * (p.side === q.side ? 1.65 : .65) / d;
      vx += sx * push;
      vy += sy * push;
    }
    const magnitude = Math.sqrt(vx * vx + vy * vy);
    if (magnitude > speed) {vx *= speed / magnitude; vy *= speed / magnitude;}
    const ax = vx - p.vx, ay = vy - p.vy, dv = Math.sqrt(ax * ax + ay * ay);
    const limit = acceleration * STEP;
    if (dv > limit) {vx = p.vx + ax * limit / dv; vy = p.vy + ay * limit / dv;}
    const looksAtBall = watchesBall.has(type);
    let heading = looksAtBall ? Math.atan2(state.ball.y - p.y, state.ball.x - p.x)
      : Math.abs(vx) + Math.abs(vy) > .1 ? Math.atan2(vy, vx) : p.facing;
    const goalX = direction(p.side,state) === 1 ? 105 : 0;
    const finishing=p.role!=='GK' && (attackingRuns.has(type) || type==='receive') ? finishingHeading(state,p,type,goalX) : null;
    if (finishing!==null) heading=finishing;
    else if (type === 'receive' && p.role !== 'GK') {
      const goalHeading = Math.atan2(34-p.y,goalX-p.x);
      // A side-on reception keeps both the incoming ball and the next forward
      // action in view. Turning speed is still limited below.
      heading = goalHeading + .55*angleDelta(goalHeading,heading);
    }
    const maxTurn = (2.8 + p.attributes.agility * .018) * STEP;
    next[i * 3] = vx;
    next[i * 3 + 1] = vy;
    // Trigonometric functions may differ by an ULP between JavaScript
    // runtimes. Commit heading at microradian precision before the next tick.
    next[i * 3 + 2] = round(p.facing + clamp(angleDelta(p.facing, heading), -maxTurn, maxTurn));
  }
  for (let i = 0; i < count; i++) {
    const p = players[i];
    if (!p.active) {p.vx = 0; p.vy = 0; continue;}
    const x = clamp(p.x + next[i * 3] * STEP, .3, 104.7);
    const y = clamp(p.y + next[i * 3 + 1] * STEP, .3, 67.7);
    p.vx = (x - p.x) / STEP;
    p.vy = (y - p.y) / STEP;
    const distance = Math.hypot(x - p.x, y - p.y);
    p.x = x; p.y = y; p.facing = next[i * 3 + 2];
    const pressing = ['press','counterPress'].includes(p.task.type);
    const load = clamp((effort[p.side] - .5) / .4, 0, 1);
    const chasing = state.brain.phases[p.side] === 'HIGH_PRESS' ||
      counterPressActive(state,p.side);
    const pressCost = pressing ? .008 : chasing && pressSupport.has(p.task.type) ? .0025 : 0;
    const cost = (pressing ? .0025 : .0014) + load * pressCost;
    const drain = distance * cost * (1.25 - p.attributes.stamina / 200) * (state.input.environment?.fatigue ?? 1)
      * (state.input.teams[p.side].headCoach?.staminaDrainMultiplier ?? 1);
    p.fitness = p.fixedFitness ?? Math.max(0, p.fitness - drain);
  }
}
