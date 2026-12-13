// node scripts/shot-engine.cjs <outdir>  – close-up renders of the 3D engine
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2] || '/tmp/eng';
  require('fs').mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: Number(process.env.DSF || 1) });
  const logs = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver|GPU stall|ReadPixels/.test(m.text())) logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto('http://localhost:4173/');
  await page.waitForTimeout(1500);
  if (process.env.CLEAN) await page.addStyleTag({ content: '.dyno-left,.dyno-hint{display:none!important}' });
  const views = {
    a_exhaust: [[0.75, 0.45, 0.95], [-0.05, 0.1, 0]],
    b_intake: [[0.55, 0.5, -0.95], [-0.05, 0.1, 0]],
    c_front: [[1.05, 0.35, 0.25], [0, 0.1, 0]],
    d_top: [[0.35, 1.1, 0.45], [-0.05, 0.1, 0]],
    e_turbo: [[0.25, 0.25, 0.65], [0, 0.12, 0.22]],
  };
  for (const [name, [p, t]] of Object.entries(views)) {
    await page.evaluate(([p, t]) => window.__engineLab.camera(p, t), [p, t]);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${name}.png` });
  }
  console.log(logs.join('\n') || 'no console errors');
  await browser.close();
})();
