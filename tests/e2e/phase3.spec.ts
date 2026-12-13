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

const SHOTS = 'screenshots/phase3';
const snap = (page: Page) => page.evaluate(() => (window as any).__engineLab.snapshot());

async function startEngine(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForTimeout(800);
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await page.waitForTimeout(1200);
}

async function pull(page: Page): Promise<void> {
  const before = await page.locator('.ds-chip').count();
  await page.click('.ctrl .seg button:has-text("Pull")');
  await expect(page.locator('.ds-chip')).toHaveCount(before + 1, { timeout: 40000 });
  await page.waitForTimeout(1500);
}

/** the same tune as the unit test: rods bend within seconds */
async function extremeTune(page: Page): Promise<void> {
  await page.evaluate(() => (window as any).__engineLab.tune([
    { id: 'fuel.torque', set: 75 }, { id: 'fuel.smoke', set: 75 }, { id: 'fuel.duration', mul: 1.6 },
    { id: 'boost.target', set: 3.2 }, { id: 'boost.limit', set: 3.4 }, { id: 'timing.soi', add: 10 },
  ]));
}

test('dyno sheet: Pull wird gespeichert, Kurven, Tabs, Vergleich, Records, Normen', async ({ page }) => {
  test.setTimeout(150000);
  const problems = collectConsole(page);
  await startEngine(page);
  await pull(page);
  await expect(page.locator('.ds-peak')).toContainText(/PS/);
  const peak = await page.locator('.ds-peak').textContent();
  const ps = Number(/([\d.,]+)\s*PS/.exec(peak ?? '')?.[1].replace(',', '.'));
  expect(ps).toBeGreaterThan(95);
  expect(ps).toBeLessThan(118);
  await page.screenshot({ path: `${SHOTS}/01-dyno-sheet.png` });

  // second run with more fuel → comparison of two curves
  await page.click('.ctrl .seg button:has-text("Free")');
  await page.evaluate(() => (window as any).__engineLab.tune([{ id: 'fuel.torque', mul: 1.12 }, { id: 'fuel.smoke', mul: 1.12 }]));
  await page.waitForTimeout(500);
  await pull(page);
  await expect(page.locator('.ds-chip')).toHaveCount(2);
  await page.click('.ds-icon[title="Groß / klein"]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/02-sheet-compare-expanded.png` });
  for (const tab of ['Mixture', 'Boost', 'Timing']) {
    await page.click(`.ds-tabs button:has-text("${tab}")`);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/03-sheet-${tab.toLowerCase()}.png` });
  }
  await page.click('.ds-tabs button:has-text("Power")');
  // norm button cycles: the peak value changes with the correction factor
  const n0 = await page.locator('.ds-norm').textContent();
  await page.click('.ds-norm');
  await expect(page.locator('.ds-norm')).not.toHaveText(n0 ?? '');
  await page.click('.ds-recbtn');
  await expect(page.locator('.ds-rec-row')).toHaveCount(2);
  await page.screenshot({ path: `${SHOTS}/04-records.png` });
  expect(problems, problems.join('\n')).toEqual([]);
});

test('logs: Live/Pause, Cursor, → Tune, CSV', async ({ page }) => {
  test.setTimeout(90000);
  const problems = collectConsole(page);
  await startEngine(page);
  await page.click('.ctrl .seg button:has-text("Hold")');
  await page.click('.quick button:has-text("WOT")');
  await page.waitForTimeout(4000);
  await page.click('.quick button:has-text("0")');
  await page.waitForTimeout(1500);
  await page.click('.nav-item[data-screen="logs"]');
  await expect(page.locator('.screen.logs')).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/05-logs-live.png` });
  await page.click('.live-btn');
  // tap in the plot → cursor with all values
  const box = (await page.locator('.lg-wrap canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.5);
  await expect(page.locator('.lg-cursor')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/06-logs-cursor.png` });
  // CSV download: German Excel format
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.lg-head .pill-btn:has-text("CSV")')]);
  const csv = readFileSync((await dl.path())!, 'utf8');
  expect(csv.split('\r\n')[0]).toContain(';');
  expect(csv.split('\r\n')[1]).toMatch(/^\d+,\d\d;/);
  // channel sheet
  await page.click('.lg-head .pill-btn:has-text("Kanäle")');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${SHOTS}/07-logs-channels.png` });
  await page.click('.lg-sheet .pill-btn:has-text("Fertig")');
  // jump to the tune table at the cursor
  await page.click('.lg-cursor .tb.accent');
  await page.click('.lg-menu button >> nth=0');
  await expect(page.locator('.screen.tune')).toBeVisible();
  await expect(page.locator('.g-cells .cell.sel')).toHaveCount(1);
  expect(problems, problems.join('\n')).toEqual([]);
});

test('schaden: Extrem-Tune → Leuchten → Bericht → X-ray → bleibt nach Reload → Reparieren', async ({ page }) => {
  test.setTimeout(120000);
  const problems = collectConsole(page);
  await startEngine(page);
  await extremeTune(page);
  await page.click('.ctrl .seg button:has-text("Hold")');
  await page.click('.quick button:has-text("WOT")');
  await expect(page.locator('.light.red').first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.dmg-overlay')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.dmg-title').first()).toHaveText('Motorschaden', { timeout: 15000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/08-damage-report.png` });
  await page.click('.dmg-head .pill-btn:has-text("Zustand")');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/09-damage-status.png` });
  await page.click('.dmg-view:not(.hidden) .pill-btn:has-text("Schließen")');
  await page.click('.quick button:has-text("0")');
  // X-ray marks the broken parts
  await page.click('.pill-btn:has-text("X-ray")');
  await page.evaluate(() => (window as any).__engineLab.camera([0.55, 0.45, 0.75], [0, 0.1, 0]));
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/10-xray-damage.png` });
  const s = await snap(page);
  expect(s.seized).toBe(true);
  // start is blocked
  await page.click('.start-btn');
  await page.waitForTimeout(1500);
  expect((await snap(page)).rpm).toBeLessThan(50);

  // persists after reload
  await page.reload();
  await page.waitForTimeout(2500);
  expect((await snap(page)).seized).toBe(true);
  await expect(page.locator('.dyno-hint.seized')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/11-seized-after-reload.png` });
  // the map is still the extreme one: switch back to Serie, then repair
  await page.click('.map-chip');
  await page.click('.mm-item:has-text("Serie")');
  await page.click('.map-chip');
  await page.click('.dyno-hint .dmg-repair');
  await page.waitForTimeout(500);
  const r = await snap(page);
  expect(r.seized).toBe(false);
  expect(r.damageMaxPct).toBe(0);
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  expect(problems, problems.join('\n')).toEqual([]);
});

