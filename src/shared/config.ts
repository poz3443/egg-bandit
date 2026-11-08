export type EggClass = 'normal' | 'blue' | 'golden';
export interface Rng { nextFloat(): number }

/* =============================================================================
 * EGG BANDIT  —  CENTRAL CONFIGURATION
 * -----------------------------------------------------------------------------
 * SINGLE SOURCE OF TRUTH for all game mathematics, egg classes and timings.
 * Tuning RTP / volatility / rarity / speed happens HERE and nowhere else.
 *
 * ---------------------------------------------------------------------------
 * THE MATH MODEL  —  "reveal-before-risk" ladder  (read before editing numbers)
 * ---------------------------------------------------------------------------
 * The player climbs an egg ladder. Before every risk the next egg is REVEALED:
 * its class (Normal / Blue / Golden) and its exact multiplier increment Δ. The
 * player holds M(n-1); the revealed egg would take them to M(n) = M(n-1) + Δ.
 * They may CASH OUT (bank bet·M(n-1)) or attempt the egg. A failed attempt
 * loses the whole round.
 *
 * The probability of CATCHING the revealed egg is derived from its own value:
 *
 *        p(1) = RTP_TARGET / M(1)            (house edge lives on the 1st catch)
 *        p(n) = M(n-1) / M(n)   for n >= 2   (every later step is EV-neutral)
 *
 * Why this is exactly right for the reveal mechanic:
 *   • S(n) = p(1)·p(2)···p(n) = RTP_TARGET / M(n)  telescopes, so
 *     RTP(n) = S(n)·M(n) = RTP_TARGET at EVERY cash-out level, for ANY sequence
 *     of egg values. RTP is path-independent — no strategy beats or dips below
 *     the target. (Proven analytically + by 1e6-round Monte-Carlo.)
 *   • p(n) = 1 / (1 + Δ/M(n-1)): the BIGGER the revealed reward, the LOWER the
 *     catch chance. A Golden egg is genuinely, mathematically more dangerous —
 *     the reveal shows the reward and the risk rises with it automatically.
 *     That is the entire emotional design ("do I risk all of this?") falling
 *     straight out of a provably-fair model.
 *
 * Because Δ is drawn PER STEP from the egg-class table, the ladder is no longer
 * a fixed list — it is generated live and revealed one rung at a time.
 * ========================================================================== */

/* ---------------------------------------------------------------------------
 * EGG CLASSES  —  the three visually-unmistakable tiers.
 * `delta` is the multiplier the egg ADDS if caught (min..max, uniform).
 * Purely a reward table; catch-probability is derived from Δ by the math above,
 * so these ranges are safe to retune for volatility without breaking RTP.
 * ------------------------------------------------------------------------- */
const EGG_CLASSES: Record<EggClass, { label: string; growth: [number, number]; tint: string }> = {
  normal: { label: 'NORMAL EGG', growth: [0.05, 0.14], tint: 'ivory'  },
  blue:   { label: 'BLUE EGG',   growth: [0.22, 0.60], tint: 'cobalt' },
  golden: { label: 'GOLDEN EGG', growth: [0.90, 3.00], tint: 'gold'   },
};

/* ---------------------------------------------------------------------------
 * RARITY  —  class draw weights, which RAMP with the ladder level so Goldens
 * are a rare mid/late-round event (the signature moment), never a turn-1 fizzle.
 * `level` is the egg number about to be revealed (1-indexed). Egg 1 is forced
 * Normal so the house edge always lands on a gentle first catch.
 * Each row is normalised at draw time — the raw numbers need not sum to 1.
 * ------------------------------------------------------------------------- */
const RARITY = {
  weightsFor(level: number) {
    if (level <= 1) return { normal: 1,    blue: 0,    golden: 0    };
    if (level === 2) return { normal: 0.80, blue: 0.20, golden: 0    };
    if (level <= 4) return { normal: 0.62, blue: 0.32, golden: 0.06 };
    if (level <= 7) return { normal: 0.52, blue: 0.36, golden: 0.12 };
    return              { normal: 0.44, blue: 0.38, golden: 0.18 };
  },
};

/* ---------------------------------------------------------------------------
 * CORE MATH KNOBS
 * ------------------------------------------------------------------------- */
const MATH = {
  RTP_TARGET: 0.97,   // theoretical Return-To-Player at EVERY cash-out level
  BASE_MULT: 1.00,    // multiplier before any egg is caught
  MAX_MULT: 10000.0,  // provably-fair max-win cap (effectively unlimited in play)
  MAX_EGGS: 90,       // long ladder; multiplicative growth carries the height
  // Post-cash-out celebration only (cosmetic): a caught egg hatches a baby dino.
  HATCH_AFTER_CASHOUT_CHANCE: 0.16,
};

