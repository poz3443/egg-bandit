import { test, expect } from '@playwright/test';

for (const host of ['localhost', '127.0.0.1']) {
  test(`local launch accepts ${host} without PUBLIC_ORIGIN`, async ({ page }) => {
    const session = page.waitForResponse(response => response.url().endsWith('/api/session'));
    await page.goto(`http://${host}:5173`);
    expect((await session).status()).toBe(200);
    await expect(page.locator('#primaryBtn')).toBeEnabled();
    await expect(page.locator('#balance')).toHaveText('$1,000.00');
  });
}

test('original game boots, settles a round and retains balance on reload', async ({ page }) => {
  const errors: string[] = [], external: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith('http://127.0.0.1:5173')) external.push(r.url()); });
  await page.goto('/');
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await expect(page.locator('#balance')).toHaveText('$1,000.00');
  await page.locator('#autoToggle').click();
  await page.locator('#autoCashInput').fill('1.01');
  await page.locator('#autoCashInput').blur();
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#history .hchip')).toHaveCount(1, { timeout: 15000 });
  await expect(page.locator('#primaryLabel')).toHaveText('BET');
  await expect(page.locator('#primaryBtn')).toBeEnabled({ timeout: 10000 });
  const balance = await page.locator('#balance').textContent();
  await page.reload();
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await expect(page.locator('#balance')).toHaveText(balance!);
  await expect(page.locator('#history .hchip')).toHaveCount(1);
  await page.locator('#fairPill').click();
  await page.locator('#fairRotate').click();
  await expect(page.locator('#fairHint')).toContainText('revealed');
  expect(errors).toEqual([]); expect(external).toEqual([]);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 480, height: 320 }, { width: 1440, height: 900 }]) {
  test(`canvas and controls remain usable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport); await page.goto('/');
    await expect(page.locator('#primaryBtn')).toBeEnabled();
    expect(await page.locator('#scene').evaluate((c: HTMLCanvasElement) => c.width > 0 && c.height > 0)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('#settingsBtn').click();
    await page.locator('#setSound').click();
    await expect(page.locator('#setSound')).toHaveAttribute('aria-checked', 'false');
    await page.locator('#setDone').click();
    await page.screenshot({ path: `test-results/game-${viewport.width}.png` });
  });
}
test('Stake launch fails closed and never creates a demo wallet', async ({ page }) => {
  const api: string[] = [];
  page.on('request', r => { if (r.url().includes('/api/')) api.push(r.url()); });
  await page.goto('/?sessionID=test&rgs_url=rgs.example.com');
  await expect(page.locator('#primaryLabel')).toHaveText('UNAVAILABLE');
  await expect(page.locator('#primaryBtn')).toBeDisabled();
  expect(api).toEqual([]);
});

test('a lost start response resumes the committed round without a second debit', async ({ page }) => {
  let dropped = false;
  await page.route('**/api/action', async route => {
    const body = route.request().postDataJSON();
    if (!dropped && body.action.type === 'start') {
      dropped = true;
      await route.fetch(); // The server commits, but the client never receives the result.
      await route.abort('connectionreset');
    } else await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('#primaryBtn')).toBeEnabled();
  await page.locator('#primaryBtn').click();
  await expect(page.locator('#bannerTitle')).toHaveText('Reload to resume');
  const before = await page.request.post('/api/session', { data: {} });
  expect((await before.json()).snapshot.stats.rounds).toBe(1);
  await page.reload();
  await expect(page.locator('#balance')).toHaveText('$995.00');
  await page.locator('#autoToggle').click();
  await page.locator('#autoCashInput').fill('1.01');
  await page.locator('#autoCashInput').blur();
  await expect(page.locator('#history .hchip')).toHaveCount(1, { timeout: 20000 });
  const after = await page.request.post('/api/session', { data: {} });
  expect((await after.json()).snapshot.stats.rounds).toBe(1);
});
