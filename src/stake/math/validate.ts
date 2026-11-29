import { bookSchema, payoutOf, readEvents } from '../events.js';
import { costOf, MAX_PAYOUT, MODE, RTP_PERMILLE, STUDIO_LIMITS } from './config.js';

export interface LookupRow { weight: bigint; payout: bigint }

// Mirrors Stake Engine Studio's upload checks for one mode (StakeEngine/math-sdk utils/rgs_verification.py).
// Returns one message per problem; Studio does not accept math with any of them.
export function studioIssues(rows: LookupRow[], cost = 1): string[] {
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

/** Studio's risk checks (warnings that only lower the bet template), with the same formulas as the math SDK. */
export function riskChecks(rows: LookupRow[], cost = 1) {
  const dist = new Map<number, number>();
  const total = Number(rows.reduce((sum, row) => sum + row.weight, 0n));
  for (const { weight, payout } of rows) dist.set(Number(payout) / 100, (dist.get(Number(payout) / 100) ?? 0) + Number(weight) / total);
  let mean = 0, etl40 = 0, etl10k = 0, p5k = 0, p10k = 0;
  for (const [win, q] of dist) { mean += win * q; if (win >= 40 * cost) etl40 += win * q; if (win >= 10_000) { etl10k += win * q; p10k += q; } if (win >= 5_000) p5k += q; }
  let variance = 0; for (const [win, q] of dist) variance += (win - mean) ** 2 * q;
  const ordered = [...dist].sort((a, b) => a[0] - b[0]);
  let cumulative = 0, tailStart = ordered[0][0];
  for (const [win, q] of ordered) { cumulative += q; if (cumulative >= 0.999) { tailStart = win; break; } }
  let tailQ = 0, tailV = 0; for (const [win, q] of ordered) if (win >= tailStart) { tailQ += q; tailV += win * q; }
  const cvar = tailQ ? tailV / tailQ : 0;
  const measures = {
    'Standard deviation': [Math.sqrt(variance) / cost, 60], 'Worst 0.1% relative to cost': [cvar / cost, 700], 'Worst 0.1% absolute': [cvar, 50_000],
    'RTP from 40x cost or more': [etl40 / cost, 0.9], 'RTP from 10,000x or more': [etl10k / cost, 0.8], 'Tail combined': [(etl40 + etl10k) / cost, 1.5],
    'Wins of 5,000x or more': [p5k, 0.05], 'Wins of 10,000x or more': [p10k, 0.01],
  } as const;
  return Object.entries(measures).filter(([, [value, limit]]) => value > limit).map(([name, [value, limit]]) => `${name} ${value.toFixed(3)} > ${limit}`);
}

export function validateMath(jsonl: string, csv: string, mode = MODE) {
  const cost = costOf(mode);
  const lines = jsonl.trim().split('\n'), rows = csv.trim().split('\n');
  if (lines.length !== rows.length || !lines.length) throw new Error('Book/table row count mismatch.');
  let totalWeight = 0n, weightedPayout = 0n, maxWin = 0, hitWeight = 0n;
  const lookup: LookupRow[] = [];
  for (let index = 0; index < lines.length; index++) {
    const book = bookSchema.parse(JSON.parse(lines[index]));
    const columns = rows[index].split(',');
    if (columns.length !== 3 || columns.some(value => !/^\d+$/.test(value))) throw new Error('Lookup rows must contain three unsigned integers.');
    const [id, weight, payout] = columns.map(BigInt);
    if (book.id !== index + 1 || id !== BigInt(book.id) || weight <= 0n || weight > (1n << 64n) - 1n || payout !== BigInt(book.payoutMultiplier)) throw new Error('Invalid ID, weight or payout in lookup row.');
    if (payoutOf(readEvents(book.events, mode)) !== book.payoutMultiplier) throw new Error('Book payout differs from final event.');
    totalWeight += weight; weightedPayout += weight * payout; lookup.push({ weight, payout });
    if (payout > 0n) hitWeight += weight;
    maxWin = Math.max(maxWin, book.payoutMultiplier);
  }
  // weightedPayout is in hundredths, so RTP = weightedPayout / (100 * cost * totalWeight); target RTP_PERMILLE / 1000.
  const target = BigInt(RTP_PERMILLE * cost), error = 10n * weightedPayout - target * totalWeight;
  if ((error < 0n ? -error : error) * 10_000_000n > target * totalWeight) throw new Error('RTP differs from the published RTP.');
  if (maxWin !== MAX_PAYOUT) throw new Error('The maximum win is not reachable.');
  const issues = studioIssues(lookup, cost);
  if (issues.length) throw new Error(`Stake Studio would reject ${mode}: ${issues.join(' ')}`);
  return { books: lines.length, rtp: RTP_PERMILLE / 1000, maxWin: maxWin / 100, cost,
    hitRate: Number(hitWeight * 1_000_000n / totalWeight) / 1e6, risks: riskChecks(lookup, cost), totalWeight: String(totalWeight) };
}
