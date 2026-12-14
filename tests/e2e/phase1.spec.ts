import { expect, test, type Page } from '@playwright/test';

/** WebGL driver chatter from the software renderer in CI (SwiftShader), not from the app. */
const IGNORED = [/GL Driver Message/, /GPU stall due to ReadPixels/];

function collectConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !IGNORED.some((r) => r.test(m.text()))) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

const SHOTS = 'screenshots/phase1';

test('dyno: start, idle, hold WOT, x-ray, settings – no console errors', async ({ page }) => {
  const problems = collectConsole(page);
  await page.goto('/');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/01-dyno-off.png` });

  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await page.waitForTimeout(3000);
  const idle = await page.evaluate(() => (window as any).__engineLab.snapshot());
  expect(idle.rpm).toBeGreaterThan(820);
  expect(idle.rpm).toBeLessThan(1000);
  await page.screenshot({ path: `${SHOTS}/02-dyno-idle.png` });

  await page.click('.seg button:has-text("Hold")');
  await page.click('.quick button:has-text("WOT")');
  await page.waitForTimeout(6000);
  const wot = await page.evaluate(() => (window as any).__engineLab.snapshot());
  expect(wot.torqueNm).toBeGreaterThan(220);
  expect(wot.torqueNm).toBeLessThan(275);
  await page.screenshot({ path: `${SHOTS}/03-dyno-hold-wot.png` });

  await page.click('.pill-btn:has-text("X-ray")');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${SHOTS}/04-dyno-xray.png` });
  await page.click('.pill-btn:has-text("X-ray")');

  await page.click('.nav-item[data-screen="settings"]');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/05-settings.png` });
  const audioState = await page.locator('dl.kv dd').first().textContent();
  expect(audioState).toBe('running');

  expect(problems, problems.join('\n')).toEqual([]);
});

test('disabled screens are not clickable and say which phase they come in', async ({ page }) => {
  await page.goto('/');
  const service = page.locator('.nav-item[data-screen="service"]');
  await expect(service).toBeDisabled();
  await expect(service).toHaveAttribute('title', /Phase 5/);
  // logs exist since phase 3, garage since phase 4a.1, builder since B.1
  await expect(page.locator('.nav-item[data-screen="builder"]')).toBeEnabled();
  await expect(page.locator('.nav-item[data-screen="logs"]')).toBeEnabled();
  await expect(page.locator('.nav-item[data-screen="garage"]')).toBeEnabled();
});

test('GLB path: procedural model exported as GLB loads and animates through the same rig', async ({ page }) => {
  const problems = collectConsole(page);
  await page.goto('/');
  // the app boots after the garage is loaded from IndexedDB (Phase 4a)
  await page.waitForFunction(() => (window as any).__engineLab);
  const r = await page.evaluate(() => (window as any).__engineLab.glbSelfTest());
  expect(r.pistonsFound).toBe(4);
  expect(r.crankFound).toBe(true);
  expect(r.pistonMoved).toBe(true);
  expect(problems, problems.join('\n')).toEqual([]);
});
