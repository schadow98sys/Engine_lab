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

const SHOTS = 'screenshots/phase4b';
const snap = (page: Page) => page.evaluate(() => (window as any).__engineLab.snapshot());

async function boot(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).__engineLab);
  await page.waitForTimeout(800);
}

async function load(page: Page, slot: string, name: string): Promise<void> {
  await page.click('.nav-item[data-screen=garage]');
  await Promise.all([page.waitForEvent('load'), page.click(`.g-card[data-slot="${slot}"] button:has-text("Laden")`)]);
  await boot(page);
  await expect(page.locator('.topbar, header').first()).toContainText(name);
}

async function start(page: Page): Promise<void> {
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
}

test('Benziner: 1.8 T laden, Leerlauf mit Unterdruck, Ladedruck, Schubumluft, Tune/Logs/Settings', async ({ page }) => {
  test.setTimeout(240000);
  const problems = collectConsole(page);
  await page.goto('/');
  await boot(page);
  await page.click('.nav-item[data-screen=garage]');
  await expect(page.locator('.g-card')).toHaveCount(10);
  await expect(page.locator('.g-card[data-slot="vw-18t-20v-180"]')).toContainText('Saugrohr');
  await expect(page.locator('.g-card[data-slot="vw-20-tfsi-200"]')).toContainText('Direkteinspritzung');
  await page.screenshot({ path: `${SHOTS}/01-garage.png` });

  await load(page, 'vw-18t-20v-180', '1.8 T 20V');
  // petrol lights, no glow plug light
  await expect(page.locator('.lights')).toContainText('KNOCK');
  await expect(page.locator('.lights')).not.toContainText('GLOW');
  await start(page);
  await page.waitForTimeout(4000);
  const idle = await snap(page);
  expect(idle.rpm).toBeGreaterThan(720);
  expect(idle.rpm).toBeLessThan(900);
  expect(idle.mapBarAbs).toBeLessThan(0.45);
  expect(idle.lambda).toBeGreaterThan(0.95);
  expect(idle.lambda).toBeLessThan(1.05);
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');
  await page.screenshot({ path: `${SHOTS}/02-18t-leerlauf.png` });

  // full load in Hold: boost builds, knock control quiet on ROZ 98
  await page.click('.ctrl .seg button:has-text("Hold")');
  await page.click('.quick button:has-text("WOT")');
  await page.waitForTimeout(6000);
  const wot = await snap(page);
  expect(wot.chargeBarAbs).toBeGreaterThan(1.4);
  expect(wot.torqueNm).toBeGreaterThan(200);
  expect(wot.lambda).toBeLessThan(0.95);
  await page.screenshot({ path: `${SHOTS}/03-18t-volllast.png` });
  // lift off: the diverter valve opens
  await page.click('.quick button:has-text("0")');
  await page.waitForTimeout(150);
  const lift = await snap(page);
  expect(lift.bovOpen).toBeGreaterThan(0.3);

  // tune: spark table with knock + boost tiles
  await page.click('.nav-item[data-screen="tune"]');
  await page.click('.t-item:has-text("Zündung")');
  await expect(page.locator('.g-cells .cell')).toHaveCount(14 * 11);
  await expect(page.locator('.tile .label:text-is("KNOCK")')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/04-tune-zuendung.png` });
  await page.click('.t-item:has-text("Wastegate")');
  await page.screenshot({ path: `${SHOTS}/05-tune-wastegate.png` });

  // logs: petrol channels
  const ids: string[] = await page.evaluate(() => (window as any).__engineLab.logChannels());
  expect(ids).toContain('knockRetard');
  expect(ids).not.toContain('smoke');
  await page.click('.nav-item[data-screen="logs"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}/06-logs.png` });

  // settings: octane
  await page.click('.nav-item[data-screen="settings"]');
  await page.click('button:text-is("ROZ 91")');
  await page.waitForTimeout(300);
  expect((await snap(page)).ron).toBe(91);
  await page.locator('[data-section="testcell"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/07-settings-roz.png` });
  await page.click('button:text-is("ROZ 98")');
  expect(problems).toEqual([]);
});

test('Benziner: 2.0 TFSI Pull bis zum Begrenzer, Dyno-Sheet', async ({ page }) => {
  test.setTimeout(240000);
  const problems = collectConsole(page);
  await page.goto('/');
  await boot(page);
  await load(page, 'vw-20-tfsi-200', '2.0 TFSI');
  await start(page);
  await page.waitForTimeout(2500);
  await page.click('.ctrl .seg button:has-text("Pull")');
  await expect(page.locator('.ds-chip')).toHaveCount(1, { timeout: 90000 });
  await page.waitForTimeout(1500);
  const s = await snap(page);
  expect(s.injPressureBar).toBeGreaterThan(20);
  await page.screenshot({ path: `${SHOTS}/08-tfsi-pull.png` });
  await page.click('.pill-btn:has-text("X-ray")');
  await page.waitForTimeout(600);
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');
  await page.screenshot({ path: `${SHOTS}/09-tfsi-xray.png` });
  expect(problems).toEqual([]);
});
