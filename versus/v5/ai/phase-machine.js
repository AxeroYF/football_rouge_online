import {distance, localPoint, playerByKey, round} from '../../v4/world.js';
import {effectiveTactics} from '../../v4/tactical-plan.js';

export const PHASES = Object.freeze([
  'BUILD_UP', 'PROGRESSION', 'FINAL_THIRD', 'ATTACK_TRANSITION',
  'HIGH_PRESS', 'MID_LOW_BLOCK', 'DEFENSE_TRANSITION',
]);

export function possessionSide(state) {
  return playerByKey(state, state.ball.holder)?.side ?? state.ball.flight?.side ?? state.lastOwner;
}

export function counterPressActive(state,side) {
  const t=state.transition;
  return t?.from===side && t.lossMode==='counterPress' && state.time<t.at+(t.counterPressSeconds??3);
}

export function pressingTrigger(state,side,tactics,ball=localPoint(state.ball,side,state)) {
  if (tactics.pressTrigger==='ownHalf') return ball.x<52.5;
  if (tactics.pressTrigger==='wide') return ball.y<15 || ball.y>53;
  if (tactics.pressTrigger==='backPass') {
    const pass=state.lastPass;
    return pass?.side===1-side && pass.backward && state.time-pass.at<4;
  }
  return true;
}

export function changePossession(state, side, time, cause) {
  if (side === state.lastOwner) return null;
  const from = state.lastOwner;
  const tactics = effectiveTactics(state, from);
  const nearby = state.players.filter(p => p.active && p.side === from && p.role !== 'GK' && distance(p, state.ball) < 16);
  const canPress = nearby.length >= 2 && (tactics.lossReaction === 'counterPress' ||
    tactics.press >= .7 && nearby.filter(p => distance(p, state.ball) < 9).length >= 3);
  const lossMode = tactics.lossReaction !== 'regroup' && canPress ? 'counterPress' : 'regroup';
  const coach = state.input.teams[from].headCoach;
  const extended = lossMode === 'counterPress' && coach?.tacticEnabled && coach.id === 'klopp';
  state.transition = {
    id: ++state.transitionSerial, from, to:side, at:round(time), until:round(time + (extended ? 6 : 5)),
    lossMode, ...(extended ? {counterPressSeconds:6} : {}),
    point:{x:state.ball.x, y:state.ball.y}, cause,
  };
  state.lastOwner = side;
  return state.transition;
}

export function phaseFor(state, side, owner, previous) {
  if (state.transition && state.time < state.transition.until) {
    return side === owner ? 'ATTACK_TRANSITION' : 'DEFENSE_TRANSITION';
  }
  const x = localPoint(state.ball, side, state).x;
  if (side === owner) {
    if (x < (previous === 'BUILD_UP' ? 38 : 33)) return 'BUILD_UP';
    if (x > (previous === 'FINAL_THIRD' ? 67 : 72)) return 'FINAL_THIRD';
    return 'PROGRESSION';
  }
  const tactics = effectiveTactics(state, side);
  if (tactics.press >= .65 && x > (previous === 'HIGH_PRESS' ? 46 : 51) && pressingTrigger(state,side,tactics)) return 'HIGH_PRESS';
  return 'MID_LOW_BLOCK';
}
