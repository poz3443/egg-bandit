// Each preselected target is a separate published RGS mode, at a 1x cost.
export const STAKE_MATH_VERSION = 'egg-bandit-target-v3';
export const MODE = 'target_200';
export const COST = 1;
// RTP in tenths of a percent (965 = 96.5%), so every weight stays an exact integer.
export const RTP_PERMILLE = 965;
export const RTP_PERCENT = RTP_PERMILLE / 10;
export const MAX_PAYOUT = 1_000_000; // hundredths of multiplier: 10,000x
export const WEIGHT_SCALE = 1_000_000;
// Stake Engine Studio rejects math that breaks any of these limits on upload
// (StakeEngine/math-sdk utils/rgs_verification.py): RTP 96.0%-96.7% after rounding to 4 decimals,
// payouts in steps of 10 hundredths (0.1x), and a standard deviation of at least 0.6 for every 1x-cost mode.
export const STUDIO_LIMITS = { minRtp: 0.96, maxRtp: 0.967, payoutStep: 10, minBaseStd: 0.6, maxWin: 1_000_000, maxCost: 50_000 } as const;
// The lowest target is 1.5x: 1.05x-1.2x are below Studio's 0.6 standard deviation floor, and 1.05x is not a 0.1x step.
export const TARGETS = [150, 200, 300, 500, 1_000, 2_000, 5_000, 10_000, 25_000, 100_000, MAX_PAYOUT]
  .map(payout => ({ mode: `target_${payout}`, payout }));
export function targetForMode(mode: string) {
  const target = TARGETS.find(target => target.mode === mode);
  if (!target) throw new Error('Unknown automatic collection target.');
  return target;
}
export function targetWeights(mode: string) {
  const { payout } = targetForMode(mode);
  const total = payout * WEIGHT_SCALE, win = RTP_PERMILLE * WEIGHT_SCALE / 10;
  return { total, win, loss: total - win };
}
export const targetLabel = (mode: string) => `${(targetForMode(mode).payout / 100).toLocaleString('en-US')}×`;
