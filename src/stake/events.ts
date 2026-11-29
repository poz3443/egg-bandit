import { z } from 'zod';
import { EGG_VALUES, FREE_HEISTS, GOLDEN_TO_TRIGGER, MAX_GRABS, MAX_HEISTS, MAX_PAYOUT, MULT_ADDS, type EggKind } from './math/config.js';

// A round is a list of heists. Base play is one heist (plus Free Heists after 3 golden eggs); the bonus mode starts
// in Free Heists. Amounts are hundredths of the play amount. Running values (sack, mult, total) are included so the
// frontend can resume mid-round, and readEvents recomputes every one of them.
const amount = z.number().int().nonnegative().max(MAX_PAYOUT);
const eggKind = z.enum(['normal', 'blue', 'mult', 'golden']);
const index = z.number().int().nonnegative().max(10_000);
export const grabSchema = z.object({
  index, type: z.literal('grab'), egg: eggKind, value: amount, add: z.number().int().nonnegative().max(9),
  sack: amount, mult: z.number().int().min(1).max(500), heists: z.number().int().min(1).max(MAX_HEISTS).optional(),
}).strict();
const wakeSchema = z.object({ index, type: z.literal('wake'), win: amount, total: amount, near: eggKind.optional() }).strict();
const capSchema = z.object({ index, type: z.literal('cap'), win: amount, total: amount }).strict();
const bonusSchema = z.object({ index, type: z.literal('bonus'), heists: z.number().int().min(1).max(MAX_HEISTS) }).strict();
const heistSchema = z.object({ index, type: z.literal('heist'), n: z.number().int().min(1).max(MAX_HEISTS), of: z.number().int().min(1).max(MAX_HEISTS), mult: z.number().int().min(1).max(500) }).strict();
const finalSchema = z.object({ index, type: z.literal('finalWin'), amount }).strict();
export const eventSchema = z.discriminatedUnion('type', [grabSchema, wakeSchema, capSchema, bonusSchema, heistSchema, finalSchema]);
const MAX_EVENTS = 3 + MAX_HEISTS * (MAX_GRABS + 2);
export const bookSchema = z.object({ id: z.number().int().positive(), events: z.array(eventSchema).min(2).max(MAX_EVENTS), payoutMultiplier: amount }).strict();
export type GrabEvent = z.infer<typeof grabSchema>;
export type BookEvent = z.infer<typeof eventSchema>;
export type Book = z.infer<typeof bookSchema>;

/**
 * Validate a complete round before animating it or settling a wallet: every grab must use a legal egg, every running
 * value must add up, heists must start and end in order, the cap must stop the round, and the final win must equal
 * the sum of the heists. `mode` is the published mode the round was played in ('base' or 'bonus').
 */
export function readEvents(state: unknown, mode: string): BookEvent[] {
  if (mode !== 'base' && mode !== 'bonus') throw new Error('Unknown game mode.');
  const events = z.array(eventSchema).min(2).max(MAX_EVENTS).parse(state);
  let total = 0, sack = 0, mult = 1, golden = 0, grabs = 0, open = mode === 'base', inBonus = false, awarded = 0, heistNo = 0, mustCap = false;
  let expect: 'heist' | 'bonus' | 'final' | null = mode === 'bonus' ? 'bonus' : null;
  const fail = (message: string): never => { throw new Error(`Invalid round: ${message}.`); };
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.index !== i) fail('event order');
    if (e.type === 'grab') {
      if (!open || expect || mustCap) fail('grab outside a heist');
      if (++grabs > MAX_GRABS) fail('too many grabs');
      const kind = e.egg as EggKind;
      if (kind === 'mult') {
        if (e.value !== 0 || !(MULT_ADDS as readonly number[]).includes(e.add)) fail('multiplier egg');
        mult += e.add;
      } else {
        if (e.add !== 0 || !EGG_VALUES[kind].includes(e.value)) fail('egg value');
        sack += e.value;
      }
      if (kind === 'golden') {
        if (inBonus) awarded = Math.min(MAX_HEISTS, awarded + 1); else golden++;
      }
      if (e.sack !== sack || e.mult !== mult) fail('sack total');
      if (inBonus ? e.heists !== awarded : e.heists !== undefined) fail('heist count');
      if (total + sack * mult >= MAX_PAYOUT) mustCap = true;
    } else if (e.type === 'wake' || e.type === 'cap') {
      if (!open || expect) fail('heist end outside a heist');
      if (e.type === 'wake') {
        if (mustCap || e.win !== sack * mult) fail('heist win');
      } else if (!mustCap || e.win !== MAX_PAYOUT - total) fail('win cap');
      total += e.win;
      if (e.total !== total) fail('running total');
      open = false; grabs = 0;
      if (e.type === 'cap') expect = 'final';
      else if (inBonus) expect = heistNo < awarded ? 'heist' : 'final';
      else expect = golden >= GOLDEN_TO_TRIGGER ? 'bonus' : 'final';
      if (!inBonus) mult = 1;
      sack = 0;
    } else if (e.type === 'bonus') {
      if (expect !== 'bonus' || inBonus || e.heists !== FREE_HEISTS) fail('Free Heists trigger');
      inBonus = true; awarded = e.heists; mult = 1; expect = 'heist';
    } else if (e.type === 'heist') {
      if (expect !== 'heist' || e.n !== heistNo + 1 || e.of !== awarded || e.mult !== mult) fail('heist start');
      heistNo = e.n; open = true; sack = 0; expect = null;
    } else {
      if (i !== events.length - 1 || expect !== 'final' || e.amount !== total) fail('final win');
    }
  }
  if (events.at(-1)?.type !== 'finalWin') fail('missing final win');
  return events;
}
export function payoutOf(events: BookEvent[]): number {
  const last = events.at(-1);
  if (!last || last.type !== 'finalWin') throw new Error('Missing final result.');
  return last.amount;
}
