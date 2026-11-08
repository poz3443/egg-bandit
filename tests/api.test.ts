import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app.js';
import { SessionStore } from '../src/server/store.js';

test('HTTP: session isolation, validation, CSRF, idempotency and stale-tab rejection', async () => {
  const app = await createApp({ database: ':memory:', origin: 'http://localhost:5173' });
  try {
    const session = await app.inject({ method: 'POST', url: '/api/session', payload: {} });
    const cookie = session.cookies[0];
    assert.ok(session.headers['set-cookie']?.toString().includes('HttpOnly'));
    const headers = { cookie: `${cookie.name}=${cookie.value}` };
    const body = { requestId: randomUUID(), revision: 0, action: { type: 'start', bet: 5 } };
    const send = (payload: unknown, extra = {}) => app.inject({ method: 'POST', url: '/api/action', payload: JSON.stringify(payload), headers: { ...headers, 'content-type': 'application/json', ...extra } });
    const first = await send(body), duplicate = await send(body);
    assert.equal(first.statusCode, 200); assert.deepEqual(first.json(), duplicate.json());
    assert.equal(first.json().snapshot.balance, 995);
    assert.equal((await send({ ...body, requestId: randomUUID() })).statusCode, 409);
    assert.equal((await send({ ...body, action: { type: 'start', bet: 10 } })).statusCode, 409);
    assert.equal((await send({ ...body, payout: 100000 })).statusCode, 400);
    assert.equal((await send(body, { origin: 'https://attacker.example' })).statusCode, 403);
    assert.equal((await send(body, { cookie: '' })).statusCode, 401);
    const second = await app.inject({ method: 'POST', url: '/api/session', payload: {} });
    assert.equal(second.json().snapshot.balance, 1000);
    const reveal = await send({ requestId: randomUUID(), revision: 1, action: { type: 'reveal' } });
    assert.equal(reveal.statusCode, 200);
    assert.equal('success' in reveal.json().snapshot.reveal, false);
    assert.equal('serverSeed' in reveal.json().snapshot.fairness, false);
  } finally { await app.close(); }
});
test('a restart preserves committed rounds and idempotent responses', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'egg-bandit-test-')), 'game.sqlite');
  let store = new SessionStore(path);
  const { token } = store.create();
  const request = { requestId: randomUUID(), revision: 0, action: { type: 'start' as const, bet: 5 } };
  const response = store.act(token, request); store.close();
  store = new SessionStore(path);
  try {
    assert.deepEqual(store.snapshot(token), response.snapshot);
    assert.deepEqual(store.act(token, request), response);
  } finally { store.close(); }
});
