import {clamp} from './world.js';

const severityShift = {S:-0.18, A:-0.09, B:0, C:0.14};

// Physical outcomes for a foul that has already occurred. SPA, DOGSO, prior
// cautions and referee/coach card modifiers do not enter either calculation.
export function classifyFoulContact({ballChallenge, speed = 0, roughPlay, behind}, roll) {
  const nonBall = ballChallenge === false;
  const pace = clamp((speed - 4) / 10, 0, 1);
  const tendency = roughPlay ? (nonBall ? .38 : .08) : (nonBall ? .018 : .008);
  const danger = tendency + pace * (behind ? .06 : .035);
  if (roll < danger * (roughPlay ? .22 : .12)) return 'highImpact';
  if (roll < danger) return 'dangerous';
  return nonBall ? 'lowImpact' : 'routine';
}

// Game-balance probabilities per contact, before the player's resistance.
// Low-impact tactical contact remains low risk even at high running speed.
export function contactInjuryRisk(level,speed=0,fitness=100,roughPlay=false){
  const pace=clamp((speed-4)/10,0,1),fatigue=clamp((100-fitness)/100,0,1);
  switch(level){
    case 'lowImpact':return .001+.001*pace+.001*fatigue;
    case 'routine':return .0028+.009*pace+.006*fatigue;
    case 'dangerous':return (.060+.050*pace+.025*fatigue) * (roughPlay ? 6.75 : 1);
    case 'highImpact':return (.15+.09*pace+.04*fatigue) * (roughPlay ? 3.55 : 1);
    default:throw new Error('未知的犯规接触等级');
  }
}

// Weights are conditional on an injury already having occurred.
export function rollInjuryRounds(player, cause, impactSpeed, roll, contactLevel) {
  const resistance = severityShift[player.specialAttributes?.injury]
    ?? clamp(((player.injuryRateMultiplier ?? 1) - 1) * 0.30, -0.18, 0.16);
  if (cause === 'lightning') {
    return roll < clamp(0.60 - resistance * 0.5, 0.45, 0.78) ? 2 : 3;
  }
  const fatigue = clamp((65 - (player.fitness ?? 100)) * 0.004, 0, 0.16);
  const impact = cause === 'contact' && impactSpeed >= 6.5 ? 0.06 : 0;
  const shift = clamp(fatigue + impact + resistance, -0.22, 0.30);
  // Tier boundaries are cumulative. Both boundaries move so a dangerous
  // contact increases the share of multi-round absences with the same draw.
  const dangerous=cause==='contact'&&contactLevel==='dangerous',high=cause==='contact'&&contactLevel==='highImpact';
  const ordinaryMinor=clamp(.65-shift,.35,.88);
  const minorCutoff = ordinaryMinor - (high?.32:dangerous?.17:0);
  const ordinaryModerate=Math.min(.96,ordinaryMinor+clamp(.25+shift*.45,.08,.38));
  const moderateCutoff = ordinaryModerate - (high?.35:dangerous?.16:0);
  if (roll < minorCutoff) return 1;
  if (roll < moderateCutoff) return 2;
  return roll < moderateCutoff + (1 - moderateCutoff) * 0.7 ? 3 : 4;
}

export function medicalInjuryDelta(coach) {
  return coach?.tacticEnabled && !(coach.suspendedRounds > 0) ? Math.min(0, coach.injuryMaxRoundsDelta ?? 0) : 0;
}

export function finalInjuryRounds(rawRounds, coachDelta, resistanceCap) {
  const treated = Math.max(1, rawRounds + coachDelta);
  return resistanceCap > 0 ? Math.min(treated, resistanceCap) : treated;
}
