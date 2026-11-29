import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BASE_HIT_ODDS, BASE_WIN_CHANCES, BONUS_RETURN_CHANCE, FREE_HEISTS_ODDS, MAX_PAYOUT, MODE, MODES, STUDIO_LIMITS } from '../src/stake/math/config.js';
import { generateLibrary, simulateRound, rngFor } from '../src/stake/math/generate.js';
import { riskChecks, studioIssues, validateMath } from '../src/stake/math/validate.js';
import { readEvents, type BookEvent } from '../src/stake/events.js';
import { formatMoney, prizeUnits, betLevels, betLimits } from '../src/stake/money.js';
import { fetchReplay } from '../src/stake/replay.js';

const libraries = Object.fromEntries(MODES.map(({ mode }) => [mode, generateLibrary(mode)]));
const files = (mode: string) => ({
  jsonl: libraries[mode].map(item => JSON.stringify(item.book)).join('\n'),
  csv: libraries[mode].map(({ book, weight }) => `${book.id},${weight},${book.payoutMultiplier}`).join('\n'),
});
const chance = (mode: string, test: (payout: number) => boolean) => {
  const total = libraries[mode].reduce((sum, item) => sum + item.weight, 0);
  return libraries[mode].filter(item => test(item.book.payoutMultiplier)).reduce((sum, item) => sum + item.weight, 0) / total;
};

test('both modes publish exactly 96.5% RTP, a reachable 5,000x and pass every Studio limit and risk check', () => {
  for (const { mode, cost } of MODES) {
    const { jsonl, csv } = files(mode);
    const result = validateMath(jsonl, csv, mode);
    assert.equal(result.rtp, 0.965); assert.equal(result.maxWin, 5000); assert.equal(result.cost, cost);
    assert.deepEqual(result.risks, [], mode);
    const max = chance(mode, p => p === MAX_PAYOUT);
    assert.ok(max > 1 / 10_000_000, `${mode} max win must be realistically obtainable`);
    assert.ok(libraries[mode].length > 10_000, `${mode} needs varied rounds`);
  }
  // reviewer guidance: wins at least 1 in 20 rounds, under 90% non-paying, and no unreachable win sizes up to the cap
  assert.ok(chance('base', p => p > 0) > 0.25);
  for (const [from, to] of [[0, 100], [100, 1000], [1000, 10_000], [10_000, 100_000], [100_000, MAX_PAYOUT]]) assert.ok(chance('base', p => p > from && p < to) > 0, `base wins between ${from} and ${to}`);
  for (const [from, to] of [[1000, 10_000], [10_000, 100_000], [100_000, MAX_PAYOUT]]) assert.ok(chance('bonus', p => p >= from && p < to) > 0, `bonus wins between ${from} and ${to}`);
  assert.throws(() => validateMath(files('base').jsonl, files('base').csv.replace(/^1,\d+,0/, '1,1,0')));
  assert.throws(() => validateMath(files('base').jsonl, files('base').csv + '\n1,1,0'));
  assert.throws(() => validateMath(files('bonus').jsonl, files('bonus').csv, 'base'));
});

test('generation is reproducible', () => {
  const hash = (mode: string) => createHash('sha256').update(JSON.stringify(generateLibrary(mode))).digest('hex');
  assert.equal(hash('base'), createHash('sha256').update(JSON.stringify(libraries.base)).digest('hex'));
  const a = rngFor('repeat'), b = rngFor('repeat');
  for (let i = 0; i < 200; i++) assert.deepEqual(simulateRound('bonus', a), simulateRound('bonus', b));
});

test('the prize table and rules state the chances the library publishes', () => {
  for (const row of BASE_WIN_CHANCES) {
    const actual = chance('base', p => row.to === 0 ? p === 0 : row.to === null ? p === MAX_PAYOUT : p > 0 && p >= row.from * 100 && p < row.to * 100);
    assert.ok(Math.abs(actual - row.chance) <= Math.max(0.0005, row.chance * 0.05), `${row.from}-${row.to}: shown ${row.chance}, actual ${actual}`);
  }
  assert.ok(Math.abs(1 / chance('base', p => p > 0) - BASE_HIT_ODDS) < 0.05);
  const total = libraries.base.reduce((sum, item) => sum + item.weight, 0);
  const free = libraries.base.filter(item => item.book.events.some(e => e.type === 'bonus')).reduce((sum, item) => sum + item.weight, 0) / total;
  assert.ok(Math.abs(1 / free - FREE_HEISTS_ODDS) / FREE_HEISTS_ODDS < 0.03, `Free Heists 1 in ${1 / free}`);
  assert.ok(Math.abs(chance('bonus', p => p >= 10_000) - BONUS_RETURN_CHANCE) < 0.005);
});

