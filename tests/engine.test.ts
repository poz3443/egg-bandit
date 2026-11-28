import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, createHmac } from 'node:crypto';
import { applyAction, fairStream, hashSeed, newSession, publicSnapshot } from '../src/server/engine.js';
import { revealEgg, MATH } from '../src/shared/config.js';
import type { Action, Reveal } from '../src/shared/contracts.js';

test('canvas renderer, synthesized audio and CSS are unchanged from the prototype', () => {
  const html = readFileSync('egg-bandit.html', 'utf8');
  for (const [name, next] of [['audio', 'render'], ['render', 'ui']]) {
    const marker = `/* ===== src/${name}.js ===== */`;
    const original = html.slice(html.indexOf(marker) + marker.length, html.indexOf(`/* ===== src/${next}.js ===== */`)).trim();
    const extracted = readFileSync(`src/client/visuals/${name}.js`, 'utf8').replace(/^import .*;\n/gm, '').replace(/\nexport \{[^}]+\};\s*$/, '').replace('      const lines = view.idleLines || IDLE_LINES;\n', '').replace('text = lines[Math.floor(now / cyc) % lines.length]', 'text = IDLE_LINES[Math.floor(now / cyc) % IDLE_LINES.length]')
      // The Stake build can hide the "$" loot mark for social play; everything else is the prototype's code.
      .replace("  let lootGlyph = '$';   // currency mark drawn on the loot; '' hides it for social play\n", '')
      .replace("p.eyes === 'dollar' && lootGlyph) { outlinedText(lootGlyph,", () => "p.eyes === 'dollar') { outlinedText('$',")
      .replaceAll('outlinedText(lootGlyph, ', () => "outlinedText('$', ")
      .replace(', setLootGlyph: glyph => { lootGlyph = glyph; } };', ' };').trim();
    assert.equal(extracted, original);
  }
  assert.equal(readFileSync('src/client/styles.css', 'utf8'), html.match(/<style>([\s\S]*?)<\/style>/)![1]);
});

test('typed math reproduces the original HTML for 10,000 deterministic offers', () => {
  const html = readFileSync('egg-bandit.html', 'utf8');
  const config = html.slice(html.indexOf('/* ===== src/config.js'), html.indexOf('/* ===== src/rng.js'));
  const original = runInNewContext(`${config}; revealEgg`) as typeof revealEgg;
  const a = fairStream('original-seed', 'client', 42), b = fairStream('original-seed', 'client', 42);
  for (let i = 1; i <= 10000; i++) {
    const level = (i % 90) + 1, mult = 1 + (i % 9999);
    assert.equal(JSON.stringify(revealEgg(mult, level, { nextFloat: a })), JSON.stringify(original(mult, level, { nextFloat: b })));
  }
});
test('HMAC stream and public verifier match the original algorithm', () => {
  const next = fairStream('server', 'client', 5);
  for (let cursor = 0; cursor < 4; cursor++) {
    const digest = createHmac('sha256', 'server').update(`client:5:${cursor}`).digest();
    for (let i = 0; i < 8; i++) assert.equal(next(), digest.readUInt32BE(i * 4) / 2 ** 32);
  }
  assert.equal(hashSeed('server'), createHash('sha256').update('server').digest('hex'));
});
test('survival telescopes to original 97% before cent rounding', () => {
  const nextFloat = fairStream('math', 'path', 0);
  let mult = 1, survival = 1;
  for (let level = 1; level <= MATH.MAX_EGGS; level++) {
    const e = revealEgg(mult, level, { nextFloat });
    survival *= e.pSurvive; mult = e.toMult;
    assert.ok(Math.abs(survival * mult - 0.97) < 1e-12);
    if (e.isMaxWin) break;
  }
});
test('hidden seed/results, exact original payouts, illegal transitions and rotation', () => {
  const s = newSession();
  // Choose a known winning first grab without adding a production force-win mechanism.
  s.serverSeed = 'test-seed'; s.snapshot.fairness.clientSeed = 'test-client';
  s.snapshot.fairness.serverHash = hashSeed(s.serverSeed);
  const act = (action: Action) => applyAction(s, action);
  assert.throws(() => act({ type: 'cashout' }));
  assert.throws(() => act({ type: 'start', bet: 0.01 }));
  act({ type: 'start', bet: 5 });
  assert.equal(s.snapshot.balance, 995);
  assert.throws(() => act({ type: 'start', bet: 5 }));
  act({ type: 'reveal' });
  const pub = publicSnapshot(s);
  assert.equal('success' in pub.reveal!, false);
  assert.equal(JSON.stringify(pub).includes('test-seed'), false);
  assert.throws(() => act({ type: 'reveal' }));
  assert.throws(() => act({ type: 'rotate', clientSeed: 'next' }));
  const outcome = act({ type: 'attempt' });
  assert.equal(outcome.attempt!.success, true);
  act({ type: 'cashout' });
  assert.equal(s.snapshot.balance, 995 + Math.round((5 * s.snapshot.multiplier + Number.EPSILON) * 100) / 100);
  assert.throws(() => act({ type: 'cashout' }));
  assert.throws(() => act({ type: 'attempt' }));
  act({ type: 'idle' }); act({ type: 'rotate', clientSeed: 'next' });
  assert.equal(s.snapshot.fairness.retired[0].serverSeed, 'test-seed');
  assert.equal(s.snapshot.fairness.nonce, 0);
});
test('max multiplier and 90-egg boundary settle once', () => {
  for (const max of [true, false]) {
    const s = newSession(); applyAction(s, { type: 'start', bet: 5 });
    s.snapshot.level = max ? 1 : 90; s.snapshot.multiplier = max ? 9999 : 100;
    if (max) {
      const e: Reveal = { level: 2, cls: 'golden', fromMult: 9999, toMult: 10000, delta: 1, pSurvive: 0.9999, isMaxWin: true };
      s.pending = { ...e, success: true }; s.snapshot.reveal = e;
      applyAction(s, { type: 'attempt' });
    } else applyAction(s, { type: 'reveal' });
    assert.equal(s.snapshot.phase, 'CASHED_OUT');
    assert.equal(s.snapshot.lastResult!.forced, true);
    assert.throws(() => applyAction(s, { type: 'cashout' }));
  }
});
