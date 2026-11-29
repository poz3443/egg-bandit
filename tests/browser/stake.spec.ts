import { test, expect, type Page } from '@playwright/test';
import { MODE, MODES, MAX_PAYOUT, costOf } from '../../src/stake/math/config.js';
import { generateLibrary } from '../../src/stake/math/generate.js';
import { formatMoney, prizeUnits } from '../../src/stake/money.js';
import type { Book } from '../../src/stake/events.js';
import type { Round, Jurisdiction } from '../../src/stake/rgs.js';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';

const libraries = new Map<string, ReturnType<typeof generateLibrary>>();
const bookWhere = (mode: string, test: (book: Book) => boolean) => {
  if (!libraries.has(mode)) libraries.set(mode, generateLibrary(mode));
  const found = libraries.get(mode)!.find(item => test(item.book));
  if (!found) throw new Error(`No ${mode} book matches.`);
  return found.book;
};
const grabs = (book: Book) => book.events.filter(e => e.type === 'grab').length;
const BOOKS = {
  loss: () => bookWhere('base', b => b.payoutMultiplier === 0),
  small: () => bookWhere('base', b => b.payoutMultiplier > 0 && b.payoutMultiplier < 300 && grabs(b) >= 2),
  big: () => bookWhere('base', b => b.payoutMultiplier >= 1000 && b.payoutMultiplier < 5000 && b.events.length < 30),
  freeHeists: () => bookWhere('base', b => b.events.some(e => e.type === 'bonus') && b.events.length < 70),
  max: () => bookWhere('base', b => b.payoutMultiplier === MAX_PAYOUT),
  bonus: () => bookWhere('bonus', b => b.events.length < 70),
};
const launch = '/stake/?sessionID=browser-test&rgs_url=rgs.example.test';
const LEVELS = [10000, 20000, 50000, 1000000, 5000000, 100000000];
interface Fixture { books?: Partial<Record<string, Book>>; currency?: string; jurisdiction?: Jurisdiction; drop?: boolean | 'end'; balance?: number; roundMode?: string }
async function fixture(page: Page, options: Fixture = {}) {
  const books = { base: BOOKS.loss(), ...options.books };
  let amount = options.balance ?? 1_000_000_000, round: Round | null = null, drop = options.drop ?? false;
  const calls: string[] = [], plays: { amount: number; mode: string }[] = [], currency = options.currency ?? 'USD';
  // Turbo speed keeps long Free Heists rounds quick under the fake clock; speed never changes results.
  await page.addInitScript(() => { try { if (!localStorage.getItem('eb_stake_speed')) localStorage.setItem('eb_stake_speed', '2'); } catch { /* storage unavailable */ } });
  await page.route('https://rgs.example.test/**', async route => {
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } }); return; }
    const path = new URL(route.request().url()).pathname; calls.push(path);
    const body = route.request().postDataJSON();
    let response: unknown;
    if (path === '/wallet/authenticate') response = { balance: { amount, currency }, config: {
      minBet: 10000, maxBet: 100000000, stepBet: 10000, betLevels: LEVELS, defaultBetLevel: 1000000,
      gameModes: Object.fromEntries(MODES.map(({ mode, cost }) => [mode, { costMultiplier: cost, maxBet: 100000000 }])), jurisdiction: options.jurisdiction ?? {},
    }, round };
    else if (path === '/wallet/play') {
      expect(round?.active).not.toBe(true);
      const book = books[body.mode as keyof typeof books];
      if (!book) throw new Error(`No fixture book for mode ${body.mode}`);
      plays.push({ amount: body.amount, mode: body.mode });
      amount -= body.amount * costOf(body.mode);
      const payout = prizeUnits(body.amount, book.payoutMultiplier);
      round = { active: payout > 0, betID: 1, amount: body.amount, payout, payoutMultiplier: book.payoutMultiplier / 100, state: book.events, event: '0', mode: options.roundMode ?? body.mode };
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
  return { calls, plays };
}
async function complete(page: Page, timeout = 150000) {
  await expect.poll(async () => { await page.clock.runFor(2000); return page.locator('#primaryBtn').isEnabled(); }, { timeout, intervals: [50] }).toBe(true);
}
const usd = (units: number) => formatMoney(units, 'USD', true);