test('every Studio limit is caught by the checker', () => {
  const zeroOr = (payout: number, winPerMille: number) => [
    { weight: BigInt(payout * 10 - winPerMille), payout: 0n }, { weight: BigInt(winPerMille), payout: BigInt(payout) }];
  const low = studioIssues(zeroOr(105, 965));
  assert.equal(low.length, 2); assert.match(low[0], /multiple of 10/); assert.match(low[1], /Standard deviation 0\.2\d/);
  assert.match(studioIssues(zeroOr(200, 970)).join(), /RTP 97\.00%/);
  assert.match(studioIssues(zeroOr(200, 959)).join(), /RTP 95\.90%/);
  assert.deepEqual(studioIssues(zeroOr(200, 960)), []); assert.deepEqual(studioIssues(zeroOr(200, 967)), []);
  assert.ok(STUDIO_LIMITS.minRtp <= 0.965 && 0.965 <= STUDIO_LIMITS.maxRtp);
  assert.match(riskChecks([{ weight: 999_999n, payout: 0n }, { weight: 1n, payout: 100_000_000n }]).join(), /Standard deviation/);
});

test('tampered or impossible rounds fail before animation or wallet settlement', () => {
  const pick = (mode: string, test: (events: BookEvent[]) => boolean) => structuredClone(libraries[mode].find(item => test(item.book.events))!.book.events);
  const win = pick('base', ev => ev.filter(e => e.type === 'grab').length >= 3 && !ev.some(e => e.type === 'bonus'));
  const withBonus = pick('base', ev => ev.some(e => e.type === 'bonus'));
  const bonus = pick('bonus', () => true);
  assert.doesNotThrow(() => readEvents(win, 'base'));
  assert.doesNotThrow(() => readEvents(withBonus, 'base'));
  assert.doesNotThrow(() => readEvents(bonus, 'bonus'));
  const tamper = (events: BookEvent[], change: (events: BookEvent[]) => void) => { const copy = structuredClone(events); change(copy); return copy; };
  const first = (events: BookEvent[], type: BookEvent['type']) => events.find(e => e.type === type) as Record<string, unknown>;
  assert.throws(() => readEvents(win, 'bonus'));                                                                         // played in the wrong mode
  assert.throws(() => readEvents(bonus, 'base'));
  assert.throws(() => readEvents(win, 'target_200'));
  assert.throws(() => readEvents(tamper(win, e => { first(e, 'grab').value = 70; }), 'base'));                          // egg value not on the table
  assert.throws(() => readEvents(tamper(win, e => { first(e, 'grab').sack = 9999; }), 'base'));                         // sack does not add up
  assert.throws(() => readEvents(tamper(win, e => { first(e, 'wake').win = (first(e, 'wake').win as number) + 10; }), 'base'));
  assert.throws(() => readEvents(tamper(win, e => { (e.at(-1) as { amount: number }).amount += 10; }), 'base'));         // dishonest final win
  assert.throws(() => readEvents(tamper(win, e => { e.splice(e.length - 1, 0, { ...e[0], index: e.length - 1 }); e.at(-1)!.index = e.length - 1; }), 'base')); // grab after the dino woke
  assert.throws(() => readEvents(tamper(withBonus, e => { first(e, 'bonus').heists = 12; }), 'base'));                  // more Free Heists than awarded
  assert.throws(() => readEvents(tamper(win, e => { const end = e.findIndex(x => x.type === 'wake'); e.splice(end + 1, 0, { index: end + 1, type: 'bonus', heists: 8 }); e.forEach((x, i) => { x.index = i; }); }), 'base')); // bonus without 3 golden eggs
  assert.throws(() => readEvents(tamper(bonus, e => { const h = e.filter(x => x.type === 'heist'); (h.at(-1) as { n: number }).n = 99; }), 'bonus'));
  const capped = pick('base', ev => ev.some(e => e.type === 'cap'));
  assert.throws(() => readEvents(tamper(capped, e => { first(e, 'cap').win = (first(e, 'cap').win as number) - 10; }), 'base'));
});

