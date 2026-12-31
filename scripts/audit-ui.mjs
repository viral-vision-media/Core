// UI audit: every page on a phone viewport and a desktop viewport, in light and dark mode.
// Reports console/page errors, horizontal overflow, clipped text and tiny tap targets,
// and saves screenshots to /tmp/render/audit for visual review.
// Usage: node scripts/audit-ui.mjs <baseUrl>
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const outDir = '/tmp/render/audit';
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const errors = [];

// [page key, command-palette label]
const pages = [
  ['home', 'Today'], ['discipline', 'Discipline score'], ['quit', 'Quit habits'], ['ai', 'AI Coach chat'],
  ['habits', 'Habits'], ['counters', 'Counters'], ['tasks', 'Tasks'], ['routines', 'Routines'], ['goals', 'Goals'],
  ['water', 'Water'], ['meals', 'Fuel / meals'], ['medicines', 'Medicines'], ['breathing', 'Breathing'],
  ['gym', 'Training'], ['sleep', 'Sleep'], ['timers', 'Timers'], ['reminders', 'Alerts'], ['music', 'Music'],
  ['scripts', 'Script library'], ['charts', 'Charts'], ['focus', 'Focus'], ['journal', 'Journal'], ['settings', 'Settings'],
];

const probe = () => {
  const vw = window.innerWidth;
  const res = { overflowX: Math.max(0, document.documentElement.scrollWidth - vw), wide: [], clipped: [], tiny: [], covered: [] };
  const seen = new Set();
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed') continue;
    if (r.right > vw + 2) {
      // inside a deliberate horizontal scroller is fine
      let p = el.parentElement, inScroller = false;
      while (p && p !== document.body) {
        const pcs = getComputedStyle(p);
        if ((pcs.overflowX === 'auto' || pcs.overflowX === 'scroll' || pcs.overflowX === 'hidden') && p.scrollWidth > p.clientWidth + 1) { inScroller = true; break; }
        p = p.parentElement;
      }
      if (!inScroller && r.width < vw * 2) {
        const key = el.tagName + '.' + String(el.className).slice(0, 50);
        if (!seen.has(key)) { seen.add(key); res.wide.push(`${key} right=${Math.round(r.right)}`); }
      }
    }
    const directText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (directText && (cs.overflowX === 'hidden' || cs.overflow === 'hidden') && el.scrollWidth > el.clientWidth + 3 && cs.textOverflow !== 'ellipsis' && cs.whiteSpace !== 'nowrap') {
      const key = el.tagName + '.' + String(el.className).slice(0, 50);
      if (!seen.has('c' + key)) { seen.add('c' + key); res.clipped.push(`${key} "${el.textContent.trim().slice(0, 30)}"`); }
    }
    if (['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) && !el.closest('[role="dialog"]') && (r.height < 30 || r.width < 30)) {
      const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim().slice(0, 24);
      res.tiny.push(`${el.tagName.toLowerCase()} "${label}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
  }
  res.wide = res.wide.slice(0, 6);
  res.clipped = res.clipped.slice(0, 6);
  res.tiny = res.tiny.slice(0, 8);
  return res;
};

const dismissLock = async (page) => {
  for (let i = 0; i < 3; i++) {
    const lock = page.getByRole('alertdialog').first();
    if (!(await lock.count())) return;
    const done = lock.getByRole('button', { name: /Mark Checked In|Check In — Done/ }).first();
    if (await done.count()) await done.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
};

async function run(kind, viewport, mobile) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await ctx.newPage();
  const tag = `[${kind}]`;
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${tag} console.error: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message.slice(0, 200)}`));
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main', { timeout: 20000 });
  const wizard = page.getByRole('dialog', { name: 'Welcome to Core' });
  await wizard.waitFor({ timeout: 6000 }).catch(() => {});
  if (await wizard.count()) { await wizard.getByRole('button', { name: 'Skip', exact: true }).click(); await wizard.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); }
  await dismissLock(page);
  const report = {};
  for (const theme of ['light', 'dark']) {
    for (const [key, label] of pages) {
      await dismissLock(page);
      // navigate with the command palette (works on both layouts)
      await page.keyboard.press('Control+k');
      const palette = page.getByRole('dialog', { name: 'Search Core' });
      await palette.waitFor({ timeout: 5000 });
      await palette.getByPlaceholder(/Search pages/).fill(label.split(' ')[0]);
      await page.waitForTimeout(150);
      const opt = palette.getByRole('button', { name: new RegExp('^\\s*' + label.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')) }).first();
      if (await opt.count()) await opt.click({ timeout: 3000 }).catch(() => page.keyboard.press('Escape'));
      else { errors.push(`${tag} palette: no result for ${label}`); await page.keyboard.press('Escape'); }
      await page.waitForTimeout(700);
      await dismissLock(page);
      if (theme === 'dark' && key === 'home') {
        // switch to dark once (the button persists across pages)
        try {
          await page.getByRole('button', { name: /^Toggle theme$|^Light Mode$|^Dark Mode$/ }).locator('visible=true').first().click({ timeout: 5000 });
        } catch (e) {
          errors.push(`${tag} theme toggle not clickable: dialogs=${JSON.stringify(await page.getByRole('dialog').evaluateAll((els) => els.map((x) => x.getAttribute('aria-label'))))} alerts=${JSON.stringify(await page.getByRole('alertdialog').evaluateAll((els) => els.map((x) => x.getAttribute('aria-label'))))}`);
          await page.screenshot({ path: `${outDir}/${kind}-FAILURE.png` });
          throw e;
        }
        await page.waitForTimeout(300);
      }
      const info = await page.evaluate(probe);
      report[`${theme}:${key}`] = info;
      await page.screenshot({ path: `${outDir}/${kind}-${theme}-${key}.png`, fullPage: false });
    }
  }
  await ctx.close();
  return report;
}

const mobile = await run('mobile', { width: 390, height: 844 }, true);
const desktop = await run('desktop', { width: 1280, height: 900 }, false);

const fmt = (r) => {
  const lines = [];
  for (const [k, v] of Object.entries(r)) {
    const parts = [];
    if (v.overflowX > 2) parts.push(`overflow ${v.overflowX}px`);
    if (v.wide.length) parts.push(`wide: ${v.wide.join('; ')}`);
    if (v.clipped.length) parts.push(`clipped: ${v.clipped.join('; ')}`);
    if (v.tiny.length) parts.push(`tiny: ${v.tiny.join('; ')}`);
    if (parts.length) lines.push(`  ${k.padEnd(20)} ${parts.join('\n    ')}`);
  }
  return lines.join('\n');
};
console.log('== MOBILE (390px) ==\n' + (fmt(mobile) || '  no issues'));
console.log('\n== DESKTOP (1280px) ==\n' + (fmt(desktop) || '  no issues'));
console.log('\n== ERRORS ==\n' + (errors.join('\n') || '  none'));
fs.writeFileSync(`${outDir}/report.json`, JSON.stringify({ mobile, desktop, errors }, null, 2));
await browser.close();
