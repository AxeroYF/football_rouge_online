// Shared S4 four special card attributes:
// Fixed display order: injury (耐受伤) · stamina (体能) · growth (成长) · loyalty (忠诚)

export const SPECIAL_ATTRIBUTE_KEYS = Object.freeze(["injury", "stamina", "growth", "loyalty"]);
export const SPECIAL_ATTRIBUTE_TIERS = Object.freeze(["S", "A", "B", "C"]);

export const SPECIAL_ATTRIBUTE_LABELS = Object.freeze({
  injury: "耐受伤",
  stamina: "体能",
  growth: "成长",
  loyalty: "忠诚",
});

// Higher overall / higher grade has lower probability of rolling S/A;
// lower overall (C-grade) has higher probability of rolling S/A.
export const SPECIAL_ATTRIBUTE_GRADE_WEIGHTS = Object.freeze({
  S: Object.freeze({ S: 5, A: 15, B: 45, C: 35 }),
  A: Object.freeze({ S: 10, A: 25, B: 45, C: 20 }),
  B: Object.freeze({ S: 18, A: 32, B: 35, C: 15 }),
  C: Object.freeze({ S: 30, A: 35, B: 25, C: 10 }),
});

export const SPECIAL_INJURY_RATE_MULTIPLIER = Object.freeze({
  S: 0.45,
  A: 0.75,
  B: 1.0,
  C: 1.45,
});

export const SPECIAL_INJURY_MAX_ROUNDS = Object.freeze({
  S: 1,
  A: null,
  B: null,
  C: null,
});

export const SPECIAL_STAMINA_DRAIN_MULTIPLIER = Object.freeze({
  S: 0.70,
  A: 0.85,
  B: 1.0,
  C: 1.25,
});

export const SPECIAL_GROWTH_CHANCE = Object.freeze({
  S: 0.22,
  A: 0.12,
  B: 0.05,
  C: 0,
});

export const SPECIAL_GROWTH_CAP_BY_GRADE = Object.freeze({
  S: 1,
  A: 3,
  B: 5,
  C: 8,
});

// Lowered loyalty probabilities per finalized design:
// S: 10% boost (+4%), A: 5% boost (+3%), B: neutral, C: 12% slump (-6%).
export const SPECIAL_LOYALTY_RULES = Object.freeze({
  S: Object.freeze({ boostChance: 0.10, boostMultiply: 1.04, boostPercent: 4, slumpChance: 0, slumpMultiply: 1, slumpPercent: 0 }),
  A: Object.freeze({ boostChance: 0.05, boostMultiply: 1.03, boostPercent: 3, slumpChance: 0, slumpMultiply: 1, slumpPercent: 0 }),
  B: Object.freeze({ boostChance: 0, boostMultiply: 1, boostPercent: 0, slumpChance: 0, slumpMultiply: 1, slumpPercent: 0 }),
  C: Object.freeze({ boostChance: 0, boostMultiply: 1, boostPercent: 0, slumpChance: 0.12, slumpMultiply: 0.94, slumpPercent: -6 }),
});

export function isSpecialAttributeEligible(player) {
  if (!player) return false;
  if (player.grade === "S" || player.legend || player.legendary || player.isLegend) return false;
  if (player.xPlayer || player.grade === "X") return false;
  return true;
}

export function normalizeSpecialTier(value, fallback = "B") {
  const tier = String(value ?? "").trim().toUpperCase();
  return SPECIAL_ATTRIBUTE_TIERS.includes(tier) ? tier : fallback;
}

export function normalizeSpecialAttributes(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    injury: normalizeSpecialTier(raw.injury),
    stamina: normalizeSpecialTier(raw.stamina),
    growth: normalizeSpecialTier(raw.growth),
    loyalty: normalizeSpecialTier(raw.loyalty),
  };
}

export function specialAttributesCode(attrs) {
  const normalized = normalizeSpecialAttributes(attrs);
  if (!normalized) return "";
  return SPECIAL_ATTRIBUTE_KEYS.map((key) => normalized[key]).join("");
}

export function growthCapForPlayer(player) {
  if (!isSpecialAttributeEligible(player)) return 0;
  const grade = String(player?.grade ?? "C").toUpperCase();
  return SPECIAL_GROWTH_CAP_BY_GRADE[grade] ?? SPECIAL_GROWTH_CAP_BY_GRADE.C;
}

function hashSeed(input) {
  let h = 2166136261 >>> 0;
  const text = String(input ?? "");
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function rollTierFromUnit(grade, unit, individualWeights) {
  const weights = individualWeights ?? SPECIAL_ATTRIBUTE_GRADE_WEIGHTS[String(grade ?? "C").toUpperCase()] ?? SPECIAL_ATTRIBUTE_GRADE_WEIGHTS.C;
  const value = Math.max(0, Math.min(99.999999, Number(unit) * 100));
  if (value < weights.S) return "S";
  if (value < weights.S + weights.A) return "A";
  if (value < weights.S + weights.A + weights.B) return "B";
  return "C";
}

export function rollSpecialAttributes(player, rng = Math.random, seedKey = null) {
  if (!isSpecialAttributeEligible(player)) return null;
  const grade = String(player?.grade ?? "C").toUpperCase();
  const result = {};
  for (const key of SPECIAL_ATTRIBUTE_KEYS) {
    const unit = seedKey != null
      ? (hashSeed(`${seedKey}:${key}`) / 0x100000000)
      : Number(rng());
    result[key] = rollTierFromUnit(grade, unit, player.specialWeights?.[key]);
  }
  return result;
}

export function injuryRateMultiplierForAttributes(attrs) {
  const normalized = normalizeSpecialAttributes(attrs);
  if (!normalized) return 1;
  return SPECIAL_INJURY_RATE_MULTIPLIER[normalized.injury] ?? 1;
}

export function injuryMaxRoundsForAttributes(attrs) {
  const normalized = normalizeSpecialAttributes(attrs);
  if (!normalized) return null;
  return SPECIAL_INJURY_MAX_ROUNDS[normalized.injury] ?? null;
}

export function staminaDrainMultiplierForAttributes(attrs) {
  const normalized = normalizeSpecialAttributes(attrs);
  if (!normalized) return 1;
  return SPECIAL_STAMINA_DRAIN_MULTIPLIER[normalized.stamina] ?? 1;
}

export function growthChanceForAttributes(attrs) {
  const normalized = normalizeSpecialAttributes(attrs);
  if (!normalized) return 0;
  return SPECIAL_GROWTH_CHANCE[normalized.growth] ?? 0;
}

export function loyaltyRuleForAttributes(attrs) {
  const normalized = normalizeSpecialAttributes(attrs);
  if (!normalized) return SPECIAL_LOYALTY_RULES.B;
  return SPECIAL_LOYALTY_RULES[normalized.loyalty] ?? SPECIAL_LOYALTY_RULES.B;
}
