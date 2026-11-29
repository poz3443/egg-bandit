// Egg Bandit "Collect Heist": the bandit grabs eggs into his sack until the dinosaur wakes, then keeps the sack.
// These are the game rules shared by the math generator, the event validator and the rules screen.
export const STAKE_MATH_VERSION = 'egg-bandit-heist-v1';
// RTP in tenths of a percent (965 = 96.5%), so weights and checks stay exact integers.
export const RTP_PERMILLE = 965;
export const RTP_PERCENT = RTP_PERMILLE / 10;
export const MAX_PAYOUT = 500_000; // hundredths of the play amount: the 5,000x win cap
export const MODE = 'base';
export const MODES = [
  { mode: 'base', cost: 1 },     // one heist; 3 golden eggs trigger Free Heists
  { mode: 'bonus', cost: 100 },  // starts straight in Free Heists (bonus buy, confirmed before play)
] as const;
export type ModeName = (typeof MODES)[number]['mode'];
export const COST = 1;
export const costOf = (mode: string) => {
  const entry = MODES.find(item => item.mode === mode);
  if (!entry) throw new Error('Unknown game mode.');
  return entry.cost;
};

// Eggs. Prize values are in hundredths of the play amount; multiplier eggs add to the sack multiplier.
export type EggKind = 'normal' | 'blue' | 'mult' | 'golden';
export const EGG_VALUES: Record<Exclude<EggKind, 'mult'>, readonly number[]> = {
  normal: [10, 20, 30, 50, 100],
  blue: [50, 100, 200, 500],
  golden: [50],
};
export const MULT_ADDS = [1, 2, 3] as const;
export const GOLDEN_TO_TRIGGER = 3;   // golden eggs in one base heist start Free Heists
export const FREE_HEISTS = 8;         // heists awarded by the trigger or the bonus buy
export const MAX_HEISTS = 20;         // each golden egg during Free Heists adds a heist, up to this total
export const MAX_GRABS = 40;          // safety bound on grabs in one heist

// Shown to players in the prize table and rules. A unit test checks every value against the generated library.
// Total win per normal round, as a multiple of the play amount: `to` is exclusive; null means the maximum win.
export const BASE_WIN_CHANCES: readonly { from: number; to: number | null; chance: number }[] = [
  { from: 0, to: 0, chance: 0.6828 }, { from: 0, to: 1, chance: 0.1334 }, { from: 1, to: 2, chance: 0.0834 }, { from: 2, to: 5, chance: 0.0681 },
  { from: 5, to: 10, chance: 0.0227 }, { from: 10, to: 20, chance: 0.0055 }, { from: 20, to: 50, chance: 0.00183 }, { from: 50, to: 100, chance: 0.00112 },
  { from: 100, to: 250, chance: 0.00101 }, { from: 250, to: 1000, chance: 0.00027 }, { from: 1000, to: 5000, chance: 0.000002 }, { from: 5000, to: null, chance: 0.0000004 },
];
export const BASE_HIT_ODDS = 3.15;          // about 1 normal round in 3 wins something
export const FREE_HEISTS_ODDS = 290;        // Free Heists start about once in 290 normal rounds
export const BONUS_RETURN_CHANCE = 0.354;   // Free Heists from the button return at least their 100x about 35% of the time

// Stake Engine Studio rejects math that breaks any of these limits on upload
// (StakeEngine/math-sdk utils/rgs_verification.py): RTP 96.0%-96.7% after rounding to 4 decimals,
// payouts in steps of 10 hundredths (0.1x), and a standard deviation of at least 0.6 for every 1x-cost mode.
export const STUDIO_LIMITS = { minRtp: 0.96, maxRtp: 0.967, payoutStep: 10, minBaseStd: 0.6, maxWin: 1_000_000, maxCost: 50_000 } as const;