test('Stake local preview uses the same math and completes one heist', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.clock.install(); await page.goto('/stake/');
  await expect(page.locator('#primaryBtn')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#sessionStatus')).toHaveText('Local preview · Demo balance');
  await expect(page.locator('#amountGrid button')).toHaveCount(13);
  await expect(page.locator('#bonusBtn')).toBeVisible();
  await expect(page.locator('select')).toHaveCount(0);   // no native, unstyled controls in the bet bar
  await page.locator('#primaryBtn').click(); await complete(page);
  for (const viewport of [{ width: 390, height: 844 }, { width: 480, height: 320 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await expect(page.locator('#primaryBtn')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    expect(await page.locator('#scene').evaluate((canvas: HTMLCanvasElement) => canvas.clientHeight > 0)).toBe(true);
    await page.screenshot({ path: `test-results/stake-heist-${viewport.width}.png` });
  }
  expect(errors).toEqual([]);
});

for (const [name, pick] of [['loss', BOOKS.loss], ['small win', BOOKS.small], ['big win', BOOKS.big], ['Free Heists trigger', BOOKS.freeHeists], ['max win', BOOKS.max]] as const) {
  test(`Stake RGS ${name} settles once and shows the exact prize`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    const book = pick(), { calls, plays } = await fixture(page, { books: { base: book } });
    await page.clock.install(); await page.goto(launch);
    await expect(page.locator('#primaryBtn')).toBeEnabled();
    await expect(page.locator('#amountValue')).toHaveText('$1.00');
    await page.locator('#primaryBtn').click();
    await expect(page.locator('#primaryBtn')).toBeDisabled();
    await complete(page);
    await expect(page.locator('#resultAmount')).toHaveText(usd(prizeUnits(1000000, book.payoutMultiplier)));
    await expect(page.locator('#balance')).toHaveText(usd(1_000_000_000 - 1000000 + prizeUnits(1000000, book.payoutMultiplier)));
    if (book.payoutMultiplier === MAX_PAYOUT) await expect(page.locator('#bigWinTitle')).toHaveText('MAX WIN');
    expect(plays).toEqual([{ amount: 1000000, mode: MODE }]);
    expect(calls.filter(p => p === '/wallet/end-round')).toHaveLength(book.payoutMultiplier ? 1 : 0);
    expect(errors).toEqual([]);
  });
}

test('Free Heists needs a confirmation that shows the total; Cancel sends nothing and Space never starts it', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const book = BOOKS.bonus(), { plays, calls } = await fixture(page, { books: { base: BOOKS.loss(), bonus: book } });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#amountBtn').click(); await page.locator('#amountGrid button', { hasText: '$0.05' }).click();
  await expect(page.locator('#bonusCost')).toHaveText('$5.00');
  await page.locator('#bonusBtn').click();
  await expect(page.locator('#buyModal')).toHaveClass(/open/);
  await expect(page.locator('#buyPrice')).toHaveText('$5.00');
  await expect(page.locator('#buyDetail')).toHaveText('100× the play amount of $0.05');
  await page.locator('#buyCancel').click();
  await page.clock.runFor(1000);
  expect(plays).toEqual([]);
  await page.keyboard.press('Space'); await complete(page);
  expect(plays).toEqual([{ amount: 50000, mode: 'base' }]);
  await page.locator('#bonusBtn').click(); await page.locator('#buyConfirm').click();
  await complete(page);
  expect(plays).toEqual([{ amount: 50000, mode: 'base' }, { amount: 50000, mode: 'bonus' }]);
  await expect(page.locator('#resultAmount')).toHaveText(usd(prizeUnits(50000, book.payoutMultiplier)));
  await expect(page.locator('#balance')).toHaveText(usd(1_000_000_000 - 50000 - 50000 * 100 + prizeUnits(50000, book.payoutMultiplier)));
  expect(calls.filter(p => p === '/wallet/end-round')).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('a result for a different mode is rejected before animation and settlement', async ({ page }) => {
  const { calls } = await fixture(page, { books: { base: BOOKS.small() }, roundMode: 'bonus' });
  await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#bannerTitle')).toHaveText('Unable to continue');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(path => path === '/bet/event' || path === '/wallet/end-round')).toHaveLength(0);
});

test('a round is checkpointed event by event and settles once despite input during play', async ({ page }) => {
  const book = BOOKS.big(), { calls } = await fixture(page, { books: { base: book } });
  const progress: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/bet/event') progress.push(request.postDataJSON().event);
  });
  let releaseSettlement!: () => void;
  const settlement = new Promise<void>(resolve => { releaseSettlement = resolve; });
  await page.route('https://rgs.example.test/wallet/end-round', async route => { await settlement; await route.fallback(); });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#primaryLabel')).toHaveText('PLAYING');
  await expect(page.locator('#amountBtn')).toBeDisabled();
  await expect(page.locator('#bonusBtn')).toBeDisabled();
  await page.keyboard.press('Space');
  await page.locator('#primaryBtn').evaluate((button: HTMLButtonElement) => button.click());
  await expect.poll(async () => { await page.clock.runFor(1000); return page.locator('#primaryLabel').textContent(); }, { intervals: [50], timeout: 120000 }).toBe('FINISHING');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  await expect(page.locator('#balance')).toHaveText('$999.00');
  releaseSettlement(); await complete(page);
  await expect(page.locator('#balance')).toHaveText(usd(999_000_000 + prizeUnits(1000000, book.payoutMultiplier)));
  expect(progress).toEqual(book.events.map(event => String(event.index + 1)));
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(path => path === '/wallet/end-round')).toHaveLength(1);
  await page.clock.runFor(60000);
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
});

