import { HEAD_COACH_BY_ID } from "../public/coach-catalog.js";
import { matchAbility } from "../v4/world.js";

const dimensions = ["lineHeight", "press", "compactness", "tempo", "directness", "counterAttack", "width"];

const averageOverall = team => team.players.reduce((sum, player) => sum + matchAbility(player.overall), 0) / Math.max(1, team.players.length);

// All inputs are match copies. The locked input carries the values used by
// the worker, substitutions, replay and settlement, even after a contract ends.
export function applyMatchCoach(team, opponent, competition) {
  const coach = team.headCoach;
  if (!coach?.tacticEnabled || Number(coach.suspendedRounds ?? 0) > 0) return team;
  const modifiers = HEAD_COACH_BY_ID[coach.id]?.engineModifiers ?? {};
  const ownOverall = averageOverall(team), opposingOverall = averageOverall(opponent);
  const qualifies = !modifiers.underdogOvrGap || opposingOverall - ownOverall >= modifiers.underdogOvrGap;
  const teamMultiplier = (qualifies ? modifiers.underdogMultiply ?? 1 : 1) * (competition === "cup" ? modifiers.cupBoostMultiplier ?? 1 : 1);
  const settlementModifiers = Object.fromEntries(Object.entries(modifiers).filter(([key]) =>
    ['postMatchEconomyBonus','ticketBonusRate','sponsorOfferBonusRate'].includes(key) || key.startsWith('scandal')));

  function instructions(plan, mode) {
    if (!qualifies || (coach.id === "mourinho" && mode !== "leading")) return plan;
    const result = { ...plan };
    for (const key of dimensions) {
      const delta = modifiers[key + "Delta"];
      if (delta) result[key] = Math.max(key === "width" ? .45 : 0, Math.min(key === "width" ? 1.2 : 1, plan[key] + delta));
    }
    if (modifiers.duelIntensity) result.duelIntensity = modifiers.duelIntensity;
    if (coach.id === "bielsa") result.marking = "man";
    if (coach.id === "klopp" || coach.id === "rangnick") result.lossReaction = "counterPress";
    if (coach.id === "pep") Object.assign(result, {buildUpRoute:"center", buildUpOutlet:"pivot"});
    if (coach.id === "wenger") result.chanceCreation = "patient";
    if (coach.id === "conte") Object.assign(result, {crossing:"increase", overlap:true});
    if (coach.id === "mourinho") result.pressureEscape = "direct";
    return result;
  }

  function playerWithCoach(player) {
    const wideRole = ["LB", "RB", "LWB", "RWB", "LM", "RM", "LW", "RW"].includes(player.sourceRole ?? player.role);
    const bonuses = qualifies && (coach.id !== "conte" || wideRole) ? modifiers.attributeBonuses : null;
    return { ...player, coachAttributeBonuses:bonuses,
      coachAllAttributes:teamMultiplier,
      injuryRateMultiplier:(player.injuryRateMultiplier ?? 1) * (modifiers.injuryRateMultiplier ?? 1),
      headCoachLoyaltyBoostMultiplier:modifiers.loyaltyBoostMultiplier ?? 1,
      headCoachLoyaltySlumpMultiplier:modifiers.loyaltySlumpMultiplier ?? 1 };
  }
  return { ...team, headCoach:{ ...coach, settlementModifiers, lateMentalityDelta:modifiers.mentalityDelta ?? 0, staminaDrainMultiplier:modifiers.staminaDrainMultiplier ?? 1,
      injuryMaxRoundsDelta:modifiers.injuryMaxRoundsDelta ?? 0,
      growthChanceMultiplierBC:modifiers.growthChanceMultiplierBC ?? 1, growthMinMinutes:modifiers.growthMinMinutes ?? 30,
      blackWhistleWeight:modifiers.blackWhistleWeight ?? 1, cardToleranceMultiplier:modifiers.cardToleranceMultiplier ?? 1 },
    instructions:instructions(team.instructions, "normal"),
    scorePlans:Object.fromEntries(Object.entries(team.scorePlans).map(([mode, plan]) => [mode, instructions(plan, mode)])),
    players:team.players.map(playerWithCoach), bench:team.bench.map(playerWithCoach) };
}
