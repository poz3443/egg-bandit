import { createHash } from 'node:crypto';
import { type Book, type BookEvent, readEvents } from '../events.js';
import { costOf, FREE_HEISTS, GOLDEN_TO_TRIGGER, MAX_GRABS, MAX_HEISTS, MAX_PAYOUT, MODE, RTP_PERMILLE, STAKE_MATH_VERSION, type EggKind } from './config.js';

export interface WeightedBook { book: Book; weight: number }
type WithoutIndex<T> = T extends unknown ? Omit<T, 'index'> : never;
type Table<T> = readonly (readonly [T, number])[];
export interface Params {
  wakeFirst: { base: number; bonus: number };   // chance the dino wakes before the first grab of a heist
  wakeStep: { base: [number, number, number]; bonus: [number, number, number] };  // later grabs: start, growth per grab, max
  eggs: { base: Table<EggKind>; bonus: Table<EggKind> };
  normal: Table<number>; blue: Table<number>; mult: Table<number>;
}
// Probabilities used to generate the library. The published weights, not these, decide live outcomes.
export const PARAMS: Params = {
  wakeFirst: { base: 0.62, bonus: 0.16 },
  wakeStep: { base: [0.27, 0.045, 0.75], bonus: [0.19, 0.035, 0.6] },
  eggs: {
    base: [['normal', 59], ['blue', 16], ['mult', 11], ['golden', 14]],
    bonus: [['normal', 52], ['blue', 20], ['mult', 20], ['golden', 8]],
  },
  normal: [[10, 30], [20, 28], [30, 20], [50, 15], [100, 7]],
  blue: [[50, 45], [100, 30], [200, 17], [500, 8]],
  mult: [[1, 70], [2, 24], [3, 6]],
};
// Settings for the rare-win groups: legal rounds generated with luckier egg tables but the normal wake rhythm, so
// big totals come from multipliers and blue eggs rather than unusually long heists (they stay quick to watch).
const LUCKY: Params = {
  ...PARAMS,
  wakeFirst: { base: 0.08, bonus: 0.12 },
  wakeStep: { base: [0.2, 0.03, 0.6], bonus: [0.18, 0.03, 0.55] },
  eggs: { base: [['normal', 15], ['blue', 30], ['mult', 15], ['golden', 40]], bonus: [['normal', 10], ['blue', 38], ['mult', 44], ['golden', 8]] },
  mult: [[1, 30], [2, 35], [3, 35]],
  blue: [[50, 10], [100, 25], [200, 35], [500, 30]],
};
// Natural rounds per mode, plus fixed groups of legal rounds that the natural sample rarely reaches: the max win, and
// big wins up to it, so every win size up to the cap is obtainable. Each group's total chance is 1 in `odds`.
export const LIBRARY = {
  base: { rounds: 120_000, groups: [{ min: MAX_PAYOUT, max: MAX_PAYOUT, books: 12, odds: 2_500_000 }, { min: 100_000, max: MAX_PAYOUT - 10, books: 30, odds: 500_000 }] },
  bonus: { rounds: 15_000, groups: [{ min: MAX_PAYOUT, max: MAX_PAYOUT, books: 12, odds: 25_000 }, { min: 200_000, max: MAX_PAYOUT - 10, books: 30, odds: 10_000 }] },
} as const;

// sfc32 seeded from SHA-256: fast, reproducible and independent per mode and purpose.
export function rngFor(label: string) {
  const h = createHash('sha256').update(`${STAKE_MATH_VERSION}:${label}`).digest();
  let a = h.readUInt32BE(0), b = h.readUInt32BE(4), c = h.readUInt32BE(8), d = h.readUInt32BE(12);
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); d = (d + 1) | 0;
    const r = (t + d) | 0; c = (c + r) | 0;
    return (r >>> 0) / 4294967296;
  };
}
function pick<T>(random: () => number, table: Table<T>): T {
  const total = table.reduce((sum, [, w]) => sum + w, 0);
  let r = random() * total;
  for (const [value, w] of table) { r -= w; if (r < 0) return value; }
  return table[table.length - 1][0];
}

