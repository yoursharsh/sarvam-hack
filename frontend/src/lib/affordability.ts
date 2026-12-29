/**
 * Deterministic local affordability projection for instant, zero-API-cost slider feedback.
 * Only when the user explicitly clicks Evaluate does the app invoke Sarvam Prism + 105B.
 */

export type AffordabilityBand = "comfortable" | "tight" | "exceeds";

export interface LocalAffordabilityPreview {
  price: number;
  remainingBefore: number;
  remainingAfter: number;
  dailyBefore: number;
  dailyAfter: number;
  shareOfRemainingPct: number | null;
  equivalentSafeDays: number | null;
  exceedsRemaining: boolean;
  band: AffordabilityBand;
}

export function computeLocalAffordability(
  price: number,
  remainingBudget: number,
  daysRemaining: number
): LocalAffordabilityPreview {
  const safeDays = Math.max(1, Math.round(daysRemaining));
  const cleanPrice = Number.isFinite(price) && price > 0 ? Math.round(price * 100) / 100 : 0;
  const cleanRem = Number.isFinite(remainingBudget) ? Math.round(remainingBudget * 100) / 100 : 0;

  const remainingAfter = Math.round((cleanRem - cleanPrice) * 100) / 100;
  const dailyBefore = cleanRem > 0 ? Math.round(cleanRem / safeDays) : 0;
  const dailyAfter = remainingAfter > 0 ? Math.round(remainingAfter / safeDays) : 0;

  const shareOfRemainingPct =
    cleanRem > 0 ? Math.round((cleanPrice / cleanRem) * 1000) / 10 : null;
  const equivalentSafeDays =
    dailyBefore > 0 ? Math.round((cleanPrice / dailyBefore) * 10) / 10 : null;
  const exceedsRemaining = cleanPrice > cleanRem || cleanRem <= 0;

  let band: AffordabilityBand;
  if (exceedsRemaining || (shareOfRemainingPct !== null && shareOfRemainingPct > 55)) {
    band = "exceeds";
  } else if (shareOfRemainingPct !== null && shareOfRemainingPct > 22) {
    band = "tight";
  } else {
    band = "comfortable";
  }

  return {
    price: cleanPrice,
    remainingBefore: cleanRem,
    remainingAfter,
    dailyBefore,
    dailyAfter,
    shareOfRemainingPct,
    equivalentSafeDays,
    exceedsRemaining,
    band,
  };
}

export function computeSliderMax(remainingBudget: number): number {
  if (!Number.isFinite(remainingBudget) || remainingBudget <= 5000) {
    return 15000;
  }
  // Give comfortable room slightly past remaining budget so users can feel the tipping point
  const scaled = Math.ceil((remainingBudget * 1.15) / 1000) * 1000;
  return Math.max(15000, Math.min(100000, scaled));
}
