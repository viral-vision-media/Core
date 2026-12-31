// v4 runtime flows: dock, rank card, run mode, insights, journal prompts, urge shield,
// accent themes, encrypted export → import, storage card. No network needed.
// Usage: node scripts/flows-v4.mjs <baseUrl>
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, acceptDownloads: true });
const errors = [];
const results = [];
const step = async (name, fn) => {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail || '' });
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (e) {
    results.push({ name, ok: false, detail: String(e.message || e).split('\n')[0] });
    console.log(`FAIL ${name} — ${String(e.message || e).split('\n').slice(0, 3).join(' | ')}`);
  }
};
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const now = new Date();
const daysAgo = (n) => key(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));

await ctx.addInitScript(
  ({ seed, habitLogs, dailyLogs, today, startedAt, triggers }) => {
    if (!localStorage.getItem('core_self_improvement_v1')) {
      localStorage.setItem(
        'core_self_improvement_v1',
        JSON.stringify({
          version: 3,
          schemaVersion: 3,
          settings: { name: 'Ada', onboarded: true, schemaVersion: 3, autoSpeak: false, stoicAutoVoice: false, strictCheckIn: false },
          habits: [
            { id: 'h1', title: 'Read', category: 'Growth', type: 'boolean', target: 1, unit: '', createdAt: '' },
            { id: 'h2', title: 'Train', category: 'Health', type: 'boolean', target: 1, unit: '', createdAt: '' },
            { id: 'h3', title: 'Water', category: 'Health', type: 'boolean', target: 1, unit: '', createdAt: '' },
          ],
          habitLogs,
          dailyLogs,
          routines: [
            { id: 'r1', title: 'Morning', period: 'Morning', lastResetDate: today, steps: [
              { id: 's1', title: 'Cold shower', minutes: 0, done: false },
              { id: 's2', title: 'Read 10 pages', minutes: 0, done: false },
              { id: 's3', title: 'Stretch', minutes: 0, done: false },
            ] },
          ],
          reminders: [],
          quitHabits: [
            { id: 'q1', title: 'No scrolling', category: 'Bad Scroll', startedAt, dailyCost: 0, dailyMinutesWasted: 60, cravingsDefeated: 4, resets: 0, why: 'I want my evenings back', replacement: 'Read', protocol: ['Stand up'], commitment: 'No feed today', recoveryPlan: 'Ten breaths' },
          ],
          triggers,
          rankLog: [],
        })
      );
    }
  },
  {
    today: daysAgo(0),
    startedAt: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 10, 8).toISOString(),
    triggers: [3, 2, 1].map((n) => ({ id: 't' + n, timestamp: new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 21, 5).toISOString(), hour: 21, reason: 'Bored', note: '', kind: 'urge' })),
    habitLogs: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [daysAgo(i), { h1: 1, h2: 1, h3: 1 }])),
    dailyLogs: Object.fromEntries(
      Array.from({ length: 14 }, (_, i) => [
        daysAgo(i),
        { waterMl: i % 3 ? 3000 : 500, sleepHours: i % 2 ? 7.5 : 5, sleepQuality: 4, mood: i % 2 ? 4 : 2, energy: 3, workoutMinutes: i % 2 ? 0 : 25, workoutType: i % 2 ? '' : 'Strength', focusMinutes: i % 2 ? 15 : 55, screenTimeHours: 2, gratitude: i % 2 ? 'family' : '', spentAmount: 0, noSpend: true },
      ])
    ),
  }
);

const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('main', { timeout: 20000 });
const wizard = page.getByRole('dialog', { name: 'Welcome to Core' });
await wizard.waitFor({ timeout: 4000 }).catch(() => {});
if (await wizard.count()) await wizard.getByRole('button', { name: 'Skip', exact: true }).click();
await page.waitForTimeout(800);

