// YFFM1 Club Finance Rules (v2.4): Fixed-Capacity Dynamic Ticketing, Starting-11 Player Wages,
// Division-Tiered League Match Rewards & Cup Appearance Fees
// - Fixed stadium capacity (30,000 seats) for all clubs; meteor stand is cosmetic only.
// - Home ticket income scales with recent 5-match form (attendance 45%-100%) and league division (A: 0.15 / B: 0.105).
// - Starting-11 player wages scale with final effectiveOverall and league division (Division A = 1.35x Division B).
// - Only post-match starter wages can overdraw the wallet.
// - Division A league match rewards include top-flight broadcast premium (2,200 / 1,900 / 1,600 vs B 1,600 / 1,400 / 1,200).
// - Cup matches grant per-stage cash appearance fees (1,500 / 2,000 / 2,500 / 3,500) to offset starter wages.

export const FIXED_STADIUM_CAPACITY = 30_000;

export function canAffordCoins(balance, cost) {
  return cost === 0 || balance >= cost;
}

export function coinBalanceMarkup(balance) {
  const value = Number(balance ?? 0);
  const text = value.toLocaleString("zh-CN");
  return value < 0 ? `<em class="negative-coin-balance">${text}</em>` : text;
}
export const BASE_ATTENDANCE_RATE = 0.70;
export const MIN_ATTENDANCE_RATE = 0.45;
export const MAX_ATTENDANCE_RATE = 1.00;

export const TICKET_UNIT_PRICE_BY_DIVISION = Object.freeze({
  A: 0.15, // 黄超联赛
  B: 0.105, // 黄冠联赛
});

export const LEAGUE_MATCH_REWARDS_BY_DIVISION = Object.freeze({
  A: Object.freeze({ win: 2200, draw: 1900, loss: 1600 }), // 黄超联赛转播溢价档
  B: Object.freeze({ win: 1600, draw: 1400, loss: 1200 }), // 黄冠联赛基础档
});

export const CUP_APPEARANCE_FEE_BY_STAGE = Object.freeze({
  league: 1200,
  swiss: 1200,
  roundOf16: 1500,
  quarterfinals: 2000,
  semifinals: 2500,
  final: 3500,
});

export const WAGE_TIERS_DIVISION_B = Object.freeze([
  Object.freeze({ maxOvr: 75, wage: 30 }),
  Object.freeze({ maxOvr: 82, wage: 60 }),
  Object.freeze({ maxOvr: 88, wage: 110 }),
  Object.freeze({ maxOvr: 93, wage: 180 }),
  Object.freeze({ maxOvr: Infinity, wage: 260 }),
]);

export const WAGE_DIVISION_MULTIPLIER = Object.freeze({
  A: 1.35, // 黄超联赛整体工资高于黄冠联赛
  B: 1.00,
});

export function leagueMatchRewardForDivision(division, result) {
  const table = String(division ?? "B").toUpperCase() === "A"
    ? LEAGUE_MATCH_REWARDS_BY_DIVISION.A
    : LEAGUE_MATCH_REWARDS_BY_DIVISION.B;
  return Number(table[result] ?? 0);
}

export function cupAppearanceFeeForStage(stage) {
  return Number(CUP_APPEARANCE_FEE_BY_STAGE[String(stage ?? "")] ?? 0);
}

export function dynamicAttendanceRate(form = []) {
  const recent = Array.isArray(form) ? form.slice(-5) : [];
  let delta = 0;
  for (const result of recent) {
    if (result === "W") delta += 0.06;
    else if (result === "D") delta += 0.01;
    else if (result === "L") delta -= 0.04;
  }
  const rate = BASE_ATTENDANCE_RATE + delta;
  return Number(Math.max(MIN_ATTENDANCE_RATE, Math.min(MAX_ATTENDANCE_RATE, rate)).toFixed(2));
}

export function ticketUnitPriceForDivision(division) {
  return String(division ?? "B").toUpperCase() === "A"
    ? TICKET_UNIT_PRICE_BY_DIVISION.A
    : TICKET_UNIT_PRICE_BY_DIVISION.B;
}

export function computeHomeTicketIncome(team, ticketBonusRate = 0) {
  const attendanceRate = dynamicAttendanceRate(team?.form ?? []);
  const attendance = Math.round(FIXED_STADIUM_CAPACITY * attendanceRate);
  const unitPrice = ticketUnitPriceForDivision(team?.division);
  const amount = Math.floor(attendance * Math.round(unitPrice * 1000) * Math.round(100 + 100 * Math.max(0, Number(ticketBonusRate) || 0)) / 100_000);
  return { capacity: FIXED_STADIUM_CAPACITY, attendanceRate, attendance, unitPrice, amount };
}

export function playerMatchWage(effectiveOverall, division = "B") {
  const ovr = Math.max(1, Math.round(Number(effectiveOverall ?? 70)));
  const tier = WAGE_TIERS_DIVISION_B.find((t) => ovr <= t.maxOvr) ?? WAGE_TIERS_DIVISION_B[WAGE_TIERS_DIVISION_B.length - 1];
  const mult = String(division ?? "B").toUpperCase() === "A"
    ? WAGE_DIVISION_MULTIPLIER.A
    : WAGE_DIVISION_MULTIPLIER.B;
  return Math.round((tier.wage * mult) / 5) * 5;
}

export function estimateLineupMatchWage(players = [], division = "B") {
  const starters = (Array.isArray(players) ? players : []).slice(0, 11);
  return starters.reduce((sum, player) => sum + playerMatchWage(player?.effectiveOverall ?? player?.overall ?? 70, division), 0);
}
