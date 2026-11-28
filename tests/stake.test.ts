import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStakeLaunch, StakeRgs, toApiUnits } from '../src/stake/rgs.js';
const launch = parseStakeLaunch('?sessionID=abc&rgs_url=rgs.example.com');
const authentication = { balance: { amount: 1000000000, currency: 'USD' }, config: { minBet: 10000, maxBet: 100000000, stepBet: 10000, betLevels: [10000, 1000000] }, round: null };

test('RGS launch host and money validation', () => {
  assert.equal(launch.baseURL, 'https://rgs.example.com');
  assert.equal(toApiUnits(0.01), 10000);
  assert.throws(() => toApiUnits(NaN));
  assert.throws(() => parseStakeLaunch('?sessionID=x&rgs_url=host/path'));
  assert.throws(() => parseStakeLaunch('?sessionID=x&rgs_url=host&replay=true'));
  // Engine may send rgs_url with or without a scheme; the game always connects over HTTPS.
  for (const value of ['https://rgs.example.com', 'https%3A%2F%2Frgs.example.com%2F', 'HTTPS://rgs.example.com']) {
    assert.match(parseStakeLaunch(`?sessionID=x&rgs_url=${value}`).baseURL, /^https:\/\/rgs\.example\.com$/i);
  }
  assert.equal(parseStakeLaunch('?sessionID=x&rgs_url=rgs.example.com:8443').baseURL, 'https://rgs.example.com:8443');
  for (const value of ['http://rgs.example.com', 'user@rgs.example.com', 'rgs.example.com:port', 'javascript:alert(1)', '']) {
    assert.throws(() => parseStakeLaunch(`?sessionID=x&rgs_url=${encodeURIComponent(value)}`), /Invalid game server address/);
  }
});
test('RGS loss skips settlement; active wins block new bets until settled', async () => {
  const paths: string[] = []; let winning = false;
  const fetcher: typeof fetch = async (url) => {
    paths.push(String(url));
    const body = String(url).endsWith('authenticate') ? authentication
      : String(url).endsWith('/play') ? { balance: authentication.balance, round: { active: winning, state: [] } }
      : { balance: authentication.balance };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const client = new StakeRgs(launch, fetcher);
  await assert.rejects(() => client.play(1000000, 'base'));
  await client.authenticate();
  await assert.rejects(() => client.play(10001, 'base'));
  await client.play(1000000, 'base');
  await assert.rejects(() => client.endRound());
  winning = true; await client.play(1000000, 'base');
  await assert.rejects(() => client.play(1000000, 'base'));
  await client.endRound();
  assert.equal(paths.filter(p => p.endsWith('end-round')).length, 1);
});
test('ambiguous play is never retried until authentication reconciles the round', async () => {
  let plays = 0;
  const client = new StakeRgs(launch, async url => {
    if (String(url).endsWith('/play')) { plays++; throw new TypeError('Network disconnected'); }
    return new Response(JSON.stringify(authentication));
  });
  await client.authenticate();
  await assert.rejects(() => client.play(10000, 'base'));
  await assert.rejects(() => client.play(10000, 'base'));
  assert.equal(plays, 1);
  await client.authenticate();
  await assert.rejects(() => client.play(10000, 'base'));
  assert.equal(plays, 2);
});
test("Engine's documented RGS replies are read, including missing, null and unused fields", async () => {
  const jurisdiction = { socialCasino: false, disabledFullscreen: false, disabledTurbo: false, disabledSuperTurbo: false, disabledAutoplay: false,
    disabledSlamstop: false, disabledSpacebar: false, disabledBuyFeature: false, displayNetPosition: false, displayRTP: false, displaySessionTimer: false, minimumRoundDuration: 0 };
  // The authenticate example from Engine's API reference.
  const documented = { balance: { amount: 1000000000, currency: 'USD' }, round: null, meta: null,
    config: { gameID: '', minBet: 100000, maxBet: 10000000, stepBet: 100000, defaultBetLevel: 1000000, betLevels: [100000, 1000000, 10000000], betModes: {}, jurisdiction } };
  const variants = [
    documented,
    { ...documented, round: undefined },
    { ...documented, round: {} },
    { ...documented, round: { active: false, payoutMultiplier: 2, costMultiplier: 1, state: [], betID: 12345678901234567890 } },
    { ...documented, config: { ...documented.config, jurisdiction: null, betLevels: null, defaultBetLevel: null } },
    { ...documented, config: { ...documented.config, jurisdiction: { socialCasino: 'no', minimumRoundDuration: null } } },
  ];
  for (const body of variants) {
    const auth = await new StakeRgs(launch, async () => new Response(JSON.stringify(body))).authenticate();
    assert.equal(auth.round, null); assert.equal(auth.config.minBet, 100000);
  }
  // An unfinished round is kept, and its null fields count as missing.
  const active = { ...documented, round: { active: true, amount: 1000000, payout: 2000000, payoutMultiplier: 2, mode: 'target_200', event: null, state: [] } };
  const resumed = await new StakeRgs(launch, async () => new Response(JSON.stringify(active))).authenticate();
  assert.equal(resumed.round?.active, true); assert.equal(resumed.round?.event, undefined);
  // Engine's play example has no `active`: a payout keeps the round open until end-round, a 0x round is already closed.
  for (const [multiplier, open] of [[2.5, true], [0, false]] as const) {
    const client = new StakeRgs(launch, async url => new Response(JSON.stringify(String(url).endsWith('authenticate') ? documented
      : String(url).endsWith('/play') ? { balance: documented.balance, round: { payoutMultiplier: multiplier, costMultiplier: 1.0, state: [] } }
      : { balance: documented.balance })));
    await client.authenticate();
    assert.equal((await client.play(1000000, 'target_200')).round.active, open);
    if (open) await client.endRound(); else await assert.rejects(() => client.endRound());
  }
  // A reply that still cannot be read names the field, so the cause shows on screen.
  const broken = new StakeRgs(launch, async () => new Response(JSON.stringify({ ...documented, config: { ...documented.config, stepBet: 0 } })));
  await assert.rejects(() => broken.authenticate(), /\/wallet\/authenticate reply could not be read \(config\.stepBet\)/);
});
