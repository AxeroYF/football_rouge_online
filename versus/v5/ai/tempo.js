import {clamp, distance, localPoint, round, worldPoint} from '../../v4/world.js';
import {effectiveTactics} from '../../v4/tactical-plan.js';

export function controlPlan(state, p, time) {
  const tactics = effectiveTactics(state, p.side);
  let nearest = 105, marker = null;
  for (const q of state.players) {
    if (!q.active || q.side === p.side) continue;
    const gap = distance(p,q);
    if (gap < nearest) {nearest=gap; marker=q;}
  }
  const direction = localPoint(p, p.side, state);
  const touch = clamp(1.12 - (p.attributes.firstTouch - 70) * .009, .52, 1.6);
  let duration = touch + clamp((nearest - 1.5) / 7, 0, 1) * (2.4 - tactics.tempo);
  if (tactics.clockManagement === 'slow') duration += .5;
  if (tactics.clockManagement === 'quick') duration *= .85;
  const finishing = direction.x > 82 && Math.abs(direction.y-34) < 16 && p.role !== 'GK';
  if (finishing) {
    const goal=worldPoint({x:105,y:34},p.side,state);
    const facing=Math.cos(p.facing-Math.atan2(goal.y-p.y,goal.x-p.x));
    duration=Math.min(duration,clamp(.86-(p.attributes.firstTouch-75)*.01,.52,1.1)+.45*(1-facing));
  }
  const speed=Math.hypot(p.vx,p.vy);
  const forwardTouch = .85+clamp((nearest-3)*.35,0,Math.min(2.55,speed*.55));
  const target = worldPoint({x:clamp(direction.x + forwardTouch, 1, 104), y:direction.y}, p.side, state);
  if (marker && nearest < 6 && nearest > .01 && !finishing) {
    const shield = 2.5 * (1-nearest/6);
    target.x = clamp(target.x + (p.x-marker.x)/nearest*shield,.4,104.6);
    target.y = clamp(target.y + (p.y-marker.y)/nearest*shield,.4,67.6);
  }
  return {at:round(time), until:round(time + duration), duration:round(duration),
    pressureDistance:round(nearest), target};
}

export function touchReady(state,p) {
  return p.control && !p.control.keeperHands && state.time>=p.control.at+clamp(.74-(p.attributes.firstTouch-75)*.012,.45,.95);
}

export function readyToDecide(state,p) {
  if (state.time >= p.nextDecision) return true;
  if (!touchReady(state,p)) return false;
  return state.players.some(q => {
    if (!q.active || q.side===p.side) return false;
    const x=q.x-p.x, y=q.y-p.y, gap=Math.hypot(x,y);
    const closing = -(x*(q.vx-p.vx)+y*(q.vy-p.vy))/Math.max(gap,.01);
    return gap < 2.4 || closing > .5 && gap < 2.4 + Math.min(2,closing*.5);
  });
}

export function updateProgress(state) {
  const b = state.ball;
  if (b.mode !== 'held') return;
  const side = state.lastOwner, x = localPoint(b, side, state).x;
  const progress = state.progress;
  if (!progress || progress.side !== side || progress.restartSerial !== state.restartSerial) {
    state.progress = {side, maxX:x, at:state.time, restartSerial:state.restartSerial};
  } else if (x > progress.maxX + 3) {
    progress.maxX = x;
    progress.at = state.time;
  }
}

export function noteCarry(state, p) {
  const b = state.ball;
  if (!b.carryMark || distance(b.carryMark, p) >= 1) b.carryMark = {x:p.x, y:p.y, at:state.time};
  else if (state.time - b.carryMark.at >= 3 && !b.carryTurn) {
    const from = localPoint(p, p.side, state);
    b.carryTurn = worldPoint({x:clamp(from.x - 3, 2, 103), y:clamp(from.y + (from.y < 34 ? 5 : -5), 2, 66)}, p.side, state);
  }
}
