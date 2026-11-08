// Each preselected target is a separate published RGS mode, at a 1x cost.
export const STAKE_MATH_VERSION = 'egg-bandit-target-v2';
export const MODE = 'target_200';
export const COST = 1;
export const RTP_PERCENT = 97;
export const MAX_PAYOUT = 1_000_000; // hundredths of multiplier: 10,000x
export const WEIGHT_SCALE = 1_000_000;
export const TARGETS = [105, 110, 120, 150, 200, 300, 500, 1_000, 2_000, 5_000, 10_000, 25_000, 100_000, MAX_PAYOUT]
  .map(payout => ({ mode: `target_${payout}`, payout }));
export function targetForMode(mode: string) {
  const target = TARGETS.find(target => target.mode === mode);
  if (!target) throw new Error('Unknown automatic collection target.');
  return target;
}
export function targetWeights(mode: string) {
  const { payout } = targetForMode(mode);
  const total = payout * WEIGHT_SCALE, win = RTP_PERCENT * WEIGHT_SCALE;
  return { total, win, loss: total - win };
}
export const targetLabel = (mode: string) => `${(targetForMode(mode).payout / 100).toLocaleString('en-US')}×`;