test('Stake reload resumes a committed play without another debit and keeps its amount', async ({ page }) => {
  const book = BOOKS.small(), { calls } = await fixture(page, { books: { base: book }, drop: true });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#amountBtn').click(); await page.locator('#amountGrid button', { hasText: '$0.05' }).click();
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#bannerTitle')).toHaveText('Unable to continue');
  await page.reload();
  await expect(page.locator('#primaryLabel')).toHaveText('RESUME');
  await expect(page.locator('#amountValue')).toHaveText('$0.05');
  await expect(page.locator('#amountBtn')).toBeDisabled();
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText(usd(prizeUnits(50000, book.payoutMultiplier)));
  await expect(page.locator('#amountValue')).toHaveText('$0.05');
  expect(calls.filter(p => p === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(p => p === '/wallet/end-round')).toHaveLength(1);
});

test('Stake replay loads without auth, replays twice and never enables play', async ({ page }) => {
  const book = BOOKS.small(), paths: string[] = [];
  await page.route('https://rgs.example.test/**', async route => {
    const request = route.request(); paths.push(new URL(request.url()).pathname);
    expect(request.method()).toBe('GET'); expect(request.postData()).toBeNull();
    await route.fulfill({ json: { payoutMultiplier: book.payoutMultiplier / 100, costMultiplier: 1, state: book.events }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.clock.install(); await page.setViewportSize({ width: 480, height: 320 });
  await page.goto(`/stake/?replay=true&rgs_url=rgs.example.test&game=example&version=1&mode=base&event=${book.id}&amount=10000&currency=XSC&social=true`);
  await expect(page.locator('#primaryLabel')).toHaveText('PLAY REPLAY');
  await expect(page.locator('#amountBtn')).toBeHidden(); await expect(page.locator('#bonusBtn')).toBeHidden(); await expect(page.locator('#balanceBox')).toBeHidden();
  await expect(page.locator('#primarySub')).toHaveText('0.01 SC · 1×');
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText(formatMoney(prizeUnits(10000, book.payoutMultiplier), 'XSC', true));
  await expect(page.locator('#primaryLabel')).toHaveText('PLAY AGAIN');
  await page.locator('#primaryBtn').click(); await complete(page);
  expect(paths).toEqual([`/bet/replay/example/1/base/${book.id}`]);
  await page.screenshot({ path: 'test-results/stake-replay.png' });
});

test('a Free Heists replay shows the real total, not just the play amount', async ({ page }) => {
  const book = BOOKS.bonus();
  await page.route('https://rgs.example.test/**', route => route.fulfill({ json: { payoutMultiplier: book.payoutMultiplier / 100, costMultiplier: 100, state: book.events }, headers: { 'access-control-allow-origin': '*' } }));
  await page.clock.install();
  await page.goto(`/stake/?replay=true&rgs_url=rgs.example.test&game=example&version=1&mode=bonus&event=${book.id}&amount=1000000&currency=EUR`);
  await expect(page.locator('#primarySub')).toHaveText('Free Heists · €1.00 × 100 = €100.00');
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText(formatMoney(prizeUnits(1000000, book.payoutMultiplier), 'EUR', true));
});

test('Stake social and jurisdiction flags control wording, features, speed and keyboard input', async ({ page }) => {
  const { calls } = await fixture(page, { currency: 'XGC', jurisdiction: { socialCasino: true, disabledTurbo: true, disabledSpacebar: true, disabledBuyFeature: true, displaySessionTimer: true, displayNetPosition: true, minimumRoundDuration: 3 } });
  await page.clock.install(); await page.setViewportSize({ width: 390, height: 844 }); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.keyboard.press('Space'); expect(calls.filter(p => p === '/wallet/play')).toHaveLength(0);
  await page.clock.fastForward(1000); await expect(page.locator('#sessionMetrics')).toBeVisible();
  await expect(page.locator('#sessionMetrics')).toContainText('Session time:');
  await expect(page.locator('#bonusBtn')).toBeHidden();
  await expect(page.locator('#turboBtn')).toBeHidden();
  await page.locator('#settingsBtn').click();
  await expect(page.locator('[data-speed="1"]')).toBeHidden(); await expect(page.locator('[data-speed="2"]')).toBeHidden();
  await page.locator('#setDone').click();
  const text = await page.locator('body').textContent();
  expect(text).not.toMatch(/\b(bets?|betting|cash|wager|buy|bought|credit|currency|deposit|fund|gamble|money|paid|pay|payer|pays|purchase|rebet|stake|withdraw|paytable)\b|cost of|total bet|pay table|win feature|bonus buy/i);
  expect(text).not.toContain('$');
  await page.locator('#infoBtn').click();
  // Studio requires Engine's general disclaimer word for word.
  await expect(page.locator('#gameDisclaimer')).toHaveText("Malfunction voids all wins and plays. A consistent internet connection is required. In the event of a disconnection, reload the game to finish any uncompleted rounds. The expected return is calculated over many plays. The game display is not representative of any physical device and is for illustrative purposes only. Winnings are settled according to the amount received from the Remote Game Server and not from events within the web browser. TM and © 2026 Engine.");
  const controls = await page.locator('#controlsTable th').allTextContents();
  for (const control of ['Play', 'Space bar', '− / +', 'Play amount', 'Free Heists', 'Lightning', 'Speaker', '?', 'Menu', 'Prize table']) expect(controls).toContain(control);
  await page.locator('#infoOk').click();
  await page.screenshot({ path: 'test-results/stake-mobile.png' });
});

async function productionBundle(page: Page) {
  const root = resolve('release/stake/frontend');
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff': 'font/woff', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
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
  const book = BOOKS.small(), { calls } = await fixture(page, { books: { base: book } });
  await page.clock.install(); await page.goto('/upload/?sessionID=browser-test&rgs_url=rgs.example.test');
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText(usd(prizeUnits(1000000, book.payoutMultiplier)));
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
  await page.goto('/upload/?replay=true&rgs_url=rgs.example.test&game=example&version=1&mode=base&event=1');
  await expect(page.locator('#bannerSub')).toHaveText('This replay could not be found.');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  expect(paths).toEqual(['/bet/replay/example/1/base/1']);
});

test('lost settlement response reloads the credited balance without settling twice', async ({ page }) => {
  const book = BOOKS.small(), { calls } = await fixture(page, { books: { base: book }, drop: 'end' });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#primaryBtn').click();
  await expect.poll(async () => { await page.clock.runFor(1000); return page.locator('#bannerTitle').textContent(); }, { intervals: [50], timeout: 60000 }).toBe('Unable to continue');
  await page.reload();
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await expect(page.locator('#balance')).toHaveText(usd(999_000_000 + prizeUnits(1000000, book.payoutMultiplier)));
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
  expect(calls.filter(path => path === '/wallet/end-round')).toHaveLength(1);
});

test('operator minimum round duration keeps play disabled after the animation', async ({ page }) => {
  const book = BOOKS.loss(), { calls } = await fixture(page, { books: { base: book }, jurisdiction: { minimumRoundDuration: 60 } });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled(); await page.locator('#primaryBtn').click();
  await page.clock.runFor(20000);
  await expect(page.locator('#resultAmount')).toHaveText('$0.00');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  await page.clock.runFor(45000); await complete(page);
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(1);
});

test('Space plays like the Play button even after another control was clicked, but not inside a window', async ({ page }) => {
  const { plays } = await fixture(page);
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#betDec').click(); await expect(page.locator('#amountValue')).toHaveText('$0.05');
  await page.keyboard.press('Space'); await complete(page);
  expect(plays).toEqual([{ amount: 50000, mode: 'base' }]); await expect(page.locator('#amountValue')).toHaveText('$0.05');
  await page.locator('#turboBtn').click(); await page.keyboard.press('Space'); await complete(page);
  expect(plays).toHaveLength(2);
  await page.locator('#infoBtn').click(); await page.keyboard.press('Space'); await page.clock.runFor(1000);
  await page.keyboard.press('Escape'); await page.locator('#amountBtn').click(); await page.keyboard.press('Space'); await page.clock.runFor(1000);
  expect(plays).toHaveLength(2);
});

test('a play the balance cannot cover is explained and never sent', async ({ page }) => {
  const { calls } = await fixture(page, { balance: 5000 });
  await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primarySub')).toHaveText('Balance too low');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  await expect(page.locator('#bonusBtn')).toBeDisabled();
  await page.keyboard.press('Space'); await page.clock.runFor(500);
  await expect(page.locator('#bannerTitle')).toHaveText('Balance too low');
  await expect(page.locator('#primaryLabel')).toHaveText('PLAY');
  expect(calls.filter(path => path === '/wallet/play')).toHaveLength(0);
});

test('popout S (400x225) keeps the scene and every control visible', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 400, height: 225 }); await page.clock.install(); await page.goto(launch);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
  expect((await box('#scene')).height).toBeGreaterThanOrEqual(90);
  for (const selector of ['#primaryBtn', '#betDec', '#betInc', '#amountBtn', '#bonusBtn', '#turboBtn', '#soundBtn', '#infoBtn', '#settingsBtn', '#fairPill', '#balance']) {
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
  const book = BOOKS.big();
  await fixture(page, { currency: 'XSC', books: { base: book } });
  await page.clock.install(); await page.goto(`${launch}&social=true`);
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#primaryBtn').click(); await complete(page);
  await expect(page.locator('#resultAmount')).toHaveText(formatMoney(prizeUnits(1000000, book.payoutMultiplier), 'XSC', true));
  const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn);
  expect(drawn.length).toBeGreaterThan(0);
  expect(drawn.filter(text => text.includes('$'))).toEqual([]);
});
