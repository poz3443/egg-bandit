import { createHash } from 'node:crypto';
import { EGG_CLASSES, RARITY, revealEgg, type EggClass } from '../../shared/config.js';
import { type Book, type EggEvent, readEvents } from '../events.js';
import { MODE, RTP_PERMILLE, STAKE_MATH_VERSION, targetForMode, targetWeights } from './config.js';

export interface WeightedBook { book: Book; weight: number }
function rngFor(label: string) {
  let cursor = 0;
  return () => createHash('sha256').update(`${STAKE_MATH_VERSION}:${label}:${cursor++}`).digest().readUInt32BE() / 2 ** 32;
}
function pickClass(level: number, random: () => number): EggClass {
  const weights = RARITY.weightsFor(level);
  let pick = random();
  for (const cls of ['normal', 'blue', 'golden'] as const) { pick -= weights[cls]; if (pick < 0) return cls; }
  return 'normal';
}
function winPath(target: number, random: () => number): EggEvent[] {
  for (let retry = 0; retry < 2000; retry++) {
    const classes: EggClass[] = [];
    let min = 1, max = 1;
    for (let level = 1; level <= 90; level++) {
      const cls = pickClass(level, random), [lo, hi] = EGG_CLASSES[cls].growth;
      classes.push(cls); min *= 1 + lo; max *= 1 + hi;
      if (min > target + 1e-9) break;
      if (max + 1e-9 < target) continue;
      let current = 1;
      return classes.map((cls, index) => {
        const remaining = classes.slice(index + 1);
        const restMin = remaining.reduce((p, c) => p * (1 + EGG_CLASSES[c].growth[0]), 1);
        const restMax = remaining.reduce((p, c) => p * (1 + EGG_CLASSES[c].growth[1]), 1);
        const [lo, hi] = EGG_CLASSES[cls].growth;
        const lower = Math.max(1 + lo, target / current / restMax);
        const upper = Math.min(1 + hi, target / current / restMin);
        const toMult = index === classes.length - 1 ? target : current * (lower + random() * (upper - lower));
        const event: EggEvent = { index, type: 'egg', level: index + 1, cls, fromMult: current, toMult, caught: true };
        current = toMult;
        return event;
      });
    }
  }
  throw new Error(`Cannot construct a path to ${target}x`);
}
function lossPath(target: number, random: () => number): EggEvent[] {
  const length = 1 + Math.floor(random() * random() * 7), eggs: EggEvent[] = [];
  let current = 1;
  for (let level = 1; level <= length; level++) {
    const e = revealEgg(current, level, { nextFloat: random });
    const caught = level < length && e.toMult < target;
    eggs.push({ index: level - 1, type: 'egg', level, cls: e.cls, fromMult: current, toMult: e.toMult, caught });
    if (!caught) break;
    current = e.toMult;
  }
  return eggs;
}
export function generateLibrary(mode = MODE): WeightedBook[] {
  const target = targetForMode(mode), weights = targetWeights(mode);
  const output: WeightedBook[] = [];
  for (const { payout, weight, variants } of [
    { payout: 0, weight: weights.loss, variants: 2048 },
    { payout: target.payout, weight: weights.win, variants: 256 },
  ]) {
    const base = Math.floor(weight / variants), extra = weight % variants;
    for (let variant = 0; variant < variants; variant++) {
      const random = rngFor(`${mode}:${payout}:${variant}`);
      const events = payout === 0 ? lossPath(target.payout / 100, random) : winPath(payout / 100, random);
      const book: Book = { id: output.length + 1, payoutMultiplier: payout,
        events: [...events, { index: events.length, type: 'finalWin', amount: payout }] };
      readEvents(book.events, target.payout);
      output.push({ book, weight: base + (variant < extra ? 1 : 0) });
    }
  }
  const total = output.reduce((sum, item) => sum + BigInt(item.weight), 0n);
  const paid = output.reduce((sum, item) => sum + BigInt(item.weight) * BigInt(item.book.payoutMultiplier), 0n);
  // paid is in hundredths of a multiplier, so RTP = paid / (100 * total) = RTP_PERMILLE / 1000.
  if (total !== BigInt(weights.total) || paid * 10n !== BigInt(RTP_PERMILLE) * total) throw new Error('Target distribution has an incorrect RTP.');
  return output;
}