test('sandbox: Schäden aus → Belastung zählt, nichts geht kaputt', async ({ page }) => {
  test.setTimeout(90000);
  const problems = collectConsole(page);
  await page.goto('/');
  await page.click('.nav-item[data-screen="settings"]');
  await expect(page.locator('.dmg-switch')).toHaveText('an');
  await page.click('.dmg-switch');
  await expect(page.locator('.dmg-switch')).toHaveText(/Sandbox/);
  await page.screenshot({ path: `${SHOTS}/12-settings-testcell.png` });
  await page.click('.nav-item[data-screen="dyno"]');
  await page.click('.key-btn');
  await page.click('.start-btn');
  await expect(page.locator('.run')).toHaveText('RUN', { timeout: 8000 });
  await extremeTune(page);
  await page.click('.ctrl .seg button:has-text("Hold")');
  await page.click('.quick button:has-text("WOT")');
  await page.waitForTimeout(8000);
  const s = await snap(page);
  expect(s.damageMaxPct).toBeGreaterThan(50);
  expect(s.damageMaxPct).toBeLessThan(100);
  expect(s.seized).toBe(false);
  await expect(page.locator('.dmg-overlay')).toBeHidden();
  // smoke: same fuel with little boost → rich → black exhaust particles
  await page.evaluate(() => (window as any).__engineLab.tune([{ id: 'boost.target', set: 1.4 }]));
  await page.waitForTimeout(3000);
  expect((await snap(page)).smokeK).toBeGreaterThan(1.5);
  expect(await page.evaluate(() => (window as any).__engineLab.smokeParticles())).toBeGreaterThan(10);
  await page.click('.ds-icon[title="Einklappen / ausklappen"]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/13-smoke-sandbox.png` });
  // warning light popover with the current reason
  await page.click('.light.red >> nth=0');
  await expect(page.locator('.light-pop')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/14-light-popover.png` });
  expect(problems, problems.join('\n')).toEqual([]);
});
