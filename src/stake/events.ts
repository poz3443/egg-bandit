import { z } from 'zod';
import { EGG_CLASSES, RARITY } from '../shared/config.js';
import { MAX_PAYOUT, TARGETS } from './math/config.js';

const safeInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const eggEventSchema = z.object({
  index: safeInt, type: z.literal('egg'), level: z.number().int().min(1).max(90),
  cls: z.enum(['normal', 'blue', 'golden']), fromMult: z.number().min(1).max(10000),
  toMult: z.number().min(1).max(10000), caught: z.boolean(),
}).strict();
const finalEventSchema = z.object({ index: safeInt, type: z.literal('finalWin'), amount: safeInt.max(MAX_PAYOUT) }).strict();
export const eventSchema = z.discriminatedUnion('type', [eggEventSchema, finalEventSchema]);
export const bookSchema = z.object({ id: safeInt.positive(), events: z.array(eventSchema).min(2).max(91), payoutMultiplier: safeInt.max(MAX_PAYOUT) }).strict();
export type EggEvent = z.infer<typeof eggEventSchema>;
export type BookEvent = z.infer<typeof eventSchema>;
export type Book = z.infer<typeof bookSchema>;

/** Validate the full book before starting animations or settling a wallet. */
export function readEvents(state: unknown, target?: number): BookEvent[] {
  const events = z.array(eventSchema).min(2).max(91).parse(state);
  let multiplier = 1, caught = true;
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    if (event.index !== index) throw new Error('Invalid event order.');
    if (event.type === 'finalWin') {
      if (index !== events.length - 1) throw new Error('Final result is not last.');
      const validPayouts: number[] = TARGETS.map(tier => tier.payout);
      if (event.amount !== 0 && !validPayouts.includes(event.amount)) throw new Error('Unknown prize multiplier.');
      if (target !== undefined && event.amount !== 0 && event.amount !== target) throw new Error('The prize does not match the selected target.');
      if (event.amount !== (caught ? Math.round(multiplier * 100) : 0)) throw new Error('Result does not match the animation.');
      if (caught && Math.abs(multiplier - event.amount / 100) > 1e-7) throw new Error('Inexact final multiplier.');
    } else {
      if (target !== undefined && (multiplier >= target / 100 - 1e-7 || (event.caught && event.toMult > target / 100 + 1e-7))) throw new Error('The round continued past its collection target.');
      if (!caught || event.level !== index + 1 || index === events.length - 1) throw new Error('Invalid egg sequence.');
      if (Math.abs(event.fromMult - multiplier) > 1e-7) throw new Error('Invalid starting multiplier.');
      if (!RARITY.weightsFor(event.level)[event.cls]) throw new Error('Egg class is unavailable at this level.');
      const growth = event.toMult / event.fromMult - 1, [lo, hi] = EGG_CLASSES[event.cls].growth;
      if (growth < lo - 1e-7 || growth > hi + 1e-7) throw new Error('Egg boost outside its range.');
      caught = event.caught;
      if (caught) multiplier = event.toMult;
    }
  }
  if (events.at(-1)?.type !== 'finalWin') throw new Error('Missing final result.');
  return events;
}
export function payoutOf(events: BookEvent[]): number {
  const last = events.at(-1);
  if (!last || last.type !== 'finalWin') throw new Error('Missing final result.');
  return last.amount;
}
