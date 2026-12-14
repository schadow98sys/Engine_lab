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

const SHOTS = 'screenshots/builder';
const snap = (page: Page) => page.evaluate(() => (window as any).__engineLab.snapshot());

async function boot(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).__engineLab);
  await page.waitForTimeout(800);
}

async function step(page: Page, id: string): Promise<void> {
  await page.click(`.b-step[data-step=${id}]`);
  await page.waitForTimeout(150);
}

/** Bauen-Schritt: Prüflauf starten, auf das Ergebnis warten, als neuen Slot speichern, laden */
async function buildSaveLoad(page: Page, name: string): Promise<void> {
  await step(page, 'build');
  const nameIn = page.locator('.b-body .b-text').first();
  await nameIn.fill(name);
  await nameIn.press('Enter');
  await page.click('.b-actions button:has-text("Prüflauf")');
  await expect(page.locator('.b-prog')).toBeVisible();
  await expect(page.locator('.b-result')).toBeVisible({ timeout: 90_000 });
  await page.click('button:has-text("Als neuen Slot speichern")');
  await expect(page.locator('.b-note.ok')).toContainText('steht in der Garage');
  await Promise.all([page.waitForEvent('load'), page.click('button:has-text("Jetzt laden")')]);
  await boot(page);
  await expect(page.locator('.topbar, header').first()).toContainText(name);
}

async function startAndPull(page: Page, idle: [number, number]): Promise<void> {
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await page.waitForTimeout(3500);
  const rpm = (await snap(page)).rpm;
  expect(rpm).toBeGreaterThan(idle[0]);
  expect(rpm).toBeLessThan(idle[1]);
  await page.click('.seg button:has-text("Hold")');
  await page.click('.quick button:has-text("WOT")');
  await page.waitForTimeout(4000);
}

test('Builder: alle Schritte, rote Punkte blockieren das Bauen', async ({ page }) => {
  const problems = collectConsole(page);
  await page.goto('/');
  await boot(page);
  await page.click('.nav-item[data-screen=builder]');
  await page.selectOption('.b-top select', 'vw-20-tfsi-200');
  await expect(page.locator('.b-edit')).toContainText('2.0 TFSI');
  const ids = ['base', 'head', 'fuel', 'charge', 'flow', 'internals', 'gearbox', 'build'];
  for (const [i, id] of ids.entries()) {
    await step(page, id);
    await expect(page.locator(`.b-step[data-step=${id}]`)).toHaveClass(/on/);
    await page.screenshot({ path: `${SHOTS}/0${i + 1}-${id}.png` });
  }
  // Vorlage ohne rote/gelbe Punkte
  await expect(page.locator('.b-issue.red')).toHaveCount(0);
  await expect(page.locator('.b-actions button:has-text("Prüflauf")')).toBeEnabled();
  // Diesel mit Benzin-Verdichtung: rot → Bauen gesperrt
  await step(page, 'base');
  await page.click('.b-seg button:has-text("Diesel")');
  const cr = page.locator('.b-row:has(.b-lab:text-is("Verdichtung")) input[type=range]');
  await cr.fill('13');
  await expect(page.locator('.b-issue.red').first()).toBeVisible();
  await expect(page.locator('.b-step[data-step=base]')).toHaveClass(/red/);
  await page.screenshot({ path: `${SHOTS}/09-rot.png` });
  await step(page, 'build');
  await expect(page.locator('.b-actions button:has-text("Prüflauf")')).toBeDisabled();
  expect(problems).toEqual([]);
});

test('Builder: 2.0 Sauger aus der TFSI-Vorlage bauen, laden, fahren, in der Garage umbauen', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = collectConsole(page);
  await page.goto('/');
  await boot(page);
  await page.click('.nav-item[data-screen=builder]');
  await page.selectOption('.b-top select', 'vw-20-tfsi-200');
  await step(page, 'charge');
  await page.click('.b-seg button:has-text("Sauger")');
  await step(page, 'build');
  await page.screenshot({ path: `${SHOTS}/10-sauger-vor-pruflauf.png` });
  await buildSaveLoad(page, 'Sauger 2.0');
  await startAndPull(page, [700, 1000]);
  const s = await snap(page);
  expect(s.torqueNm).toBeGreaterThan(150);
  expect(s.mapBarAbs).toBeLessThan(1.05);
  await expect(page.locator('.ds-tabs button:has-text("Boost")')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/11-sauger-vollgas.png` });
  await page.click('.ds-icon[title^="Einklappen"]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/11b-sauger-motor.png` });
  await page.click('.ds-icon[title^="Einklappen"]');
  await page.click('.pill-btn:has-text("X-ray")');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/12-sauger-xray.png` });
  await page.click('.pill-btn:has-text("X-ray")');
  await page.click('.quick button:has-text("0")');
  // Garage: Eigenbau-Karte mit Prüflauf-Werten, "Im Builder" öffnet den Umbau
  await page.click('.nav-item[data-screen=garage]');
  const card = page.locator('.g-card', { hasText: 'Sauger 2.0' });
  await expect(card).toContainText('Eigenbau');
  await expect(card).toContainText('Prüflauf');
  await expect(card).toContainText('Sauger');
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/13-garage.png` });
  await card.locator('button:has-text("Im Builder")').click();
  await expect(page.locator('.b-edit')).toContainText('Umbau von „Sauger 2.0“');
  await page.screenshot({ path: `${SHOTS}/14-umbau.png` });
  expect(problems).toEqual([]);
});

test('Builder: V8 Crossplane Sauger aus dem Nichts', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = collectConsole(page);
  await page.goto('/');
  await boot(page);
  await page.click('.nav-item[data-screen=builder]');
  await page.selectOption('.b-top select', 'blank-petrol');
  await page.click('.b-seg button:text-is("V")');
  await page.click('.b-seg button:text-is("8")');
  await expect(page.locator('.b-figs')).toContainText('90° gleich'); // crossplane: even overall, uneven per bank
  await page.screenshot({ path: `${SHOTS}/20-v8-grundmotor.png` });
  await step(page, 'charge');
  await page.click('.b-seg button:has-text("Sauger")');
  await buildSaveLoad(page, 'V8 Sauger');
  await startAndPull(page, [600, 1100]);
  expect((await snap(page)).torqueNm).toBeGreaterThan(200);
  await page.click('.ds-icon[title^="Einklappen"]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/20b-v8-motor.png` });
  await page.click('.ds-icon[title^="Einklappen"]');
  await page.click('.pill-btn:has-text("X-ray")');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/21-v8-xray.png` });
  await page.click('.pill-btn:has-text("X-ray")');
  await page.click('.quick button:has-text("0")');
  expect(problems).toEqual([]);
});
