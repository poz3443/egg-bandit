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
