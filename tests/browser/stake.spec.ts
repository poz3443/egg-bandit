import { test, expect, type Page } from '@playwright/test';
import { MODE, TARGETS } from '../../src/stake/math/config.js';
import { generateLibrary } from '../../src/stake/math/generate.js';
import { prizeUnits } from '../../src/stake/money.js';
import type { Round, Jurisdiction } from '../../src/stake/rgs.js';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
const libraries = new Map<string, ReturnType<typeof generateLibrary>>();
const modeFor = (payout: number) => payout ? `target_${payout}` : MODE;
const bookFor = (payout: number) => {
  const mode = modeFor(payout);
  if (!libraries.has(mode)) libraries.set(mode, generateLibrary(mode));
  return libraries.get(mode)!.find(item => item.book.payoutMultiplier === payout)!.book;
};
const launch = '/stake/?sessionID=browser-test&rgs_url=rgs.example.test';
async function fixture(page: Page, payout = 200, currency = 'USD', jurisdiction: Jurisdiction = {}, drop: boolean | 'end' = false, bookPayout = payout, balance = 1000000000) {
  const book = bookFor(bookPayout);
  let amount = balance, round: Round | null = null;
  const calls: string[] = [];
  await page.route('https://rgs.example.test/**', async route => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } }); return; }
    const path = new URL(route.request().url()).pathname; calls.push(path);
    const body = route.request().postDataJSON();
    let response: unknown;
    if (path === '/wallet/authenticate') response = { balance: { amount, currency }, config: {
      minBet: 10000, maxBet: 100000000, stepBet: 10000, betLevels: [10000, 20000, 50000, 1000000, 5000000, 100000000], defaultBetLevel: 10000,
      gameModes: Object.fromEntries(TARGETS.map(target => [target.mode, { costMultiplier: 1, maxBet: 100000000 }])), jurisdiction,
    }, round };
    else if (path === '/wallet/play') {
      expect(round?.active).not.toBe(true); expect(body.mode).toBe(modeFor(payout));
      amount -= body.amount;
      round = { active: payout > 0, betID: 1, amount: body.amount, payout: prizeUnits(body.amount, payout), payoutMultiplier: payout / 100, state: book.events, event: '0', mode: body.mode };
      if (drop === true) { drop = false; await route.abort('connectionreset'); return; }
      response = { balance: { amount, currency }, round };
    } else if (path === '/bet/event') {
      expect(round?.active).toBe(true); round!.event = body.event; response = { event: body.event };
    } else if (path === '/wallet/end-round') {
      expect(round?.active).toBe(true); amount += round!.payout!; round!.active = false; response = { balance: { amount, currency } };
      if (drop === 'end') { drop = false; await route.abort('connectionreset'); return; }
    } else throw new Error(`Unexpected endpoint ${path}`);
    await route.fulfill({ json: response, headers: { 'access-control-allow-origin': '*' } });
  });
  return calls;
}
async function complete(page: Page) {
  await expect.poll(async () => { await page.clock.fastForward(1000); return page.locator('#primaryBtn').isEnabled(); }, { timeout: 25000, intervals: [75] }).toBe(true);
}

test('Stake local preview uses the same math and completes one automatic heist', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.clock.install(); await page.goto('/stake/');
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await expect(page.locator('#sessionStatus')).toHaveText('Local preview · Demo credits');
  await expect(page.locator('#betSelect option')).toHaveCount(13);
  await expect(page.locator('#targetSelect option')).toHaveCount(11);
  await expect(page.locator('#targetSelect')).toHaveValue('target_200');
  await expect(page.locator('#autoToggle')).toHaveCount(0);
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#history .hchip')).toHaveCount(1);
  for (const viewport of [{ width: 390, height: 844 }, { width: 480, height: 320 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await expect(page.locator('#targetSelect')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('.betctl').evaluate(control => control.scrollWidth <= control.clientWidth)).toBe(true);
    expect(await page.locator('#scene').evaluate((canvas: HTMLCanvasElement) => canvas.clientHeight > 0)).toBe(true);
    await page.screenshot({ path: `test-results/stake-target-${viewport.width}.png` });
  }
  expect(errors).toEqual([]);
});

for (const payout of [0, 150, 200, 300, 1000000]) {
  test(`Stake RGS ${payout / 100}x outcome settles correctly and displays exact prizes`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    const calls = await fixture(page, payout);
    await page.clock.install(); await page.goto(launch);
    await expect(page.locator('#primaryBtn')).toBeEnabled();
    await expect(page.locator('#betSelect option')).toHaveCount(6);
    await expect(page.locator('#targetSelect')).toHaveValue('target_200');
    await page.locator('#targetSelect').selectOption(modeFor(payout));
    await page.locator('#primaryBtn').click();
    await expect(page.locator('#primaryBtn')).toBeDisabled();
    await complete(page);
    const prizes: Record<number, string> = { 0: '$0.00', 150: '$0.015', 200: '$0.02', 300: '$0.03', 1000000: '$100.00' };
    await expect(page.locator('#resultAmount')).toHaveText(prizes[payout]);
    if (payout === 150) await expect(page.locator('#balance')).toHaveText('$1,000.005');
    expect(calls.filter(p => p === '/wallet/play')).toHaveLength(1);
    expect(calls.filter(p => p === '/wallet/end-round')).toHaveLength(payout ? 1 : 0);
    expect(errors).toEqual([]);
  });
}

