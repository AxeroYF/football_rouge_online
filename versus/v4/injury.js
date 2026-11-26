import {clamp} from './world.js';

const severityShift = {S:-0.18, A:-0.09, B:0, C:0.14};

// Weights are conditional on an injury already having occurred.
export function rollInjuryRounds(player, cause, impactSpeed, roll) {
  const resistance = severityShift[player.specialAttributes?.injury]
    ?? clamp(((player.injuryRateMultiplier ?? 1) - 1) * 0.30, -0.18, 0.16);
  if (cause === 'lightning') {
    return roll < clamp(0.60 - resistance * 0.5, 0.45, 0.78) ? 2 : 3;
  }
  const fatigue = clamp((65 - (player.fitness ?? 100)) * 0.004, 0, 0.16);
  const impact = cause === 'contact' && impactSpeed >= 6.5 ? 0.06 : 0;
  const shift = clamp(fatigue + impact + resistance, -0.22, 0.30);
  const minorCutoff = clamp(0.65 - shift, 0.35, 0.88);
  const moderateCutoff = Math.min(0.96, minorCutoff + clamp(0.25 + shift * 0.45, 0.08, 0.38));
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
