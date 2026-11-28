import { mkdirSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { zstdCompressSync, constants } from 'node:zlib';
import { createHash } from 'node:crypto';
import { generateLibrary } from '../../src/stake/math/generate.js';
import { COST, RTP_PERCENT, STAKE_MATH_VERSION, TARGETS, targetWeights } from '../../src/stake/math/config.js';

const folder = 'release/stake/math';
mkdirSync(folder, { recursive: true }); mkdirSync('reports', { recursive: true });
const modes = TARGETS.map(target => ({ name: target.mode, cost: COST, events: `books_${target.mode}.jsonl.zst`, weights: `lookUpTable_${target.mode}_0.csv` }));
const reports = TARGETS.map((target, index) => {
  const library = generateLibrary(target.mode), weights = targetWeights(target.mode);
  const books = Buffer.from(library.map(item => JSON.stringify(item.book)).join('\n') + '\n');
  const compressed = zstdCompressSync(books, { params: { [constants.ZSTD_c_compressionLevel]: 10 } });
  const csv = library.map(({ book, weight }) => `${book.id},${weight},${book.payoutMultiplier}`).join('\n') + '\n';
  writeFileSync(`${folder}/${modes[index].events}`, compressed);
  writeFileSync(`${folder}/${modes[index].weights}`, csv);
  return {
    mode: target.mode, target: target.payout / 100, books: library.length,
    totalWeight: weights.total, rtp: RTP_PERCENT / 100, costMultiplier: COST,
    exactWeightedPayoutHundredths: String(BigInt(weights.win) * BigInt(target.payout)),
    maxWin: target.payout / 100, hitRate: weights.win / weights.total,
    standardDeviation: Math.sqrt(RTP_PERCENT / 100 * target.payout / 100 - (RTP_PERCENT / 100) ** 2),
    distribution: [{ multiplier: 0, probability: weights.loss / weights.total }, { multiplier: target.payout / 100, probability: weights.win / weights.total }],
    exampleEvents: { loss: library[0].book.id, win: library.find(item => item.book.payoutMultiplier === target.payout)!.book.id },
    hashes: { books: createHash('sha256').update(compressed).digest('hex'), lookup: createHash('sha256').update(csv).digest('hex') },
  };
});
writeFileSync(`${folder}/index.json`, JSON.stringify({ modes }, null, 2) + '\n');
// Remove only obsolete generated math artifacts, such as the previous base-mode files.
const expectedFiles = new Set(modes.flatMap(mode => [mode.events, mode.weights]));
for (const file of readdirSync(folder)) {
  if (/^(?:books_[\w]+\.jsonl\.zst|lookUpTable_[\w]+_0\.csv)$/.test(file) && !expectedFiles.has(file)) unlinkSync(`${folder}/${file}`);
}
const report = { version: STAKE_MATH_VERSION, modes: reports, books: reports.reduce((sum, mode) => sum + mode.books, 0) };
writeFileSync('reports/stake-math.json', JSON.stringify(report, null, 2) + '\n');
console.log(`Generated ${report.books} books across ${modes.length} selectable targets, exact ${RTP_PERCENT}% RTP each in ${folder}`);
