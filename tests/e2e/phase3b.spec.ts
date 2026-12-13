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

const SHOTS = 'screenshots/phase3b';
const snap = (page: Page) => page.evaluate(() => (window as any).__engineLab.snapshot());

async function startOnRoller(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForTimeout(800);
  await page.click('.key-btn');
  await page.click('.stand-seg button:has-text("Rolle")');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await page.waitForTimeout(1200);
}

test('rolle: anfahren, schalten, Hold, Pull im 4. Gang → Rad + Motor im Dyno-Sheet', async ({ page }) => {
  test.setTimeout(150000);
  const problems = collectConsole(page);
  await startOnRoller(page);
  await expect(page.locator('.drive-col')).toBeVisible();
  await expect(page.locator('.dyno-col')).toBeHidden();
  await expect(page.locator('.clutch-col')).toBeHidden();
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');
  await page.screenshot({ path: `${SHOTS}/01-rolle-stand.png` });

  // launch in 1st with the automatic clutch, shift up to 3rd
  await page.click('.gear-btn[title^="Hochschalten"]');
  await page.click('.quick button:has-text("50")');
  await page.waitForTimeout(2500);
  let s = await snap(page);
  expect(s.gear).toBe(1);
  expect(s.speedKmh).toBeGreaterThan(15);
  expect(s.stallCount).toBe(0);
  for (const g of [2, 3]) {
    await page.click('.gear-btn[title^="Hochschalten"]');
    await page.waitForTimeout(1800);
    expect((await snap(page)).gear).toBe(g);
  }
  s = await snap(page);
  expect(s.clutchLocked).toBe(true);
  expect(s.wheelPs).toBeGreaterThan(1);
  await expect(page.locator('.gear-val')).toHaveText('3');
  await page.screenshot({ path: `${SHOTS}/02-rolle-fahrt-3-gang.png` });

  // hold: roller keeps the speed, target steps in 5 km/h
  await page.click('.drive-col .seg button:has-text("Hold")');
  await page.click('.kmh-row .mini-btn:has-text("+")');
  await page.waitForTimeout(3000);
  s = await snap(page);
  expect(s.rollerMode).toBe('hold');
  expect(Math.abs(s.speedKmh - s.targetKmh)).toBeLessThan(4);
  await page.screenshot({ path: `${SHOTS}/03-rolle-hold.png` });

  // pull in the engaged gear (4th) → coast-down → run saved
  await page.click('.gear-btn[title^="Hochschalten"]');
  await page.waitForTimeout(1500);
  expect((await snap(page)).gear).toBe(4);
  await page.click('.quick button:has-text("0")');
  await page.click('.drive-col .seg button:has-text("Pull")');
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `${SHOTS}/04-rolle-pull-live.png` });
  await expect(page.locator('.ds-chip')).toHaveCount(1, { timeout: 60000 });
  await expect(page.locator('.ds-chip')).toContainText('Rolle, 4. Gang');
  await page.waitForTimeout(800);
  const peak = await page.locator('.ds-peak').textContent();
  const ps = Number(/([\d.,]+)\s*PS/.exec(peak ?? '')?.[1].replace(',', '.'));
  expect(ps).toBeGreaterThan(92);
  expect(ps).toBeLessThan(110);
  const wheel = Number(/Rad ([\d.,]+) PS/.exec((await page.locator('.ds-chip').textContent()) ?? '')?.[1]);
  expect(wheel).toBeLessThan(ps);
  expect(wheel).toBeGreaterThan(ps * 0.8);
  await page.screenshot({ path: `${SHOTS}/05-rolle-dyno-sheet.png` });
  await page.click('.ds-x');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/06-rolle-dyno-sheet-kmh.png` });
  await page.click('.ds-recbtn');
  await expect(page.locator('.ds-rec-row')).toContainText('Rolle, 4. Gang');
  await page.click('.ds-rec .pill-btn:has-text("Schließen")');

  // logs have the drivetrain channels
  await page.click('.nav-item[data-screen="logs"]');
  await page.waitForTimeout(600);
  const ids = await page.evaluate(() => (window as any).__engineLab.logChannels());
  expect(ids).toEqual(expect.arrayContaining(['gear', 'kmh', 'clutch', 'slip', 'clutchT', 'wheelNm', 'wheelPs']));
  expect(problems, problems.join('\n')).toEqual([]);
});

test('manuell mit Kupplung: Krachen ohne Kupplung, Tasten, Getriebe im Zustand', async ({ page }) => {
  test.setTimeout(90000);
  const problems = collectConsole(page);
  await page.goto('/');
  await page.waitForTimeout(800);
  await page.click('.nav-item[data-screen="settings"]');
  await page.click('[data-section="testcell"] button:has-text("mit Kupplung")');
  await page.locator('[data-section="testcell"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/07-settings-schaltmodus.png` });
  await page.click('.nav-item[data-screen="dyno"]');
  await page.click('.key-btn');
  await page.click('.stand-seg button:has-text("Rolle")');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await expect(page.locator('.clutch-col')).toBeVisible();
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');

  // gear without clutch → refused, crunch hint, gearbox load
  await page.click('.gear-btn[title^="Hochschalten"]');
  await expect(page.locator('.shift-toast')).toContainText('Kupplung');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/08-manuell-krachen.png` });
  let s = await snap(page);
  expect(s.gear).toBe(0);
  expect(s.grindCount).toBe(1);

  // keyboard: hold c, e = 1st gear, then release the clutch slowly via the slider
  await page.keyboard.down('c');
  await page.waitForTimeout(150);
  await page.keyboard.press('e');
  await page.waitForTimeout(200);
  await page.keyboard.up('c');
  s = await snap(page);
  expect(s.gear).toBe(1);
  // clutch was released at once without throttle → stalls
  await page.waitForTimeout(1500);
  s = await snap(page);
  expect(s.stallCount).toBe(1);
  await expect(page.locator('.shift-toast')).toContainText('Abgewürgt');
  await page.screenshot({ path: `${SHOTS}/09-manuell-abgewuergt.png` });

  // condition panel lists gearbox + clutch
  await page.click('.tile.tap');
  await expect(page.locator('.dmg-parts')).toContainText('Getriebe');
  await expect(page.locator('.dmg-parts')).toContainText('Kupplung');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/10-zustand-getriebe.png` });
  expect(problems, problems.join('\n')).toEqual([]);
});