test('a result for a different target is rejected before animation and settlement', async ({ page }) => {
  const calls = await fixture(page, 300, 'USD', {}, false, 200);
  await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#targetSelect').selectOption('target_300');
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#bannerTitle')).toHaveText('Unable to continue');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(path => path === '/bet/event' || path === '/wallet/end-round')).toHaveLength(0);
});

test('a predetermined round auto-collects once despite input and speed changes', async ({ page }) => {
  const payout = 1000, book = bookFor(payout);
  const calls = await fixture(page, payout);
  const progress: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/bet/event') progress.push(request.postDataJSON().event);
  });
  // Hold the settlement response so controls can be checked while the wallet is pending.
  let releaseSettlement!: () => void;
  const settlement = new Promise<void>(resolve => { releaseSettlement = resolve; });
  await page.route('https://rgs.example.test/wallet/end-round', async route => {
    await settlement; await route.fallback();
  });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#betSelect').selectOption('1000000');
  await page.locator('#targetSelect').selectOption(modeFor(payout));
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#primaryLabel')).toHaveText('PLAYING');
  await expect(page.locator('#betSelect')).toBeDisabled();
  await expect(page.locator('#targetSelect')).toBeDisabled();
  await page.locator('#targetSelect').evaluate((select: HTMLSelectElement) => { select.value = 'target_200'; select.dispatchEvent(new Event('change')); });
  await expect(page.locator('#targetSelect')).toHaveValue(modeFor(payout));
  await expect(page.locator('#autoToggle, #autoCashInput, #timerBar')).toHaveCount(0);
  await page.locator('#settingsBtn').click();
  await page.locator('[data-speed="2"]').click();
  await page.locator('#setDone').click();
  await page.keyboard.press('Space');
  await page.locator('#primaryBtn').evaluate((button: HTMLButtonElement) => button.click());
  await expect.poll(async () => {
    await page.clock.fastForward(1000);
    return page.locator('#primaryLabel').textContent();
  }, { intervals: [75] }).toBe('COLLECTING');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  await expect(page.locator('#resultAmount')).toHaveText('$10.00');
  await expect.poll(async () => {
    await page.clock.fastForward(1000);
    return page.locator('#primaryLabel').textContent();
  }, { intervals: [75] }).toBe('FINISHING');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  await expect(page.locator('#balance')).toHaveText('$999.00');
  await page.keyboard.press('Space');
  await page.locator('#primaryBtn').evaluate((button: HTMLButtonElement) => button.click());
  releaseSettlement(); await complete(page);
  await expect(page.locator('#balance')).toHaveText('$1,009.00');
  await expect(page.locator('#history .hchip')).toHaveCount(1);
  await expect(page.locator('#history .hchip')).toHaveText('10×');
  expect(progress).toEqual(book.events.map(event => String(event.index + 1)));
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(path => path === '/wallet/end-round')).toHaveLength(1);
  await page.clock.fastForward(60000);
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
});

