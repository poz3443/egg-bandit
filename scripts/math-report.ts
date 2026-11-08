import { mkdirSync, writeFileSync } from 'node:fs';
import { fairStream, round2 } from '../src/server/engine.js';
import { MATH, revealEgg } from '../src/shared/config.js';

const rounds = 100000;
const reports = [1, 3, 6, 10].map(target => {
  let sum = 0, squares = 0, wins = 0;
  for (let i = 0; i < rounds; i++) {
    const nextFloat = fairStream('egg-bandit-analysis-v1', `eggs-${target}`, i);
    let mult = 1, payout = 0;
    for (let level = 1; level <= target; level++) {
      const e = revealEgg(mult, level, { nextFloat });
      if (nextFloat() >= e.pSurvive) break;
      mult = e.toMult;
      if (level === target || e.isMaxWin) { payout = round2(5 * mult) / 5; break; }
    }
    if (payout) wins++;
    sum += payout; squares += payout * payout;
  }
  const rtp = sum / rounds;
  return { targetEggs: target, rounds, bet: 5, rtp, hitRate: wins / rounds,
    standardError: Math.sqrt((squares / rounds - rtp * rtp) / rounds) };
});
mkdirSync('reports', { recursive: true });
const report = { theoreticalRtpBeforeRounding: MATH.RTP_TARGET, maxMultiplier: MATH.MAX_MULT,
  note: 'Original cent rounding preserved. Empirical checks are not certified RTP or Stake math publication files.', reports };
writeFileSync('reports/math.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
