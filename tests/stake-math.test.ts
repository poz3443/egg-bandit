import test from 'node:test';
import assert from 'node:assert/strict';
import { MODE, STUDIO_LIMITS, TARGETS, targetWeights } from '../src/stake/math/config.js';
import { generateLibrary } from '../src/stake/math/generate.js';
import { studioIssues, validateMath } from '../src/stake/math/validate.js';
import { readEvents } from '../src/stake/events.js';
import { formatMoney, prizeUnits, betLevels, betLimits } from '../src/stake/money.js';
import { fetchReplay } from '../src/stake/replay.js';
const library = generateLibrary();
const jsonl = library.map(item => JSON.stringify(item.book)).join('\n');
const csv = library.map(({ book, weight }) => `${book.id},${weight},${book.payoutMultiplier}`).join('\n');

test('every selected target has exactly 96.5% RTP and no catches beyond its finish', () => {
  for (const target of TARGETS) {
    const books = generateLibrary(target.mode);
    const lines = books.map(item => JSON.stringify(item.book)).join('\n');
    const weights = books.map(({ book, weight }) => `${book.id},${weight},${book.payoutMultiplier}`).join('\n');
    assert.deepEqual(validateMath(lines, weights, target.mode), { books: 2304, rtp: 0.965, maxWin: target.payout / 100, totalWeight: String(targetWeights(target.mode).total) });
    for (const { book } of books) {
      readEvents(book.events, target.payout);
      assert.ok(book.payoutMultiplier === 0 || book.payoutMultiplier === target.payout);
      const eggs = book.events.filter(event => event.type === 'egg');
      assert.ok(eggs.slice(0, -1).every(egg => egg.toMult < target.payout / 100));
      assert.equal(eggs.at(-1)!.caught, book.payoutMultiplier > 0);
      if (book.payoutMultiplier) assert.equal(eggs.at(-1)!.toMult, target.payout / 100);
    }
  }
  assert.deepEqual(generateLibrary(), library);
  assert.throws(() => generateLibrary('target_999'));
  assert.throws(() => validateMath(jsonl, csv.replace(/^1,\d+,0/, '1,1,0')));
  assert.throws(() => validateMath(jsonl, csv + '\n1,1,0'));
  assert.throws(() => validateMath(jsonl, csv, 'target_300'));
});
test('every target passes Stake Studio upload limits, and the checker catches each limit', () => {
  for (const target of TARGETS) {
    const { win, loss } = targetWeights(target.mode);
    assert.deepEqual(studioIssues([{ weight: BigInt(loss), payout: 0n }, { weight: BigInt(win), payout: BigInt(target.payout) }]), [], target.mode);
  }
  const zeroOr = (payout: number, winPerMille: number) => [
    { weight: BigInt(payout * 10 - winPerMille), payout: 0n }, { weight: BigInt(winPerMille), payout: BigInt(payout) }];
  // 1.05x at 96.5%: not a 0.1x step and too little variance; 1.2x at 96.5%: too little variance.
  const low = studioIssues(zeroOr(105, 965));
  assert.equal(low.length, 2); assert.match(low[0], /multiple of 10/); assert.match(low[1], /Standard deviation 0\.2\d/);
  assert.match(studioIssues(zeroOr(120, 965)).join(), /Standard deviation 0\.4\d/);
  // 2x at 97% and at 95.9% are outside Studio's RTP window; 96.0% and 96.7% are inside it.
  assert.match(studioIssues(zeroOr(200, 970)).join(), /RTP 97\.00%/);
  assert.match(studioIssues(zeroOr(200, 959)).join(), /RTP 95\.90%/);
  assert.deepEqual(studioIssues(zeroOr(200, 960)), []); assert.deepEqual(studioIssues(zeroOr(200, 967)), []);
  assert.ok(STUDIO_LIMITS.minRtp <= 0.965 && 0.965 <= STUDIO_LIMITS.maxRtp);
});
test('invalid event sequences and dishonest payouts fail before wallet settlement', () => {
  const winning = structuredClone(library.find(item => item.book.payoutMultiplier === 200)!.book.events);
  assert.throws(() => readEvents([...winning, winning.at(-1)!]));
  assert.throws(() => readEvents(winning, 300));
  assert.throws(() => readEvents(winning, 150));
  const last = winning.at(-1)!; if (last.type === 'finalWin') last.amount = 120;
  assert.throws(() => readEvents(winning));
  const failed = structuredClone(library[0].book.events);
  assert.throws(() => readEvents([...failed.slice(0, -1), ...winning]));
});
test('currency display preserves small prizes and all operator levels', () => {
  assert.equal(prizeUnits(10000, 105), 10500);
  assert.equal(formatMoney(10500, 'USD', true), '$0.0105');
  assert.equal(formatMoney(10500, 'XSC', true), '0.0105 SC');
  assert.equal(formatMoney(1000000, 'XEC'), '1.00 SC');
  // Engine's currency formats: symbol, decimals and placement per code; unknown codes go after the amount.
  const formats: Record<string, string> = { USD: '$10.00', EUR: '€10.00', CAD: 'CA$10.00', MXN: 'MX$10.00', JPY: '¥10', USDT: '10.00 USDT',
    BTC: '10.000000 BTC', XSC: '10.00 SC', XGC: '10.00 GC', DKK: '10.00 KR', VND: '10 ₫', TRUMP: '10.00 TRUMP' };
  for (const [currency, text] of Object.entries(formats)) assert.equal(formatMoney(10_000_000, currency), text, currency);
  assert.equal(formatMoney(5_000, 'JPY', true), '¥0.005');
  assert.equal(formatMoney(-1_500_000, 'USD', true), '-$1.50');
  assert.equal(formatMoney(-1_500_000, 'XSC', true), '-1.50 SC');
  assert.throws(() => prizeUnits(Number.MAX_SAFE_INTEGER, 1000000));
  const config = { minBet: 10000, maxBet: 1000000, stepBet: 10000, betLevels: [1000000, 10000, 20000, 50000] };
  assert.deepEqual(betLevels(config), [10000, 20000, 50000, 1000000]);
  assert.throws(() => betLevels({ ...config, betLevels: [10001] }));
  assert.deepEqual(betLevels({ ...config, gameModes: { target_300: { costMultiplier: 1, maxBet: 50000 } } }, 'target_300'), [10000, 20000, 50000]);
  assert.throws(() => betLimits({ ...config, gameModes: { [MODE]: { costMultiplier: 100 } } }));
});
test('replay is a GET without session credentials, with safe defaults and 404 handling', async () => {
  const book = library.find(item => item.book.payoutMultiplier === 200)!.book;
  let calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(String(url), 'https://rgs.example.com/bet/replay/example/1/target_200/2049');
    assert.equal(init?.body, undefined); assert.equal(init?.method, undefined);
    return new Response(JSON.stringify({ payoutMultiplier: 2, costMultiplier: 1, state: book.events }));
  };
  const query = '?replay=true&rgs_url=rgs.example.com&game=example&version=1&mode=target_200&event=2049&amount=bad&currency=%3Cbad%3E';
  const replay = await fetchReplay(query, fetcher);
  assert.equal(replay.mode, MODE); assert.equal(replay.amount, 1000000); assert.equal(replay.currency, 'USD'); assert.equal(calls, 1);
  await assert.rejects(() => fetchReplay(query.replace('target_200', 'target_300'), async () => new Response(JSON.stringify({ payoutMultiplier: 2, costMultiplier: 1, state: book.events }))));
  await assert.rejects(() => fetchReplay(query, async () => new Response('', { status: 404 })), /could not be found/);
  const ok = async () => new Response(JSON.stringify({ payoutMultiplier: 2, costMultiplier: 1, state: book.events }));
  assert.equal((await fetchReplay(query.replace('%3Cbad%3E', 'USDT'), ok)).currency, 'USDT');
  assert.equal((await fetchReplay(query.replace('%3Cbad%3E', 'BTC'), ok)).currency, 'BTC');
  await assert.rejects(() => fetchReplay(query, async () => new Response(JSON.stringify({ payoutMultiplier: 3, costMultiplier: 1, state: book.events }))));
});