/** Simulate one complete round under the game rules. Every round it produces passes readEvents. */
export function simulateRound(mode: string, random: () => number, P: Params = PARAMS): BookEvent[] {
  const events: BookEvent[] = [];
  const push = (event: WithoutIndex<BookEvent>) => events.push({ ...event, index: events.length } as BookEvent);
  let total = 0, capped = false;
  const heist = (inBonus: boolean, state: { mult: number; awarded: number }) => {
    let sack = 0, golden = 0;
    const mult = () => state.mult;
    for (let grab = 1; grab <= MAX_GRABS; grab++) {
      const [start, growth, max] = P.wakeStep[inBonus ? 'bonus' : 'base'];
      const wake = grab === 1 ? P.wakeFirst[inBonus ? 'bonus' : 'base'] : Math.min(max, start + growth * (grab - 2));
      if (random() < wake || grab === MAX_GRABS) {
        const win = sack * mult(); total += win;
        push({ type: 'wake', win, total, ...(sack === 0 ? { near: pick(random, P.eggs[inBonus ? 'bonus' : 'base']) } : {}) });
        return golden;
      }
      const egg = pick(random, P.eggs[inBonus ? 'bonus' : 'base']);
      let value = 0, add = 0;
      if (egg === 'mult') { add = pick(random, P.mult); state.mult += add; }
      else value = egg === 'normal' ? pick(random, P.normal) : egg === 'blue' ? pick(random, P.blue) : 50;
      if (egg === 'golden') { if (inBonus) state.awarded = Math.min(MAX_HEISTS, state.awarded + 1); else golden++; }
      sack += value;
      push({ type: 'grab', egg, value, add, sack, mult: mult(), ...(inBonus ? { heists: state.awarded } : {}) });
      if (total + sack * mult() >= MAX_PAYOUT) {
        const win = MAX_PAYOUT - total; total = MAX_PAYOUT; capped = true;
        push({ type: 'cap', win, total });
        return golden;
      }
    }
    throw new Error('Heist did not end.');
  };
  const freeHeists = () => {
    const state = { mult: 1, awarded: FREE_HEISTS };
    push({ type: 'bonus', heists: FREE_HEISTS });
    for (let n = 1; n <= state.awarded && !capped; n++) {
      push({ type: 'heist', n, of: state.awarded, mult: state.mult });
      heist(true, state);
    }
  };
  if (mode === 'bonus') freeHeists();
  else {
    const golden = heist(false, { mult: 1, awarded: 0 });
    if (!capped && golden >= GOLDEN_TO_TRIGGER) freeHeists();
  }
  push({ type: 'finalWin', amount: total });
  return events;
}

function bisect(f: (x: number) => number, lo: number, hi: number) {
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) hi = mid; else lo = mid; }
  return (lo + hi) / 2;
}

/**
 * Build the weighted library for a mode. Identical rounds are merged and weighted by how often they occurred.
 * Base: extra weight on the 0x outcome sets the RTP. Bonus: an exponential tilt sets it. Max-win rounds get a fixed
 * chance from LIBRARY.groups. The result has RTP_PERMILLE/1000 RTP to within one part in a billion.
 */