test('Stake reload resumes a committed play without another wallet debit', async ({ page }) => {
  const calls = await fixture(page, 150, 'USD', {}, true);
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#targetSelect').selectOption('target_150');
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#bannerTitle')).toHaveText('Unable to continue');
  await page.evaluate(() => localStorage.setItem('eb_stake_target', 'target_500'));
  await page.reload();
  await expect(page.locator('#primaryLabel')).toHaveText('RESUME');
  await expect(page.locator('#targetSelect')).toHaveValue('target_150');
  await expect(page.locator('#targetSelect')).toBeDisabled();
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText('$0.015');
  expect(calls.filter(p => p === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(p => p === '/wallet/end-round')).toHaveLength(1);
});

test('Stake replay loads without auth, replays twice and never enables betting', async ({ page }) => {
  const book = bookFor(150), paths: string[] = [];
  await page.route('https://rgs.example.test/**', async route => {
    const request = route.request(); paths.push(new URL(request.url()).pathname);
    expect(request.method()).toBe('GET'); expect(request.postData()).toBeNull();
    await route.fulfill({ json: { payoutMultiplier: 1.5, costMultiplier: 1, state: book.events }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.clock.install(); await page.setViewportSize({ width: 480, height: 320 });
  await page.goto('/stake/?replay=true&rgs_url=rgs.example.test&game=example&version=1&mode=target_150&event=2049&amount=10000&currency=XSC&social=true');
  await expect(page.locator('#primaryLabel')).toHaveText('PLAY REPLAY');
  await expect(page.locator('#targetSelect')).toBeHidden();
  await expect(page.locator('#targetHint')).toHaveText('Recorded target: 1.5×');
  await expect(page.locator('#betSelect')).toBeHidden(); await expect(page.locator('#balanceBox')).toBeHidden();
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText('0.015 SC');
  await expect(page.locator('#primaryLabel')).toHaveText('PLAY AGAIN');
  await page.locator('#primaryBtn').click(); await complete(page);
  expect(paths).toEqual(['/bet/replay/example/1/target_150/2049']);
  await page.screenshot({ path: 'test-results/stake-replay.png' });
});

test('Stake social and jurisdiction flags control wording, speed and keyboard input', async ({ page }) => {
  const calls = await fixture(page, 150, 'XGC', { socialCasino: true, disabledTurbo: true, disabledSpacebar: true, displaySessionTimer: true, displayNetPosition: true, minimumRoundDuration: 3 });
  await page.clock.install(); await page.setViewportSize({ width: 390, height: 844 }); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.keyboard.press('Space'); expect(calls.filter(p => p === '/wallet/play')).toHaveLength(0);
  await page.clock.fastForward(1000); await expect(page.locator('#sessionMetrics')).toBeVisible();
  await expect(page.locator('#sessionMetrics')).toContainText('Session time:');
  await page.locator('#settingsBtn').click();
  await expect(page.locator('[data-speed="1"]')).toBeHidden(); await expect(page.locator('[data-speed="2"]')).toBeHidden();
  await page.locator('#setDone').click();
  const text = await page.locator('body').textContent();
  expect(text).not.toMatch(/\b(bets?|betting|cash|wager|buy|bought|credit|currency|deposit|fund|gamble|money|paid|pay|payer|pays|purchase|rebet|stake|withdraw)\b/i);
  await page.locator('#infoBtn').click();
  await expect(page.locator('#gameDisclaimer')).toContainText('remote game server');
  await page.locator('#infoOk').click();
  await page.screenshot({ path: 'test-results/stake-mobile.png' });
});

async function productionBundle(page: Page) {
  const root = resolve('release/stake/frontend');
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2' };
  await page.route('http://127.0.0.1:5173/upload/**', async route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/upload\//, '') || 'index.html';
    const file = resolve(root, path);
    expect(file.startsWith(`${root}/`)).toBe(true);
    await route.fulfill({ body: await readFile(file), contentType: types[extname(file)] ?? 'application/octet-stream' });
  });
}
test('production upload works under a URL prefix and requires a real RGS launch', async ({ page }) => {
  const errors: string[] = [], localRequests: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => { if (request.url().includes('/stake-local/')) localRequests.push(request.url()); });
  await productionBundle(page);
  const calls = await fixture(page, 150);
  await page.clock.install(); await page.goto('/upload/?sessionID=browser-test&rgs_url=rgs.example.test');
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#targetSelect').selectOption('target_150');
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText('$0.015');
  expect(calls.filter(path => path === '/wallet/end-round')).toHaveLength(1);
  await page.goto('/upload/');
  await expect(page.locator('#bannerSub')).toHaveText('Launch this game from your casino.');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  expect(localRequests).toEqual([]); expect(errors).toEqual([]);
});

test('an unavailable production replay shows an error without authenticating or playing', async ({ page }) => {
  await productionBundle(page);
  const paths: string[] = [];
  await page.route('https://rgs.example.test/**', async route => {
    paths.push(new URL(route.request().url()).pathname);
    await route.fulfill({ status: 404, body: 'Not found', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/upload/?replay=true&rgs_url=rgs.example.test&game=example&version=1&mode=target_200&event=1');
  await expect(page.locator('#bannerSub')).toHaveText('This replay could not be found.');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  expect(paths).toEqual(['/bet/replay/example/1/target_200/1']);
});

test('lost settlement response reloads the credited balance without settling twice', async ({ page }) => {
  const calls = await fixture(page, 150, 'USD', {}, 'end');
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#betSelect').selectOption('1000000'); await page.locator('#targetSelect').selectOption('target_150'); await page.locator('#primaryBtn').click();
  await expect.poll(async () => { await page.clock.fastForward(1000); return page.locator('#bannerTitle').textContent(); }, { intervals: [75] }).toBe('Unable to continue');
  await page.reload();
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await expect(page.locator('#balance')).toHaveText('$1,000.50');
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(path => path === '/wallet/end-round')).toHaveLength(1);
});

test('operator minimum round duration keeps play disabled after the animation', async ({ page }) => {
  const calls = await fixture(page, 150, 'USD', { minimumRoundDuration: 30 });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled(); await page.locator('#targetSelect').selectOption('target_150'); await page.locator('#primaryBtn').click();
  await expect.poll(async () => { await page.clock.fastForward(1000); return page.locator('#resultAmount').textContent(); }, { intervals: [75] }).toBe('$0.015');
  await page.clock.fastForward(10000);
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  expect(calls.filter(path => path === '/wallet/end-round')).toHaveLength(0);
  await page.clock.fastForward(30000); await complete(page);
  expect(calls.filter(path => path === '/wallet/end-round')).toHaveLength(1);
});

test('Space plays like the Play button even after another control was clicked, but not inside a window', async ({ page }) => {
  const calls = await fixture(page, 0);
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  const plays = () => calls.filter(path => path === '/wallet/play').length;
  await page.locator('#betInc').click(); await expect(page.locator('#betSelect')).toHaveValue('20000');
  await page.keyboard.press('Space'); await complete(page);
  expect(plays()).toBe(1); await expect(page.locator('#betSelect')).toHaveValue('20000');
  await page.locator('#targetSelect').selectOption('target_200'); await page.keyboard.press('Space'); await complete(page);
  expect(plays()).toBe(2);
  await page.locator('#infoBtn').click(); await page.keyboard.press('Space'); await page.clock.fastForward(1000);
  expect(plays()).toBe(2);
});

test('a play the balance cannot cover is explained and never sent', async ({ page }) => {
  const calls = await fixture(page, 200, 'USD', {}, false, 200, 5000);
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primarySub')).toHaveText('Balance too low');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  await page.keyboard.press('Space'); await page.clock.fastForward(500);
  await expect(page.locator('#bannerTitle')).toHaveText('Balance too low');
  await expect(page.locator('#primaryLabel')).toHaveText('PLAY');
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(0);
});

test('popout S (400x225) keeps the scene and every main control visible', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 400, height: 225 }); await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
  expect((await box('#scene')).height).toBeGreaterThanOrEqual(90);
  for (const selector of ['#primaryBtn', '#betDec', '#betInc', '#betSelect', '#targetSelect', '#infoBtn', '#settingsBtn', '#fairPill', '#balance']) {
    const b = await box(selector);
    expect(b.y >= 0 && b.y + b.height <= 225 && b.x >= 0 && b.x + b.width <= 400, selector).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#primaryBtn').click(); await complete(page);
  await page.screenshot({ path: 'test-results/stake-popout-s.png' });
});

test('social play never draws a "$" on the scene', async ({ page }) => {
  await page.addInitScript(() => {
    const drawn: string[] = ((window as unknown as { drawn: string[] }).drawn = []);
    for (const name of ['fillText', 'strokeText'] as const) {
      const original = CanvasRenderingContext2D.prototype[name];
      CanvasRenderingContext2D.prototype[name] = function (this: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth?: number) {
        drawn.push(String(text)); return original.call(this, text, x, y, maxWidth);
      };
    }
  });
  await fixture(page, 200, 'XSC');
  await page.clock.install(); await page.goto(`${launch}&social=true`);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText('0.02 SC');
  const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn);
  expect(drawn.length).toBeGreaterThan(0);
  expect(drawn.filter(text => text.includes('$'))).toEqual([]);
  const controls = await page.locator('#controlsTable th').allTextContents();
  for (const control of ['Play', 'Space bar', '− / +', 'Amount menu', 'Quick amounts', 'Target menu', '?', '☰ Menu', 'Prize table', 'Recent rounds']) expect(controls).toContain(control);
});
