import { bookSchema, payoutOf, readEvents } from '../events.js';
import { COST, MODE, RTP_PERMILLE, STUDIO_LIMITS, targetForMode, targetWeights } from './config.js';

export interface LookupRow { weight: bigint; payout: bigint }

// Mirrors Stake Engine Studio's upload checks for one mode (StakeEngine/math-sdk utils/rgs_verification.py).
// Returns one message per problem; Studio does not accept math with any of them.
export function studioIssues(rows: LookupRow[], cost = COST): string[] {
  const issues: string[] = [], step = BigInt(STUDIO_LIMITS.payoutStep);
  const badPayout = rows.find(row => row.payout < 0n || row.payout % step !== 0n);
  if (badPayout) issues.push(`Payout ${badPayout.payout} is not a multiple of ${step} (payouts must use 0.1x steps).`);
  let total = 0n, paid = 0n, paidSquared = 0n, maxWin = 0n;
  for (const { weight, payout } of rows) {
    total += weight; paid += weight * payout; paidSquared += weight * payout * payout;
    if (weight > 0n && payout > maxWin) maxWin = payout;
  }
  if (total <= 0n) return [...issues, 'The sum of weights must be positive.'];
  if (total > (1n << 64n) - 1n) issues.push('The sum of weights exceeds uint64.');
  const mean = Number(paid) / Number(total) / 100;
  // Studio rounds RTP to 4 decimal places (half away from zero) before comparing it.
  const rtp = Math.floor(mean / cost * 1e4 + 0.5) / 1e4;
  if (rtp < STUDIO_LIMITS.minRtp || rtp > STUDIO_LIMITS.maxRtp) {
    issues.push(`RTP ${(mean / cost * 100).toFixed(2)}% is outside ${STUDIO_LIMITS.minRtp * 100}%-${STUDIO_LIMITS.maxRtp * 100}%.`);
  }
  if (Number(maxWin) / 100 > STUDIO_LIMITS.maxWin) issues.push(`Top win ${Number(maxWin) / 100}x exceeds ${STUDIO_LIMITS.maxWin}x.`);
  if (cost > STUDIO_LIMITS.maxCost) issues.push(`Cost ${cost}x exceeds ${STUDIO_LIMITS.maxCost}x.`);
  const std = Math.sqrt(Math.max(0, Number(paidSquared) / Number(total) / 1e4 - mean ** 2)) / cost;
  if (cost === 1 && std < STUDIO_LIMITS.minBaseStd) issues.push(`Standard deviation ${std.toFixed(2)} is below ${STUDIO_LIMITS.minBaseStd} for a 1x-cost mode.`);
  return issues;
}

export function validateMath(jsonl: string, csv: string, mode = MODE) {
  const target = targetForMode(mode), weights = targetWeights(mode);
  const lines = jsonl.trim().split('\n'), rows = csv.trim().split('\n');
  if (lines.length !== rows.length || !lines.length) throw new Error('Book/table row count mismatch.');
  let totalWeight = 0n, weightedPayout = 0n, maxWin = 0;
  const tierWeights = new Map<number, bigint>(), lookup: LookupRow[] = [];
  for (let index = 0; index < lines.length; index++) {
    const book = bookSchema.parse(JSON.parse(lines[index]));
    const columns = rows[index].split(',');
    if (columns.length !== 3 || columns.some(value => !/^\d+$/.test(value))) throw new Error('Lookup rows must contain three unsigned integers.');
    const [id, weight, payout] = columns.map(BigInt);
    if (book.id !== index + 1 || id !== BigInt(book.id) || weight <= 0n || weight > (1n << 64n) - 1n || payout !== BigInt(book.payoutMultiplier)) throw new Error('Invalid ID, weight or payout in lookup row.');
    const events = readEvents(book.events, target.payout);
    if (payoutOf(events) !== book.payoutMultiplier) throw new Error('Book payout differs from final event.');
    tierWeights.set(book.payoutMultiplier, (tierWeights.get(book.payoutMultiplier) ?? 0n) + weight);
    totalWeight += weight; weightedPayout += weight * payout; lookup.push({ weight, payout });
    maxWin = Math.max(maxWin, book.payoutMultiplier);
  }
  // weightedPayout is in hundredths of a multiplier, so RTP = weightedPayout / (100 * totalWeight) = RTP_PERMILLE / 1000.
  if (totalWeight !== BigInt(weights.total) || weightedPayout * 10n !== totalWeight * BigInt(RTP_PERMILLE) || maxWin !== target.payout) throw new Error('RTP, weight total or maximum prize is incorrect.');
  for (const tier of [{ payout: 0, weight: weights.loss }, { payout: target.payout, weight: weights.win }]) {
    if (tierWeights.get(tier.payout) !== BigInt(tier.weight)) throw new Error('Prize probability differs from the published table.');
  }
  const issues = studioIssues(lookup);
  if (issues.length) throw new Error(`Stake Studio would reject ${mode}: ${issues.join(' ')}`);
  return { books: lines.length, rtp: RTP_PERMILLE / 1000, maxWin: maxWin / 100, totalWeight: String(totalWeight) };
}