const go = async (label) => {
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Search Core' });
  await pal.waitFor({ timeout: 5000 });
  await pal.getByPlaceholder(/Search pages/).fill(label);
  await page.waitForTimeout(150);
  await pal.getByRole('button', { name: new RegExp('^\\s*' + label) }).first().click();
  await page.waitForTimeout(900);
};
const dismissLock = async () => {
  for (let i = 0; i < 3; i++) {
    const lock = page.getByRole('alertdialog').first();
    if (!(await lock.count())) return;
    const done = lock.getByRole('button', { name: /Mark Checked In|Check In — Done/ }).first();
    if (await done.count()) await done.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
};

await step('phone dock: five fixed slots, nothing clipped', async () => {
  const nav = page.getByRole('navigation', { name: 'Primary mobile navigation' });
  await nav.waitFor({ timeout: 5000 });
  const boxes = await nav.getByRole('button').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), label: el.getAttribute('aria-label') }; }));
  assert(boxes.length === 5, `expected 5 dock buttons, got ${boxes.length}`);
  for (const b of boxes) assert(b.w >= 56 && b.h >= 56, `slot too small: ${JSON.stringify(b)}`);
  const vw = await page.evaluate(() => window.innerWidth);
  for (const b of boxes) assert(b.right <= vw, `slot runs off-screen: ${JSON.stringify(b)}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(overflow <= 1, `page overflows by ${overflow}px`);
  return boxes.map((b) => b.label).join(' · ');
});

await step('rank card renders level, XP and 22 badges', async () => {
  await dismissLock();
  await page.getByRole('navigation', { name: 'Primary mobile navigation' }).getByRole('button', { name: 'Discipline' }).click();
  const card = page.locator('section[aria-label="Rank and badges"]');
  await card.waitFor({ timeout: 8000 });
  const level = (await card.getByLabel(/^Level \d+$/).getAttribute('aria-label')) || '';
  const text = await card.innerText();
  const tiles = await card.locator('[title]').count();
  assert(/Level [3-9]/.test(level), `expected a level above 2 for 10 perfect days, got "${level}"`);
  assert(tiles === 22, `expected 22 badge tiles, got ${tiles}`);
  assert(/\d+ XP · \d+\/22 badges/.test(text), 'XP / badge summary missing');
  await page.screenshot({ path: '/tmp/render/v4-rank.png' });
  return `${level} · ${text.match(/\d+ XP · \d+\/22 badges/)?.[0]}`;
});

await step('routine run mode walks the steps and completes', async () => {
  await go('Routines');
  await page.getByRole('button', { name: 'Run Morning step by step' }).click();
  const run = page.getByRole('dialog', { name: 'Run Morning' });
  await run.waitFor({ timeout: 5000 });
  assert(/step 1 of 3/i.test(await run.innerText()), 'does not start at step 1');
  await page.screenshot({ path: '/tmp/render/v4-run.png' });
  for (let i = 1; i <= 3; i++) {
    assert((await run.innerText()).toLowerCase().includes(`step ${i} of 3`), `expected step ${i}`);
    await run.getByRole('button', { name: 'Done →' }).click();
  }
  const done = page.getByRole('dialog', { name: 'Routine complete' });
  await done.waitFor({ timeout: 5000 });
  await done.getByRole('button', { name: 'Back to routines' }).click();
  await page.waitForTimeout(400);
  let saved = 0;
  for (let i = 0; i < 20 && saved !== 3; i++) {
    await page.waitForTimeout(250);
    saved = await page.evaluate(() => JSON.parse(localStorage.getItem('core_self_improvement_v1') || '{}').routines?.[0]?.steps?.filter((x) => x.done).length);
  }
  assert(saved === 3, `expected 3 steps saved as done, got ${saved}`);
});

await step('charts show zero-token insight cards and a 12-week heatmap', async () => {
  await go('Charts');
  const ins = page.getByRole('region', { name: 'Insights' });
  await ins.waitFor({ timeout: 8000 });
  const cards = await ins.locator('p.font-semibold').count();
  assert(cards >= 1, `expected insight cards, got ${cards}`);
  const heat = page.getByRole('img', { name: /Heatmap of habit completion/ });
  await heat.waitFor({ timeout: 5000 });
  const cells = await heat.locator('div').count();
  assert(cells === 84, `expected 84 heatmap cells, got ${cells}`);
  await page.screenshot({ path: '/tmp/render/v4-insights.png' });
  return `${cards} cards · ${(await ins.innerText()).split('\n').filter((l) => l.trim()).slice(0, 4).join(' / ')}`;
});

await step('journal prompts fill the right field', async () => {
  await go('Journal');
  await page.getByRole('button', { name: 'Use the win prompt' }).click();
  const win = await page.getByPlaceholder('One win today...').inputValue();
  assert(/…$/.test(win), `win prompt not applied: "${win}"`);
  await page.getByRole('button', { name: 'Use the lesson prompt' }).click();
  assert(/…$/.test(await page.getByPlaceholder('What did I learn?').inputValue()), 'lesson prompt not applied');
});

await step('quit page forecasts the risky window and arms a shield reminder', async () => {
  await go('Quit');
  await page.getByRole('button', { name: /^Quit Addictions/ }).click(); // the page opens on the Bed-Loop tab
  await page.waitForTimeout(500);
  const arm = page.getByRole('button', { name: 'Arm a shield reminder' });
  await arm.waitFor({ timeout: 6000 });
  const card = await arm.locator('xpath=ancestor::div[1]').innerText();
  assert(/Next risky window .*21:00/.test(card), 'risky window not shown: ' + card);
  await arm.click();
  await arm.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  assert((await page.getByRole('button', { name: 'Shield reminder armed' }).count()) === 1, 'button did not switch to armed');
  // the store flushes to localStorage a moment later
  let stored = [];
  for (let i = 0; i < 20 && !stored.some((r) => /Urge shield/.test(r.title)); i++) {
    await page.waitForTimeout(250);
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem('core_self_improvement_v1') || '{}').reminders || []);
  }
  const rem = stored.find((r) => /Urge shield/.test(r.title));
  assert(rem, 'shield reminder not stored');
  assert(rem.time === '20:45' && rem.enabled && !rem.strict, `unexpected reminder: ${JSON.stringify(rem)}`);
});

await step('accent themes recolour the app and survive a reload', async () => {
  await go('Settings');
  await page.getByRole('radio', { name: 'Ocean accent' }).click();
  await page.waitForTimeout(300);
  assert((await page.evaluate(() => document.documentElement.dataset.accent)) === 'ocean', 'data-accent not set');
  const meta = await page.evaluate(() => document.querySelector('meta[name="theme-color"]').content);
  assert(meta === '#2563EB', `theme-color not updated: ${meta}`);
  await page.screenshot({ path: '/tmp/render/v4-accent.png' });
  await page.getByRole('radio', { name: 'Violet accent' }).click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main', { timeout: 20000 });
  await page.waitForTimeout(500);
  assert((await page.evaluate(() => document.documentElement.dataset.accent)) === 'violet', 'accent lost after reload');
  await go('Settings'); // a reload lands on Today
  await page.getByRole('radio', { name: 'Teal accent' }).click();
  assert((await page.evaluate(() => document.documentElement.dataset.accent)) === undefined, 'teal should clear the attribute');
});

await step('encrypted export produces a locked file; import needs the passphrase', async () => {
  await dismissLock();
  await go('Settings');
  const pass = page.getByLabel('Backup passphrase');
  await pass.fill('river-stone-42');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.getByRole('button', { name: 'Export encrypted backup' }).click()]);
  assert(/\.corelock$/.test(download.suggestedFilename()), `unexpected file name ${download.suggestedFilename()}`);
  const path = '/tmp/render/core-test.corelock';
  await download.saveAs(path);
  const raw = fs.readFileSync(path, 'utf8');
  const bundle = JSON.parse(raw);
  assert(bundle.format === 'core-enc' && typeof bundle.data === 'string', 'not an encrypted bundle');
  assert(!raw.includes('"Ada"') && !raw.includes('No scrolling'), 'plain data leaked into the file');
  // import it back through the UI: the passphrase modal must appear
  await page.locator('input[type=file][accept="application/json"]').setInputFiles(path);
  const modal = page.getByRole('dialog', { name: 'Unlock encrypted backup' });
  await modal.waitFor({ timeout: 5000 });
  await modal.getByLabel('Passphrase').fill('wrong-pass-99');
  await modal.getByRole('button', { name: 'Unlock' }).click();
  await modal.getByText(/Wrong passphrase/).waitFor({ timeout: 5000 });
  await modal.getByLabel('Passphrase').fill('river-stone-42');
  await modal.getByRole('button', { name: 'Unlock' }).click();
  await modal.waitFor({ state: 'detached', timeout: 8000 });
  await page.getByText('Encrypted backup restored successfully.').waitFor({ timeout: 5000 });
  const name = await page.evaluate(() => JSON.parse(localStorage.getItem('core_self_improvement_v1') || '{}').settings?.name);
  assert(name === 'Ada', `restored data differs: name=${name}`);
  return `${(raw.length / 1024).toFixed(0)} KB · ${bundle.iterations} PBKDF2 iterations`;
});

await step('storage card lists what the app keeps', async () => {
  await dismissLock();
  await page.getByRole('region', { name: 'Storage' }).scrollIntoViewIfNeeded().catch(() => {});
  const storage = page.getByRole('region', { name: 'Storage' });
  await storage.getByText('Core data (records, settings)').waitFor({ timeout: 6000 });
  const rows = await storage.locator('li').count();
  assert(rows >= 4, `expected storage rows, got ${rows}`);
  await page.screenshot({ path: '/tmp/render/v4-storage.png' });
});

await step('no console or page errors', async () => {
  assert(errors.length === 0, errors.join(' | '));
});

fs.writeFileSync('/tmp/render/flows-v4.json', JSON.stringify({ results, errors }, null, 2));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} v4 flows passed`);
process.exit(failed ? 1 : 0);
