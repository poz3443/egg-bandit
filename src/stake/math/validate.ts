import { bookSchema, payoutOf, readEvents } from '../events.js';
import { MODE, RTP_PERCENT, targetForMode, targetWeights } from './config.js';

export function validateMath(jsonl: string, csv: string, mode = MODE) {
  const target = targetForMode(mode), weights = targetWeights(mode);
  const lines = jsonl.trim().split('\n'), rows = csv.trim().split('\n');
  if (lines.length !== rows.length || !lines.length) throw new Error('Book/table row count mismatch.');
  let totalWeight = 0n, weightedPayout = 0n, maxWin = 0;
  const tierWeights = new Map<number, bigint>();
  for (let index = 0; index < lines.length; index++) {
    const book = bookSchema.parse(JSON.parse(lines[index]));
    const columns = rows[index].split(',');
    if (columns.length !== 3 || columns.some(value => !/^\d+$/.test(value))) throw new Error('Lookup rows must contain three unsigned integers.');
    const [id, weight, payout] = columns.map(BigInt);
    if (book.id !== index + 1 || id !== BigInt(book.id) || weight <= 0n || weight > (1n << 64n) - 1n || payout !== BigInt(book.payoutMultiplier)) throw new Error('Invalid ID, weight or payout in lookup row.');
    const events = readEvents(book.events, target.payout);
    if (payoutOf(events) !== book.payoutMultiplier) throw new Error('Book payout differs from final event.');
    tierWeights.set(book.payoutMultiplier, (tierWeights.get(book.payoutMultiplier) ?? 0n) + weight);
    totalWeight += weight; weightedPayout += weight * payout;
    maxWin = Math.max(maxWin, book.payoutMultiplier);
  }
  if (totalWeight !== BigInt(weights.total) || weightedPayout !== totalWeight * BigInt(RTP_PERCENT) || maxWin !== target.payout) throw new Error('RTP, weight total or maximum prize is incorrect.');
  for (const tier of [{ payout: 0, weight: weights.loss }, { payout: target.payout, weight: weights.win }]) {
    if (tierWeights.get(tier.payout) !== BigInt(tier.weight)) throw new Error('Prize probability differs from the published table.');
  }
  return { books: lines.length, rtp: RTP_PERCENT / 100, maxWin: maxWin / 100, totalWeight: String(totalWeight) };
}
