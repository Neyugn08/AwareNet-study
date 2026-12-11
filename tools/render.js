// Render quiz item sources (quiz/src/*.html) to PNG (quiz/img/*.png).
// Usage: node tools/render.js [id ...]   (no ids = all items)
// Playwright is borrowed from the AwareNet repo's collector (no install here); override with PLAYWRIGHT_PATH.
const path = require('path');
const fs = require('fs');
const pwPath = process.env.PLAYWRIGHT_PATH || path.join(__dirname, '../../AwareNet/training/collector/node_modules/playwright');
const { chromium } = require(pwPath);

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'quiz/src');
const outDir = path.join(root, 'quiz/img');

(async () => {
  const want = process.argv.slice(2);
  const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.html'))
    .filter((f) => !want.length || want.includes(f.replace(/\.html$/, '')));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1.5 });
  for (const f of files) {
    await page.goto('file://' + path.join(srcDir, f), { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    const out = path.join(outDir, f.replace(/\.html$/, '.png'));
    await page.locator('body').screenshot({ path: out });
    console.log('rendered', path.relative(root, out));
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