test('currency display follows Engine formats and preserves small prizes', () => {
  assert.equal(prizeUnits(10000, 105), 10500);
  assert.equal(formatMoney(10500, 'USD', true), '$0.0105');
  assert.equal(formatMoney(10500, 'XSC', true), '0.0105 SC');
  assert.equal(formatMoney(1000000, 'XEC'), '1.00 SC');
  const formats: Record<string, string> = { USD: '$10.00', EUR: '€10.00', CAD: 'CA$10.00', MXN: 'MX$10.00', JPY: '¥10', USDT: '10.00 USDT',
    BTC: '10.000000 BTC', XSC: '10.00 SC', XGC: '10.00 GC', DKK: '10.00 KR', VND: '10 ₫', TRUMP: '10.00 TRUMP' };
  for (const [currency, text] of Object.entries(formats)) assert.equal(formatMoney(10_000_000, currency), text, currency);
  assert.equal(formatMoney(5_000, 'JPY', true), '¥0.005');
  assert.equal(formatMoney(-1_500_000, 'USD', true), '-$1.50');
  assert.throws(() => prizeUnits(Number.MAX_SAFE_INTEGER, 1000000));
  const config = { minBet: 10000, maxBet: 1000000, stepBet: 10000, betLevels: [1000000, 10000, 20000, 50000] };
  assert.deepEqual(betLevels(config), [10000, 20000, 50000, 1000000]);
  assert.throws(() => betLevels({ ...config, betLevels: [10001] }));
  assert.deepEqual(betLevels({ ...config, gameModes: { base: { costMultiplier: 1, maxBet: 50000 } } }, 'base'), [10000, 20000, 50000]);
  assert.doesNotThrow(() => betLimits({ ...config, gameModes: { bonus: { costMultiplier: 100 } } }, 'bonus'));
  assert.throws(() => betLimits({ ...config, gameModes: { [MODE]: { costMultiplier: 100 } } }));
});

test('replay is a GET without session credentials, with safe defaults, mode costs and 404 handling', async () => {
  const book = libraries.base.find(item => item.book.payoutMultiplier > 0)!.book;
  let calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(String(url), `https://rgs.example.com/bet/replay/example/1/base/${book.id}`);
    assert.equal(init?.body, undefined); assert.equal(init?.method, undefined);
    return new Response(JSON.stringify({ payoutMultiplier: book.payoutMultiplier / 100, costMultiplier: 1, state: book.events }));
  };
  const query = `?replay=true&rgs_url=rgs.example.com&game=example&version=1&mode=base&event=${book.id}&amount=bad&currency=%3Cbad%3E`;
  const replay = await fetchReplay(query, fetcher);
  assert.equal(replay.mode, 'base'); assert.equal(replay.amount, 1000000); assert.equal(replay.currency, 'USD'); assert.equal(replay.costMultiplier, 1); assert.equal(calls, 1);
  const ok = async () => new Response(JSON.stringify({ payoutMultiplier: book.payoutMultiplier / 100, costMultiplier: 1, state: book.events }));
  assert.equal((await fetchReplay(query.replace('%3Cbad%3E', 'USDT'), ok)).currency, 'USDT');
  await assert.rejects(() => fetchReplay(query.replace('mode=base', 'mode=bonus'), ok));                                  // base round under the bonus mode
  await assert.rejects(() => fetchReplay(query, async () => new Response(JSON.stringify({ payoutMultiplier: book.payoutMultiplier / 100, costMultiplier: 100, state: book.events }))));
  await assert.rejects(() => fetchReplay(query, async () => new Response('', { status: 404 })), /could not be found/);
  await assert.rejects(() => fetchReplay(query, async () => new Response(JSON.stringify({ payoutMultiplier: 4999, costMultiplier: 1, state: book.events }))));
  const bonusBook = libraries.bonus[0].book;
  const bonusReplay = await fetchReplay(`?replay=true&rgs_url=rgs.example.com&game=example&version=1&mode=bonus&event=1&amount=1000000&currency=EUR`,
    async () => new Response(JSON.stringify({ payoutMultiplier: bonusBook.payoutMultiplier / 100, costMultiplier: 100, state: bonusBook.events })));
  assert.equal(bonusReplay.costMultiplier, 100); assert.equal(bonusReplay.mode, 'bonus');
});
