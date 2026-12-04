export const pricingVersion = 11;

// Model-based gross return per coin staked, before rounding and payout limits.
const returnCents = Object.freeze({winDrawLoss:85, result:85, goals:90, halfFull:88, cards:92});

export function pricePredictionMarkets(probabilities) {
  const rawPayoutRates = {}, payoutRates = {};
  for (const [category, target] of Object.entries(returnCents)) {
    const raw = {}, published = {};
    const halfFull = category === 'halfFull';
    for (const [selection, probability] of Object.entries(probabilities[category])) {
      if (!Number.isFinite(probability) || probability < 0 || probability > 1 + 1e-10) {
        throw new Error('无效的竞猜概率');
      }
      let cents = target / probability;
      // Soften rare half/full paths above 12.00 before reaching the 18.00 ceiling.
      if (halfFull && cents > 1200) cents = 1200 + 200 * Math.log1p((cents - 1200) / 200);
      cents = Math.max(102, Math.min(halfFull ? 1800 : 1200, cents));
      raw[selection] = cents / 100;
      published[selection] = Math.floor(cents + 1e-10) / 100;
    }
    rawPayoutRates[category] = raw;
    payoutRates[category] = published;
  }
  return {rawPayoutRates, payoutRates};
}