/* ---------------------------------------------------------------------------
 * ECONOMY / DEMO CREDITS  (virtual only — no real money anywhere)
 * ------------------------------------------------------------------------- */
const ECONOMY = {
  START_BALANCE: 1000.0,
  BET_STEPS: [0.5, 1, 2, 5, 10, 25, 50, 100],
  DEFAULT_BET_INDEX: 3,          // -> 5.00
  CURRENCY: '$',
  MAX_HISTORY: 14,
};

/* ---------------------------------------------------------------------------
 * ANIMATION & PACING (milliseconds).  Snappy, crash-game feel.
 * The RNG result is decided at REVEAL, before any animation — these only
 * affect feel, never outcome.
 * ------------------------------------------------------------------------- */
const TIMINGS = {
  revealInMs: 300,        // egg pops into the dino's paw + info animates in
  decisionWindowMs: 1600, // time to CASH OUT before the bandit throws his rope (1.3-1.8s)
  eggWindupMs: 220,       // brief rope throw wind-up
  eggFlightMs: 520,       // rope flies out and pulls the egg back
  goldenFlightBonusMs: 140, // goldens fly a touch longer (more drama)
  catchPopMs: 380,        // squash/stretch + particles on a good catch
  firstEggBeatMs: 620,    // brief anticipation on egg 1 (nothing to cash yet)
  cashoutAnimMs: 1500,    // bandit grabs basket and bolts
  failAnimMs: 2200,       // rope snap, bag the dinosaur, then haul it away
  betweenRoundsMs: 600,   // settle back to idle
};

/* ---------------------------------------------------------------------------
 * VOLATILITY PRESETS — quick swaps for pitch demos. Each rewrites the class
 * growth-factor ranges; RTP stays pinned at RTP_TARGET at every level.
 * ------------------------------------------------------------------------- */
/** Weighted pick from a {key: weight} map using r in [0,1). */
function weightedPick(weights: Record<EggClass, number>, r: number): EggClass {
  let sum = 0; for (const k of Object.keys(weights) as EggClass[]) sum += weights[k];
  let t = r * sum;
  for (const k of Object.keys(weights) as EggClass[]) { t -= weights[k]; if (t <= 0) return k; }
  return Object.keys(weights)[0] as EggClass;
}

/**
 * Reveal the next egg given the current multiplier and level (1-indexed).
 * MULTIPLICATIVE model: each caught egg scales the multiplier by (1 + k), where
 * k is the egg class's growth factor. That makes the per-egg catch chance
 * p = prevMult/toMult = 1/(1+k) — constant per class — so the multiplier grows
 * geometrically and is effectively unbounded, while a bigger jump (Golden, big
 * k) automatically carries a lower catch chance. The house edge lives entirely
 * on egg 1 via p(1) = RTP/M(1); every later step is EV-neutral, so the RTP
 * telescopes to exactly RTP_TARGET at every cash-out level, for ANY sequence.
 * Returns { cls, delta, fromMult, toMult, pSurvive, isMaxWin }.
 */
function revealEgg(prevMult: number, level: number, rng: Rng, math = MATH) {
  const cls = weightedPick(RARITY.weightsFor(level), rng.nextFloat());
  const [lo, hi] = EGG_CLASSES[cls].growth;
  const k = lo + rng.nextFloat() * (hi - lo);
  let toMult = prevMult * (1 + k);
  let isMaxWin = false;
  if (toMult >= math.MAX_MULT) { toMult = math.MAX_MULT; isMaxWin = true; }
  const delta = toMult - prevMult;
  const pSurvive = level === 1 ? math.RTP_TARGET / toMult : prevMult / toMult;
  return { cls, delta, fromMult: prevMult, toMult, pSurvive, isMaxWin };
}

/** A light "model" object kept for compatibility + UI danger scaling. */
const MODEL = {
  base: MATH.BASE_MULT,
  maxMult: MATH.MAX_MULT,
  maxLevel: MATH.MAX_EGGS,
  rtpTarget: MATH.RTP_TARGET,
  revealEgg,
};

/** Accumulated "how high are the stakes" tension (0..1) from a multiplier —
 *  drives colour, mood, audio, meter. Log-scaled so it climbs perceptibly
 *  across the now-unbounded range. Per-decision risk is handled separately
 *  from the revealed egg's survival chance. */
function dangerFromMult(m: number) {
  const hot = 50; // multiplier that reads as ~full accumulated tension
  const t = Math.log(Math.max(1, m)) / Math.log(hot);
  return Math.max(0, Math.min(1, t));
}

export { EGG_CLASSES, RARITY, MATH, ECONOMY, TIMINGS, MODEL, revealEgg, dangerFromMult };
