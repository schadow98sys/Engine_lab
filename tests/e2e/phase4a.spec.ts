import { expect, test, type Page } from '@playwright/test';

const IGNORED = [/GL Driver Message/, /GPU stall due to ReadPixels/];
function collectConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !IGNORED.some((r) => r.test(m.text()))) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

const SHOTS = 'screenshots/phase4a';
const snap = (page: Page) => page.evaluate(() => (window as any).__engineLab.snapshot());

async function boot(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).__engineLab);
  await page.waitForTimeout(800);
}

test('garage: alle Motoren als Slots, V8 laden, starten, Allrad-Rolle; Slot kopieren/umbenennen/löschen', async ({ page }) => {
  test.setTimeout(180000);
  const problems = collectConsole(page);
  await page.goto('/');
  await boot(page);
  await page.click('.nav-item[data-screen=garage]');
  await expect(page.locator('.g-card')).toHaveCount(10);
  await page.screenshot({ path: `${SHOTS}/01-garage.png` });

  // copy the 2.0 TDI, rename the copy, delete it again (two clicks)
  await page.click('.g-card[data-slot="vw-20-tdi-cr-150"] button:has-text("Kopieren")');
  await expect(page.locator('.g-card')).toHaveCount(11);
  const copy = page.locator('.g-card').last();
  await copy.locator('button:has-text("Umbenennen")').click();
  await copy.locator('.g-name-in').fill('Golf Stage 1');
  await copy.locator('button:has-text("OK")').click();
  await expect(page.locator('.g-card').last()).toContainText('Golf Stage 1');
  await page.locator('.g-card').last().locator('button.danger').click();
  await page.locator('.g-card').last().locator('button.danger').click();
  await expect(page.locator('.g-card')).toHaveCount(10);

  // load the 4.0 TDI V8 (page reloads with the new engine)
  await Promise.all([page.waitForEvent('load'), page.click('.g-card[data-slot="audi-40-tdi-v8-435"] button:has-text("Laden")')]);
  await boot(page);
  await expect(page.locator('.topbar, header').first()).toContainText('4.0 TDI V8');
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await page.waitForTimeout(2500);
  const idle = await snap(page);
  expect(idle.rpm).toBeGreaterThan(580);
  expect(idle.rpm).toBeLessThan(760);
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');
  await page.screenshot({ path: `${SHOTS}/02-v8-dyno.png` });
  await page.click('.pill-btn:has-text("X-ray")');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/03-v8-xray.png` });
  await page.click('.pill-btn:has-text("X-ray")');

  // free revving: WOT blip, then back to idle
  await page.click('.quick button:has-text("WOT")');
  await page.waitForTimeout(1200);
  expect((await snap(page)).rpm).toBeGreaterThan(2000);
  await page.click('.quick button:has-text("0")');
  await page.waitForTimeout(2500);

  // AWD roller: no clutch pedal, 8 gears, drives off
  await page.click('.stand-seg button:has-text("Rolle")');
  await page.waitForTimeout(1500);
  await expect(page.locator('.clutch-col')).toBeHidden();
  await page.click('.gear-btn[title^="Hochschalten"]');
  await page.click('.quick button:has-text("50")');
  await page.waitForTimeout(3000);
  const s = await snap(page);
  expect(s.gear).toBeGreaterThanOrEqual(1);
  expect(s.speedKmh).toBeGreaterThan(10);
  await page.screenshot({ path: `${SHOTS}/04-v8-allrad-rolle.png` });
  await page.click('.quick button:has-text("0")');

  // tune: V8 shows rail + second charger tiles
  await page.click('.nav-item[data-screen=tune]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/05-v8-tune.png` });

  // reload: the last slot comes back
  await page.reload();
  await boot(page);
  await expect(page.locator('.topbar, header').first()).toContainText('4.0 TDI V8');
  expect(problems).toEqual([]);
});

for (const [slot, name] of [['audi-25-tdi-v6-180', '2.5 TDI V6'], ['audi-30-tdi-v6-225', '3.0 TDI V6'], ['vw-20-tdi-cr-150', '2.0 TDI CR']] as const) {
  test(`${name}: laden, starten, Screenshot`, async ({ page }) => {
    test.setTimeout(90000);
    const problems = collectConsole(page);
    await page.goto('/');
    await boot(page);
    await page.click('.nav-item[data-screen=garage]');
    await Promise.all([page.waitForEvent('load'), page.click(`.g-card[data-slot="${slot}"] button:has-text("Laden")`)]);
    await boot(page);
    await expect(page.locator('.topbar, header').first()).toContainText(name);
    await page.click('.key-btn');
    await page.click('.start-btn');
    await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
    await page.waitForTimeout(2000);
    await page.click('.ds-icon[title="Einklappen / ausklappen"]');
    await page.screenshot({ path: `${SHOTS}/10-${slot}.png` });
    expect(problems).toEqual([]);
  });
}
