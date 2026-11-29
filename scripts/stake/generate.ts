import { mkdirSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { zstdCompressSync, constants } from 'node:zlib';
import { createHash } from 'node:crypto';
import { generateLibrary } from '../../src/stake/math/generate.js';
import { MAX_PAYOUT, MODES, RTP_PERCENT, STAKE_MATH_VERSION } from '../../src/stake/math/config.js';

const folder = 'release/stake/math';
mkdirSync(folder, { recursive: true }); mkdirSync('reports', { recursive: true });
const modes = MODES.map(({ mode, cost }) => ({ name: mode, cost, events: `books_${mode}.jsonl.zst`, weights: `lookUpTable_${mode}_0.csv` }));
const reports = modes.map(mode => {
  const library = generateLibrary(mode.name);
  const books = Buffer.from(library.map(item => JSON.stringify(item.book)).join('\n') + '\n');
  const compressed = zstdCompressSync(books, { params: { [constants.ZSTD_c_compressionLevel]: 10 } });
  const csv = library.map(({ book, weight }) => `${book.id},${weight},${book.payoutMultiplier}`).join('\n') + '\n';
  writeFileSync(`${folder}/${mode.events}`, compressed);
  writeFileSync(`${folder}/${mode.weights}`, csv);
  const total = library.reduce((sum, item) => sum + item.weight, 0);
  const share = (test: (payout: number) => boolean) => library.filter(item => test(item.book.payoutMultiplier)).reduce((sum, item) => sum + item.weight, 0) / total;
  const mean = library.reduce((sum, item) => sum + item.weight * item.book.payoutMultiplier, 0) / total / 100;
  const sd = Math.sqrt(library.reduce((sum, item) => sum + item.weight * (item.book.payoutMultiplier / 100 - mean) ** 2, 0) / total);
  const freeHeistsRate = mode.name === 'base' ? library.filter(item => item.book.events.some(e => e.type === 'bonus')).reduce((sum, item) => sum + item.weight, 0) / total : 1;
  const example = (test: (payout: number) => boolean) => library.find(item => test(item.book.payoutMultiplier))?.book.id ?? null;
  return {
    mode: mode.name, cost: mode.cost, books: library.length, totalWeight: total, rtp: RTP_PERCENT / 100,
    hitRate: 1 - share(p => p === 0), freeHeistsRate,
    maxWin: MAX_PAYOUT / 100, maxWinChance: share(p => p === MAX_PAYOUT), standardDeviation: sd / mode.cost,
    // Chance of each win size, in multiples of the mode's cost; `to` is exclusive and null means no upper bound.
    distribution: [{ from: 0, to: 0, probability: share(p => p === 0) }, ...[0, 1, 2, 5, 10, 20, 50, 100, 250, 1000, 5000].map((from, i, all) => ({ from, to: all[i + 1] ?? null,
      probability: share(p => p > 0 && p / 100 / mode.cost >= from && (all[i + 1] === undefined || p / 100 / mode.cost < all[i + 1])) }))],
    exampleEvents: { loss: example(p => p === 0), win: example(p => p > 0 && p < 500), bigWin: example(p => p >= 1000 * mode.cost && p < MAX_PAYOUT), maxWin: example(p => p === MAX_PAYOUT) },
    hashes: { books: createHash('sha256').update(compressed).digest('hex'), lookup: createHash('sha256').update(csv).digest('hex') },
  };
});
writeFileSync(`${folder}/index.json`, JSON.stringify({ modes }, null, 2) + '\n');
// Remove only obsolete generated math artifacts, such as the previous target-mode files.
const expectedFiles = new Set(modes.flatMap(mode => [mode.events, mode.weights]));
for (const file of readdirSync(folder)) {
  if (/^(?:books_[\w]+\.jsonl\.zst|lookUpTable_[\w]+_0\.csv)$/.test(file) && !expectedFiles.has(file)) unlinkSync(`${folder}/${file}`);
}
const report = { version: STAKE_MATH_VERSION, modes: reports, books: reports.reduce((sum, mode) => sum + mode.books, 0) };
writeFileSync('reports/stake-math.json', JSON.stringify(report, null, 2) + '\n');
console.log(`Generated ${report.books} books across ${modes.length} modes, exact ${RTP_PERCENT}% RTP each in ${folder}`);
for (const r of reports) console.log(`  ${r.mode} (${r.cost}x): ${r.books} books, wins 1 in ${(1 / r.hitRate).toFixed(2)}, max win ${r.maxWin}x 1 in ${Math.round(1 / r.maxWinChance).toLocaleString('en-US')}, SD ${r.standardDeviation.toFixed(2)}`);
