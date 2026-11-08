import test from 'node:test';
import assert from 'node:assert/strict';
import { MODE, TARGETS, targetWeights } from '../src/stake/math/config.js';
import { generateLibrary } from '../src/stake/math/generate.js';
import { validateMath } from '../src/stake/math/validate.js';
import { readEvents } from '../src/stake/events.js';
import { formatMoney, prizeUnits, betLevels, betLimits } from '../src/stake/money.js';
import { fetchReplay } from '../src/stake/replay.js';
const library = generateLibrary();
const jsonl = library.map(item => JSON.stringify(item.book)).join('\n');
const csv = library.map(({ book, weight }) => `${book.id},${weight},${book.payoutMultiplier}`).join('\n');

test('every selected target has exactly 97% RTP and no catches beyond its finish', () => {
  for (const target of TARGETS) {
    const books = generateLibrary(target.mode);
    const lines = books.map(item => JSON.stringify(item.book)).join('\n');
    const weights = books.map(({ book, weight }) => `${book.id},${weight},${book.payoutMultiplier}`).join('\n');
    assert.deepEqual(validateMath(lines, weights, target.mode), { books: 2304, rtp: 0.97, maxWin: target.payout / 100, totalWeight: String(targetWeights(target.mode).total) });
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
test('invalid event sequences and dishonest payouts fail before wallet settlement', () => {
  const winning = structuredClone(library.find(item => item.book.payoutMultiplier === 200)!.book.events);
  assert.throws(() => readEvents([...winning, winning.at(-1)!]));
  assert.throws(() => readEvents(winning, 300));
  assert.throws(() => readEvents(winning, 105));
  const last = winning.at(-1)!; if (last.type === 'finalWin') last.amount = 120;
  assert.throws(() => readEvents(winning));
  const failed = structuredClone(library[0].book.events);
  assert.throws(() => readEvents([...failed.slice(0, -1), ...winning]));
});
test('currency display preserves small prizes and all operator levels', () => {
  assert.equal(prizeUnits(10000, 105), 10500);
  assert.equal(formatMoney(10500, 'USD', true), '$0.0105');
  assert.equal(formatMoney(10500, 'XSC', true), '0.0105 SC');
  assert.equal(formatMoney(1000000, 'XEC'), '1.00 EC');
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
  await assert.rejects(() => fetchReplay(query, async () => new Response(JSON.stringify({ payoutMultiplier: 3, costMultiplier: 1, state: book.events }))));
});
