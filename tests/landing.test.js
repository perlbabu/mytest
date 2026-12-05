// Run: node tests/landing.test.js   (needs playwright)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const DIR = path.resolve(__dirname, '../landing');
const URL = f => 'file://' + path.join(DIR, f);
const PAGES = ['index.html', 'form.html', 'thank-you.html', 'checklist.html'];
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : (fail++, console.log('  FAIL:', m)); };
const sec = t => console.log('\n# ' + t);

(async () => {
  const b = await chromium.launch();

  sec('Files exist');
  ['index.html','form.html','thank-you.html','checklist.html','config.js','style.css','banner.jpg'].forEach(f => ok(fs.existsSync(path.join(DIR, f)), f + ' missing'));
  const size = fs.statSync(path.join(DIR, 'banner.jpg')).size;
  console.log('  banner.jpg KB:', Math.round(size / 1024)); ok(size < 400 * 1024, 'banner too heavy');

  sec('Local links and assets resolve');
  for (const p of PAGES) {
    const html = fs.readFileSync(path.join(DIR, p), 'utf8');
    for (const m of html.matchAll(/(?:href|src)="([^"#:?]+\.(?:html|css|js|jpg|png))"/g)) ok(fs.existsSync(path.join(DIR, m[1])), p + ' -> ' + m[1] + ' missing');
  }

  sec('Load, console errors, overflow, a11y basics');
  for (const [w, h] of [[360, 740], [390, 800], [768, 1000], [1280, 800]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    for (const p of PAGES) {
      const pg = await ctx.newPage(); const errs = [];
      pg.on('pageerror', e => errs.push(String(e)));
      pg.on('console', m => m.type() === 'error' && !/net::|Failed to load resource|fonts/i.test(m.text()) && errs.push(m.text()));
      await pg.goto(URL(p)); await pg.waitForTimeout(300);
      ok(!errs.length, `${p}@${w}: errors ${errs.join('|')}`);
      const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
      ok(sw <= w, `${p}@${w}: horizontal overflow ${sw}>${w}`);
      if (w === 390) {
        const a = await pg.evaluate(() => ({
          lang: document.documentElement.lang, title: document.title.length > 3,
          h1: document.querySelectorAll('h1').length,
          imgNoAlt: [...document.images].filter(i => !i.hasAttribute('alt')).length,
          unlabeled: [...document.querySelectorAll('input:not([type=checkbox]),select')].filter(i => !document.querySelector(`label[for="${i.id}"]`)).length,
          emptyLinks: [...document.querySelectorAll('a')].filter(a => !a.textContent.trim() && !a.getAttribute('aria-label')).length,
        }));
        ok(a.lang === 'te', p + ' lang'); ok(a.title, p + ' title');
        if (p !== 'checklist.html') ok(a.h1 <= 1, p + ' h1 count ' + a.h1);
        ok(a.imgNoAlt === 0, p + ' img without alt'); ok(a.unlabeled === 0, p + ' unlabeled inputs'); ok(a.emptyLinks === 0, p + ' empty links');
      }
      await pg.close();
    }
    await ctx.close();
  }

  sec('Tap targets on mobile (>=40px) in index');
  { const ctx = await b.newContext({ viewport: { width: 390, height: 800 } }); const pg = await ctx.newPage(); await pg.goto(URL('index.html'));
    const small = await pg.evaluate(() => [...document.querySelectorAll('a.btn,button,summary')].map(e => e.getBoundingClientRect()).filter(r => r.width && r.height < 36).length);
    ok(small === 0, small + ' small tap targets'); await ctx.close(); }

  sec('Config injection (date/time) on all pages');
  { const ctx = await b.newContext({ viewport: { width: 390, height: 800 } });
    for (const p of ['index.html','form.html','thank-you.html']) { const pg = await ctx.newPage(); await pg.goto(URL(p));
      const t = await pg.evaluate(() => [...document.querySelectorAll('.js-date')].map(e => e.textContent).join(''));
      ok(!t.includes('[తేదీ]'), p + ' date placeholder still showing (config.js DATE empty?)'); await pg.close(); }
    await ctx.close(); }

  sec('Index interactions');
  { const ctx = await b.newContext({ viewport: { width: 390, height: 800 } }); const pg = await ctx.newPage(); await pg.goto(URL('index.html'));
    await pg.click('.pain >> nth=0'); ok(await pg.evaluate(() => document.querySelector('.pain').classList.contains('on')), 'pain tick toggles');
    ok((await pg.textContent('#cd')).includes('రోజులే'), 'countdown text');
    ok((await pg.getAttribute('#wa', 'href')).startsWith('https://wa.me/917032920093'), 'WA number on index');
    const reg = await pg.$$eval('a[href="form.html"]', a => a.length); ok(reg >= 3, 'register CTAs: ' + reg);
    await pg.click('details >> nth=0'); ok(await pg.evaluate(() => document.querySelector('details').open), 'faq opens');
    await ctx.close(); }

  sec('Collage photos render (non-blank)');
  { const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const pg = await ctx.newPage(); await pg.goto(URL('index.html')); await pg.waitForTimeout(500);
    const boxes = await pg.$$eval('.collage .ph', e => e.map(x => { const r = x.getBoundingClientRect(); return r.width > 40 && r.height > 40; })); ok(boxes.length === 4 && boxes.every(Boolean), 'collage boxes');
    await pg.screenshot({ path: path.join(process.env.OUT || '/tmp', 'desk.png') }); await ctx.close(); }

  sec('Form validation + full flow');
  { const ctx = await b.newContext({ viewport: { width: 390, height: 800 } }); await ctx.route('**/wa.me/**', r => r.abort()); const pg = await ctx.newPage();
    await pg.goto(URL('form.html')); await pg.click('button[type=submit]');
    ok(await pg.isVisible('#e-nm') && await pg.isVisible('#e-ph'), 'empty form shows errors');
    await pg.fill('#nm', 'లక్ష్మి'); await pg.fill('#ph', '12345'); await pg.click('button[type=submit]');
    ok(await pg.isVisible('#e-ph') && pg.url().endsWith('form.html'), 'bad phone blocked');
    await pg.fill('#ph', '9876543210'); await pg.uncheck('#cs'); await pg.click('button[type=submit]');
    ok(await pg.isVisible('#e-cs') && pg.url().endsWith('form.html'), 'consent required');
    await pg.check('#cs'); await Promise.all([pg.waitForNavigation(), pg.click('button[type=submit]')]);
    ok(pg.url().endsWith('thank-you.html'), 'redirect to thank-you');
    ok((await pg.textContent('#who')) === 'లక్ష్మి', 'name carried over');
    ok(await pg.isVisible('#done'), 'thank-you card visible immediately');
    const wa = decodeURIComponent(await pg.getAttribute('#wa', 'href')); ok(wa.includes('917032920093') && wa.includes('లక్ష్మి'), 'WA link has number+name');
    ok(await pg.isVisible('#warn'), 'warning before WA click');
    await pg.click('#wa'); await pg.waitForTimeout(900);
    ok((await pg.textContent('#done-p')).includes('పంపినందుకు'), 'final thank-you after WA click'); ok(!(await pg.isVisible('#warn')), 'warning hidden after click');
    ok(decodeURIComponent(await pg.getAttribute('#share', 'href')).includes('Register:'), 'share link');
    await ctx.close(); }

  await b.close();
  console.log(`\nPASSED ${pass}, FAILED ${fail}`); process.exit(fail ? 1 : 0);
})();
