import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server/app.js';
import { generateLibrary } from '../src/stake/math/generate.js';
import { readEvents, payoutOf } from '../src/stake/events.js';
import { MODE, TARGETS, targetForMode } from '../src/stake/math/config.js';
import { prizeUnits } from '../src/stake/money.js';

test('local RGS authenticates, validates plays, and uses published books', async () => {
  const app = await createApp({ database: ':memory:', stakeDemo: true });
  try {
    const session = await app.inject({ method: 'POST', url: '/stake-local/session', payload: {} });
    const { sessionID } = session.json();
    const send = (path: string, fields = {}, headers = {}) => app.inject({ method: 'POST', url: `/stake-local/${path}`, payload: { sessionID, ...fields }, headers });
    assert.equal((await send('wallet/play', { amount: 10000, mode: MODE })).statusCode, 401);
    const auth = await send('wallet/authenticate');
    assert.equal(auth.json().balance.amount, 1000000000);
    assert.deepEqual(Object.keys(auth.json().config.gameModes), TARGETS.map(target => target.mode));
    assert.equal((await send('wallet/play', { amount: 10001, mode: MODE })).statusCode, 400);
    assert.equal((await send('wallet/play', { amount: 10000, mode: 'target_999' })).statusCode, 400);
    assert.equal((await send('wallet/play', { amount: 10000, mode: MODE, target: 300 })).statusCode, 400);
    assert.equal((await send('wallet/play', { amount: 10000, mode: MODE, payout: 100 })).statusCode, 400);
    assert.equal((await send('wallet/play', { amount: 10000, mode: MODE }, { origin: 'https://elsewhere.example' })).statusCode, 403);
    const play = await send('wallet/play', { amount: 10000, mode: MODE });
    assert.equal(play.statusCode, 200);
    const { round, balance } = play.json();
    assert.equal(balance.amount, 999990000);
    assert.equal(round.mode, MODE);
    assert.equal(round.payout, prizeUnits(10000, payoutOf(readEvents(round.state, targetForMode(MODE).payout))));
    assert.ok(generateLibrary().some(item => JSON.stringify(item.book.events) === JSON.stringify(round.state)));
    if (round.active) {
      assert.equal((await send('wallet/play', { amount: 10000, mode: MODE })).statusCode, 400);
      assert.equal((await send('wallet/end-round')).json().balance.amount, balance.amount + round.payout);
    }
    assert.equal((await send('wallet/end-round')).statusCode, 400);
    for (const mode of ['target_300', 'target_1000']) {
      const next = await send('wallet/play', { amount: 10000, mode });
      assert.equal(next.statusCode, 200);
      const round = next.json().round;
      assert.equal(round.mode, mode);
      const payout = payoutOf(readEvents(round.state, targetForMode(mode).payout));
      assert.ok(payout === 0 || payout === targetForMode(mode).payout);
      if (round.active) assert.equal((await send('wallet/end-round')).statusCode, 200);
    }
  } finally { await app.close(); }
});

test('local RGS preserves progress across restarts and credits an active prize once', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'egg-stake-test-')), database = join(folder, 'game.sqlite');
  let app = await createApp({ database, stakeDemo: true });
  try {
    const { sessionID } = (await app.inject({ method: 'POST', url: '/stake-local/session', payload: {} })).json();
    const book = generateLibrary('target_150').find(item => item.book.payoutMultiplier === 150)!.book;
    const db = new DatabaseSync(database);
    db.prepare('UPDATE stake_sessions SET state = ? WHERE id = ?').run(JSON.stringify({ balance: 999990000, authenticated: true,
      round: { active: true, amount: 10000, payout: 15000, payoutMultiplier: 1.5, state: book.events, mode: 'target_150', event: '0' } }), sessionID);
    db.close();
    let progress = await app.inject({ method: 'POST', url: '/stake-local/bet/event', payload: { sessionID, event: '1' } });
    assert.equal(progress.statusCode, 200);
    progress = await app.inject({ method: 'POST', url: '/stake-local/bet/event', payload: { sessionID, event: '0' } });
    assert.equal(progress.statusCode, 400);
    await app.close();
    app = await createApp({ database, stakeDemo: true });
    const auth = await app.inject({ method: 'POST', url: '/stake-local/wallet/authenticate', payload: { sessionID } });
    assert.equal(auth.json().round.event, '1'); assert.equal(auth.json().round.active, true);
    assert.equal(auth.json().round.mode, 'target_150');
    assert.equal((await app.inject({ method: 'POST', url: '/stake-local/wallet/play', payload: { sessionID, amount: 10000, mode: 'target_300' } })).statusCode, 400);
    const end = () => app.inject({ method: 'POST', url: '/stake-local/wallet/end-round', payload: { sessionID } });
    assert.equal((await end()).json().balance.amount, 1000005000);
    assert.equal((await end()).statusCode, 400);
    const balance = await app.inject({ method: 'POST', url: '/stake-local/wallet/balance', payload: { sessionID } });
    assert.equal(balance.json().balance.amount, 1000005000);
  } finally { await app.close(); rmSync(folder, { recursive: true, force: true }); }
});

test('the ordinary backend does not expose the local Stake simulator', async () => {
  const app = await createApp({ database: ':memory:' });
  try {
    assert.equal((await app.inject({ method: 'POST', url: '/stake-local/session', payload: {} })).statusCode, 404);
  } finally { await app.close(); }
});
