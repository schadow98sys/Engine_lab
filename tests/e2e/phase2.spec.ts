import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const IGNORED = [/GL Driver Message/, /GPU stall due to ReadPixels/];
function collectConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !IGNORED.some((r) => r.test(m.text()))) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

const SHOTS = 'screenshots/phase2';
const snap = (page: Page) => page.evaluate(() => (window as any).__engineLab.snapshot());

async function runAt2000Wot(page: Page): Promise<void> {
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await page.waitForTimeout(1500);
  await page.click('.ctrl .seg button:has-text("Hold")');
  await page.click('.quick button:has-text("WOT")');
  await page.waitForTimeout(5000);
}

test('tune: Tabelle editieren wirkt sofort, Serie bleibt, Map-Wechsel, Export/Import', async ({ page }) => {
  const problems = collectConsole(page);
  await page.goto('/');
  await page.waitForTimeout(800);
  await runAt2000Wot(page);
  const before = await snap(page);
  expect(before.torqueNm).toBeGreaterThan(220);

  await page.click('.nav-item[data-screen="tune"]');
  await expect(page.locator('.screen.tune')).toBeVisible();
  // 14 × 9 driver demand cells, all readable numbers
  await expect(page.locator('.g-cells .cell')).toHaveCount(14 * 9);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/01-tune-grid.png` });

  // cell size is finger-friendly
  const cell = await page.locator('.g-cells .cell').first().boundingBox();
  expect(cell!.width).toBeGreaterThanOrEqual(34);
  expect(cell!.height).toBeGreaterThanOrEqual(22);

  // torque limiter: select whole table via the x axis labels (additive), then +5 steps
  await page.click('.t-item:has-text("Drehmomentbegrenzer")');
  await expect(page.locator('.g-cells .cell')).toHaveCount(14);
  await page.click('.t-head .pill-btn:has-text("+Auswahl")');
  for (const label of ['1.75k', '1.9k', '2.25k', '2.5k']) await page.click(`.g-xaxis span:text-is("${label}")`);
  await page.click('.t-head .pill-btn:has-text("+Auswahl")');
  await expect(page.locator('.g-cells .cell.sel')).toHaveCount(4);
  await page.click('.tb:has-text("%")');
  for (const k of ['1', '5']) await page.click(`.kp-key:text-is("${k}")`);
  await page.click('.kp-key:has-text("OK")');
  await expect(page.locator('.map-chip')).toContainText('Stage 1');
  await page.waitForTimeout(4000);
  const tuned = await snap(page);
  expect(tuned.torqueNm).toBeGreaterThan(before.torqueNm * 1.08);
  await page.screenshot({ path: `${SHOTS}/02-tune-1d-edited.png` });

  // undo → back to series values, redo → tuned again
  await page.click('.tb[title="Rückgängig"]');
  await page.waitForTimeout(3000);
  expect((await snap(page)).torqueNm).toBeLessThan(before.torqueNm * 1.04);
  await page.click('.tb[title="Wiederholen"]');

  // export the tuned map
  await page.click('.map-chip');
  const dl = page.waitForEvent('download');
  await page.click('.mm-pop button:has-text("Export JSON")');
  const file = await (await dl).path();
  const json = JSON.parse(readFileSync(file!, 'utf8'));
  expect(json.format).toBe('engine-lab-map');
  expect(json.name).toBe('Stage 1');

  // switch back to Serie: torque returns to stock
  await page.click('.mm-item:has-text("Serie")');
  await page.waitForTimeout(3500);
  expect((await snap(page)).torqueNm).toBeLessThan(before.torqueNm * 1.04);

  // import the exported file as a new map → active and tuned again
  const chooser = page.waitForEvent('filechooser');
  await page.click('.mm-pop button:has-text("Import JSON")');
  await (await chooser).setFiles(file!);
  await expect(page.locator('.mm-msg')).toContainText('importiert');
  await expect(page.locator('.map-chip')).toContainText('Stage 1 (2)');
  await page.screenshot({ path: `${SHOTS}/03-map-menu.png` });
  await page.click('.map-chip');
  await page.waitForTimeout(3500);
  expect((await snap(page)).torqueNm).toBeGreaterThan(before.torqueNm * 1.08);

  // 3D view
  await page.click('.t-item:has-text("Spritzbeginn")');
  await page.click('.t-seg button:has-text("3D")');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${SHOTS}/04-tune-3d.png` });
  expect(problems).toEqual([]);
});

test('tune: Quick tune Spritzbeginn misst im Hold und schreibt die Zelle', async ({ page }) => {
  test.setTimeout(60000);
  const problems = collectConsole(page);
  await page.goto('/');
  await page.waitForTimeout(800);
  await runAt2000Wot(page);
  await page.click('.nav-item[data-screen="tune"]');
  await page.click('.t-item:has-text("Spritzbeginn")');
  await page.click('.tb:has-text("Quick tune")');
  await page.waitForTimeout(1500);
  expect((await snap(page)).qtProgress).toBeGreaterThan(0);
  await page.screenshot({ path: `${SHOTS}/05-quick-tune-running.png` });
  await expect(page.locator('.screen.tune .t-toast')).toContainText(/Spritzbeginn|Zelle/, { timeout: 15000 });
  await page.waitForTimeout(10000);
  expect((await snap(page)).qtProgress).toBe(-1);
  await expect(page.locator('.g-cells .cell.sel')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('tune: Fix from pull nach einem Dyno-Pull mit zu viel Menge', async ({ page }) => {
  test.setTimeout(90000);
  const problems = collectConsole(page);
  await page.goto('/');
  await page.waitForTimeout(800);
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  // way too much fuel on the torque limiter → smoke + hot
  await page.click('.nav-item[data-screen="tune"]');
  await page.click('.t-item:has-text("Drehmomentbegrenzer")');
  await page.click('.g-xaxis span:text-is("600")');
  await page.click('.t-head .pill-btn:has-text("+Auswahl")');
  for (const label of ['800', '1k', '1.25k', '1.5k', '1.75k', '1.9k', '2.25k', '2.5k', '3k', '3.5k', '4k', '4.5k', '5k']) await page.click(`.g-xaxis span:text-is("${label}")`);
  await page.click('.t-head .pill-btn:has-text("+Auswahl")');
  await page.click('.tb:has-text("=")');
  await page.click('.kp-key:text-is("C")');
  for (const k of ['6', '5']) await page.click(`.kp-key:text-is("${k}")`);
  await page.click('.kp-key:has-text("OK")');
  await page.click('.ctrl .seg button:has-text("Pull")');
  await expect(page.locator('.tb:has-text("Fix from pull")')).toBeEnabled({ timeout: 40000 });
  await page.screenshot({ path: `${SHOTS}/06-after-pull.png` });
  await page.click('.tb:has-text("Fix from pull")');
  await expect(page.locator('.t-preview')).toBeVisible();
  expect(await page.locator('.g-cells .cell.changed').count()).toBeGreaterThan(3);
  await page.screenshot({ path: `${SHOTS}/07-fix-from-pull-preview.png` });
  await page.click('.t-preview button:has-text("Übernehmen")');
  await expect(page.locator('.t-preview')).toBeHidden();
  expect(problems).toEqual([]);
});
