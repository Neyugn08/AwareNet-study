// End-to-end check of the study site: serves the repo, clicks through a whole session in dev mode
// (nothing is sent), and checks the session JSON. Screenshots go to OUT_DIR (default ./e2e-out).
// Usage: node tools/e2e.js [arm=C] [order=XY] [width=1280] [pilot=0]
//   e.g. node tools/e2e.js C XY 390     (phone width)
const http = require('http');
const fs = require('fs');
const path = require('path');
const pwPath = process.env.PLAYWRIGHT_PATH || path.join(__dirname, '../../AwareNet/training/collector/node_modules/playwright');
const { chromium } = require(pwPath);

const root = path.join(__dirname, '..');
const [arm = 'C', order = 'XY', width = '1280', pilot = '0'] = process.argv.slice(2);
const outDir = process.env.OUT_DIR || path.join(root, 'e2e-out');
fs.mkdirSync(outDir, { recursive: true });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const browser = await chromium.launch();
  const w = Number(width);
  const page = await browser.newPage({ viewport: { width: w, height: w < 600 ? 800 : 860 }, hasTouch: w < 600 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g/.test(m.text())) errors.push(m.text()); });
  const tag = `${arm}-${order}-${w}${pilot === '1' ? '-pilot' : ''}`;
  await page.goto(`http://localhost:${port}/index.html?dev=1&arm=${arm}&order=${order}${pilot === '1' ? '&pilot=1' : ''}`);

  let shot = 0;
  const strips = [];
  const seen = new Set();
  for (let guard = 0; guard < 400; guard++) {
    const state = await page.evaluate(() => {
      const t = (document.querySelector('h1') || {}).textContent || '';
      const muted = Array.from(document.querySelectorAll('p.muted')).map((p) => p.textContent).join(' | ');
      return { title: t, muted, browsing: document.body.classList.contains('browsing'), done: !!document.querySelector('pre') };
    });
    const key = state.browsing ? `browse ${await page.textContent('.sim-foot span')}` : `${state.title} ${state.muted}`;
    if (!seen.has(key)) {
      seen.add(key);
      // Screenshot each distinct screen once (quiz items: only the first of each test).
      if (!/Ảnh ([2-9]|1[0-2])\//.test(key)) {
        if (state.browsing) await page.waitForTimeout(800);
        await page.screenshot({ path: path.join(outDir, `${tag}-${String(++shot).padStart(2, '0')}.png`), fullPage: !state.browsing });
      }
    }
    if (state.done) break;
    if (state.browsing) {
      const strip = await page.$('.an-why');
      if (strip) strips.push(await strip.evaluate((el) => el.tagName));
      await page.waitForSelector('.sim-foot .btn:not([disabled])', { timeout: 15000 });
      if (arm === 'C' && (await page.$('.an-more-btn'))) await page.click('.an-more-btn'); // exercise "Xem thêm"
      await page.click('.sim-foot .btn');
      continue;
    }
    await page.evaluate(() => {
      const click = (el) => el && el.click();
      document.querySelectorAll('.check input[type=checkbox]').forEach((c) => { if (!c.checked) click(c); });
      const sel = document.querySelector('select');
      if (sel && !sel.value) { sel.value = '20'; sel.dispatchEvent(new Event('change')); }
      const none = document.querySelector('input[type=checkbox][value=none]');
      if (none && !none.checked) click(none);
      document.querySelectorAll('.q').forEach((q) => {
        if (q.offsetParent === null) return;
        const label = (q.querySelector('.label') || {}).textContent || '';
        const radios = Array.from(q.querySelectorAll('input[type=radio]'));
        if (!radios.length || radios.some((r) => r.checked)) return;
        let pick = 0;
        if (/Vài lần một tháng"/.test(label)) pick = 2;
        else if (/chọn số 2/.test(label)) pick = 1;
        else if (q.querySelector('.scale')) pick = 3;
        click(radios[pick]);
      });
    });
    // Yes/no may have revealed the trick question: fill again.
    await page.evaluate(() => {
      document.querySelectorAll('.q').forEach((q) => {
        if (q.offsetParent === null) return;
        const radios = Array.from(q.querySelectorAll('input[type=radio]'));
        if (radios.length && !radios.some((r) => r.checked)) radios[0].click();
      });
    });
    const btn = await page.$('.actions .btn:not([disabled])');
    if (!btn) { await page.waitForTimeout(300); continue; }
    await btn.click();
    await page.waitForTimeout(150);
  }

  const raw = await page.textContent('pre');
  const d = JSON.parse(raw);
  if (process.env.SAVE_JSON) fs.writeFileSync(path.join(outDir, `${tag}.json`), raw); // sample session for analysis tests
  await page.screenshot({ path: path.join(outDir, `${tag}-final.png`), fullPage: true });
  const problems = [];
  const expect = (cond, msg) => { if (!cond) problems.push(msg); };
  expect(d.arm === arm && d.order === order, 'arm/order');
  expect(d.data.quiz_pre.items.length === 12 && d.data.quiz_pre.form === order[0], 'pre-test');
  expect(d.data.quiz_post.items.length === 12 && d.data.quiz_post.form === order[1], 'post-test');
  expect(d.data.quiz_post.items.every((x) => x.appeal), 'appeal on post-test');
  expect(d.data.browse.length === 6 && d.data.browse.every((b) => b.q && b.durMs >= 2500), 'browsing');
  const flagged = d.data.browse.filter((b) => ['p1', 'p3', 'p4', 'p6'].includes(b.page));
  expect(flagged.every((b) => (arm === 'N' ? b.msg === null : b.msg && b.msg.arm === arm)), 'badge per arm');
  if (arm !== 'N') expect(strips.length === 4 && strips.every((s) => s === (arm === 'C' ? 'BUTTON' : 'DIV')), 'manipulation line on every flagged page (text in P, button in C)');
  else expect(!strips.length, 'no message in arm N');
  if (arm === 'C') expect(flagged.every((b) => b.msg.panelOpenMs > 1000 && b.msg.moreOpens === 1), 'card panel timing');
  expect(Object.keys(d.data.gfm.answers).length === 10, 'GFM');
  expect(d.data.baseline.ac1Pass && d.data.msg.ac2Pass, 'attention checks');
  expect(/^AN-/.test(d.completionCode), 'completion code');
  expect(pilot !== '1' || d.data.quiz_pilotz.items.length === 12, 'pilot form Z');
  expect(!errors.length, `page errors: ${errors.join('; ')}`);
  console.log(`${tag}: ${problems.length ? 'FAIL ' + problems.join(', ') : 'OK'} (${shot} screenshots, JSON ${raw.length} chars)`);
  await browser.close();
  server.close();
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
