import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { validateMath } from '../src/stake/math/validate.js';
import { MODES, RTP_PERCENT, STAKE_MATH_VERSION } from '../src/stake/math/config.js';

const root = 'release/stake';
const index = JSON.parse(readFileSync(`${root}/math/index.json`, 'utf8'));
const expected = { modes: MODES.map(({ mode, cost }) => ({ name: mode, cost, events: `books_${mode}.jsonl.zst`, weights: `lookUpTable_${mode}_0.csv` })) };
if (JSON.stringify(index) !== JSON.stringify(expected)) throw new Error('Unexpected math index.');
const report = { version: STAKE_MATH_VERSION, modes: expected.modes.map(mode => ({ mode: mode.name,
  ...validateMath(zstdDecompressSync(readFileSync(`${root}/math/${mode.events}`)).toString(), readFileSync(`${root}/math/${mode.weights}`, 'utf8'), mode.name),
})) };
const files = (folder: string): string[] => readdirSync(folder).flatMap(name => {
  const path = join(folder, name); return statSync(path).isDirectory() ? files(path) : [path];
});
const frontendFiles = files(`${root}/frontend`);
if (!frontendFiles.includes(`${root}/frontend/index.html`)) throw new Error('Missing frontend index.');
// Stake's approval rules require the rules disclaimer to include a trademark and copyright notice.
if (!/id="gameDisclaimer"[^>]*>[^<]*©/.test(readFileSync(`${root}/frontend/index.html`, 'utf8'))) throw new Error('The rules disclaimer is missing its copyright notice.');
for (const path of frontendFiles) {
  if (/\.(?:map|sqlite|jsonl|ts)$/.test(path)) throw new Error(`Unexpected upload asset: ${path}`);
  if (/\.(?:js|html|css)$/.test(path)) {
    const source = readFileSync(path, 'utf8');
    if (/fonts\.googleapis\.com|fonts\.gstatic\.com|\/api\/action|\/stake-local\/|dbgForceWin|createFairness/.test(source)) throw new Error(`Demo or remote-font code leaked into upload: ${path}`);
  }
}
const manifest = [...files(`${root}/math`), ...frontendFiles].map(path => ({ file: path.slice(root.length + 1), bytes: statSync(path).size, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }));
writeFileSync(`${root}/manifest.json`, JSON.stringify({ validation: report, files: manifest }, null, 2) + '\n');
console.log(`Stake artifact checks passed: ${report.modes.length} modes, exact ${RTP_PERCENT}% RTP each, Stake Studio upload limits met, ${frontendFiles.length} frontend files.`);
for (const mode of report.modes) console.log(`  ${mode.mode}: ${mode.books} books, wins 1 in ${(1 / mode.hitRate).toFixed(2)}, risk checks ${mode.risks.length ? 'over: ' + mode.risks.join('; ') : 'all pass'}`);
console.log('Local validation is complete. Live RGS acceptance and platform approval still require your Engine account.');