export function generateLibrary(mode = MODE): WeightedBook[] {
  const cost = costOf(mode), spec = LIBRARY[mode as keyof typeof LIBRARY];
  if (!spec) throw new Error('Unknown game mode.');
  const counts = new Map<string, { events: BookEvent[]; count: number; payout: number }>();
  const random = rngFor(`${mode}:natural`);
  for (let i = 0; i < spec.rounds; i++) {
    const events = simulateRound(mode, random), key = JSON.stringify(events);
    const found = counts.get(key);
    if (found) found.count++; else counts.set(key, { events, count: 1, payout: (events.at(-1) as { amount: number }).amount });
  }
  const natural = [...counts.values()];
  const lucky = rngFor(`${mode}:groups`);
  const groups = spec.groups.map(group => {
    const books: BookEvent[][] = [], seen = new Set<string>();
    for (let tries = 0; books.length < group.books; tries++) {
      if (tries > 3_000_000) throw new Error('Could not build the rare-win rounds.');
      const events = simulateRound(mode, lucky, LUCKY), payout = (events.at(-1) as { amount: number }).amount, key = JSON.stringify(events);
      if (payout >= group.min && payout <= group.max && !seen.has(key)) { seen.add(key); books.push(events); }
    }
    const average = books.reduce((sum, events) => sum + (events.at(-1) as { amount: number }).amount, 0) / books.length;
    return { books, odds: group.odds, average };
  });
  const target = RTP_PERMILLE / 10 * cost;   // mean payout in hundredths of the play amount: 96.5 per 1x of cost
  const SCALE = 1_000_000;
  const groupMean = groups.reduce((sum, g) => sum + g.average / g.odds, 0), groupShare = groups.reduce((sum, g) => sum + 1 / g.odds, 0);
  let weights: number[], totalWeight: number;
  if (mode === 'base') {
    // Total weight T with paid + T·Σ(average/odds) = target·T; the rest of T beyond the natural weight goes on 0x.
    const paid = natural.reduce((sum, b) => sum + b.count * b.payout, 0) * SCALE;
    totalWeight = paid / (target - groupMean);
    const naturalWeight = natural.reduce((sum, b) => sum + b.count, 0) * SCALE;
    const extraZero = totalWeight - naturalWeight - totalWeight * groupShare;
    if (extraZero < 0) throw new Error('Natural base RTP is below the target; adjust PARAMS.');
    const zero = natural.filter(b => b.payout === 0), zeroCount = zero.reduce((sum, b) => sum + b.count, 0);
    weights = natural.map(b => b.count * SCALE + (b.payout === 0 ? extraZero * b.count / zeroCount : 0));
  } else {
    // Exponential tilt w = count * e^(λ·payout) so that the mean, including the fixed groups, hits the target.
    const wanted = (target - groupMean) / (1 - groupShare);
    const maxPayout = Math.max(...natural.map(b => b.payout));
    const mean = (lambda: number) => {
      let a = 0, b = 0;
      for (const book of natural) { const w = book.count * Math.exp(lambda * (book.payout - maxPayout / 2) / maxPayout); a += w; b += w * book.payout; }
      return b / a;
    };
    const lambda = bisect(l => mean(l) - wanted, -60, 60);
    const raw = natural.map(b => b.count * Math.exp(lambda * (b.payout - maxPayout / 2) / maxPayout));
    const rawTotal = raw.reduce((sum, w) => sum + w, 0), naturalTotal = spec.rounds * SCALE;
    weights = raw.map(w => w / rawTotal * naturalTotal);
    totalWeight = naturalTotal / (1 - groupShare);
  }
  const output: WeightedBook[] = [];
  const add = (events: BookEvent[], weight: number) => {
    const payoutMultiplier = (events.at(-1) as { amount: number }).amount;
    output.push({ book: { id: output.length + 1, events, payoutMultiplier }, weight: Math.max(1, Math.round(weight)) });
  };
  natural.forEach((b, i) => add(b.events, weights[i]));
  for (const group of groups) for (const events of group.books) add(events, totalWeight / group.odds / group.books.length);
  // Rounding leaves a tiny RTP error; correct it on the heaviest 0x (base) or lightest-paying (bonus) book.
  const sumW = output.reduce((s, b) => s + BigInt(b.weight), 0n), sumP = output.reduce((s, b) => s + BigInt(b.weight) * BigInt(b.book.payoutMultiplier), 0n);
  const fixIndex = mode === 'base' ? output.findIndex(b => b.book.payoutMultiplier === 0) : output.reduce((best, b, i) => b.book.payoutMultiplier < output[best].book.payoutMultiplier ? i : best, 0);
  const fixPayout = BigInt(output[fixIndex].book.payoutMultiplier);
  // Solve sumP + d*fixPayout = target*(sumW + d) for the weight change d (in whole weight units).
  const t = BigInt(RTP_PERMILLE * cost);   // target mean = t/10 hundredths
  const numerator = t * sumW - 10n * sumP, denominator = 10n * fixPayout - t;
  if (denominator !== 0n) output[fixIndex].weight = Math.max(1, output[fixIndex].weight + Number(numerator / denominator));
  for (const { book } of output) readEvents(book.events, mode);
  return output;
}
