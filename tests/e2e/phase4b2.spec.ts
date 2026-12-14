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

const SHOTS = 'screenshots/phase4b2';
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

const CASES = [
  { slot: 'audi-25-tfsi-r5-340', name: '2.5 TFSI R5', tag: 'r5', idle: [800, 1000] },
  { slot: 'bmw-30-n55-r6-306', name: '3.0 R6 N55', tag: 'r6', idle: [620, 800] },
  { slot: 'vw-10-tsi-r3-115', name: '1.0 TSI R3', tag: 'r3', idle: [700, 900] },
];

test('garage zeigt alle zehn Motoren', async ({ page }) => {
  const problems = collectConsole(page);
  await page.goto('/');
  await boot(page);
  await page.click('.nav-item[data-screen=garage]');
  await expect(page.locator('.g-card')).toHaveCount(10);
  for (const c of CASES) await expect(page.locator(`.g-card[data-slot="${c.slot}"]`)).toContainText(c.tag === 'r5' ? 'R5' : c.tag === 'r6' ? 'R6' : 'R3');
  await page.screenshot({ path: `${SHOTS}/01-garage.png` });
  expect(problems).toEqual([]);
});

for (const [i, c] of CASES.entries()) {
  test(`${c.name}: laden, Leerlauf, Vollgas, X-ray, Rolle fahren`, async ({ page }) => {
    test.setTimeout(120_000);
    const problems = collectConsole(page);
    await page.goto('/');
    await boot(page);
    await load(page, c.slot, c.name);
    await start(page);
    await page.waitForTimeout(3500);
    const idle = (await snap(page)).rpm;
    expect(idle).toBeGreaterThan(c.idle[0]);
    expect(idle).toBeLessThan(c.idle[1]);
    await page.screenshot({ path: `${SHOTS}/${i + 2}a-${c.tag}-leerlauf.png` });
    await page.click('.seg button:has-text("Hold")');
    await page.click('.quick button:has-text("WOT")');
    await page.waitForTimeout(4000);
    const s = await snap(page);
    expect(s.torqueNm).toBeGreaterThan(c.tag === 'r3' ? 120 : 300);
    expect(s.mapBarAbs).toBeGreaterThan(1.3);
    await page.click('.pill-btn:has-text("X-ray")');
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/${i + 2}b-${c.tag}-xray.png` });
    await page.click('.pill-btn:has-text("X-ray")');
    await page.click('.quick button:has-text("0")');
    await page.click('.seg button:has-text("Free")');
    await page.waitForTimeout(2500);

    await page.click('.stand-seg button:has-text("Rolle")');
    await page.waitForTimeout(1500);
    // dyno sheet folded away so the drivetrain is visible
    if (!(await page.locator('.dyno-sheet.collapsed, .ds.collapsed').count())) await page.click('.ds-icon[title^="Einklappen"]');
    await page.click('.gear-btn[title^="Hochschalten"]');
    await page.click('.quick button:has-text("50")');
    await page.waitForTimeout(3500);
    const r = await snap(page);
    expect(r.gear).toBeGreaterThanOrEqual(1);
    expect(r.speedKmh).toBeGreaterThan(10);
    await page.screenshot({ path: `${SHOTS}/${i + 2}c-${c.tag}-rolle.png` });
    for (const v of ['seite', 'oben']) {
      await page.click('.pill-btn:has-text("View")');
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `${SHOTS}/${i + 2}d-${c.tag}-rolle-${v}.png` });
    }
    await page.click('.pill-btn:has-text("View")');
    await page.click('.quick button:has-text("0")');
    expect(problems).toEqual([]);
  });
}
