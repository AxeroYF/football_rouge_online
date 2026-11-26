// YFFM1 Loan Market Rules (Phase 1 Minimal Closed Loop):
// - Open all season (no round cutoff), single-season card usage loan (ownership stays with parent club).
// - No same-pair club limit (encourages satellite clubs); per-club active caps: max 5 in / 5 out.
// - Borrower pays 100% of post-match starter wages at borrower's league division rate.
// - Parent-club avoidance clause enabled by default (cannot play against parent club).
// - X-grade players cannot be loaned; loaned cards are locked from enhance/recycle/list/trade until auto-return at season end.

export const LOAN_FEE_MIN_RATE = 0.05;
export const LOAN_FEE_MAX_RATE = 0.40;
export const LOAN_FEE_ABSOLUTE_MIN = 100;
export const LOAN_FEE_ABSOLUTE_MAX_FLOOR = 1000;
export const LOAN_MAX_ACTIVE_IN = 5;
export const LOAN_MAX_ACTIVE_OUT = 5;

export function computeLoanFeeBounds(baseRefValue, cardValueMultiplier = 1) {
  const ref = Math.max(0, Number(baseRefValue ?? 0)) * Math.max(1, Number(cardValueMultiplier ?? 1));
  const minFee = Math.max(LOAN_FEE_ABSOLUTE_MIN, Math.round((ref * LOAN_FEE_MIN_RATE) / 50) * 50);
  const maxFee = Math.max(LOAN_FEE_ABSOLUTE_MAX_FLOOR, minFee, Math.round((ref * LOAN_FEE_MAX_RATE) / 50) * 50);
  const suggestedFee = Math.max(minFee, Math.min(maxFee, Math.round((ref * 0.15) / 50) * 50));
  return { referenceValue: Math.round(ref), minFee, maxFee, suggestedFee };
}

export function validateLoanFee(feeValue, bounds) {
  const fee = Number(feeValue);
  if (!Number.isSafeInteger(fee) || fee < bounds.minFee || fee > bounds.maxFee) {
    return {
      ok: false,
      error: `租借费必须为 ${bounds.minFee.toLocaleString("zh-CN")} 至 ${bounds.maxFee.toLocaleString("zh-CN")} 金币之间的整数`,
    };
  }
  return { ok: true, fee };
}
