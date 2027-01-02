/**
 * v9 screenshot pass — walks the new pages in a headless browser (fresh profile → first-day wizard)
 * and saves PNGs to /tmp/render so layout problems can be seen before a release.
 *   NODE_PATH=/tmp/pw/node_modules node scripts/shots-v9.mjs http://127.0.0.1:4173/
 * Blocks web fonts so the run never hangs on a font CDN.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const out = '/tmp/render';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());

await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('main', { timeout: 15000 });
await page.waitForTimeout(600);
const dismissLock = async () => {
  for (let i = 0; i < 3; i++) {
    const lock = page.getByRole('alertdialog').first();
    if (!(await lock.count())) return;
    const done = lock.getByRole('button', { name: /Mark Checked In|Check In — Done|Complete check-in/ }).first();
    if (await done.count()) await done.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
};
const wizard = page.getByRole('dialog', { name: 'Welcome to Core' });
if (await wizard.count()) {
  const step = async (name) => {
    await page.getByRole('button', { name, exact: true }).last().click({ timeout: 5000 });
    await page.waitForTimeout(250);
  };
  await wizard.getByPlaceholder('Your name').fill('Ari');
  await step('Next');
  await wizard.getByLabel('Wake up', { exact: true }).fill('06:00').catch(() => {});
  await wizard.getByLabel('Bedtime', { exact: true }).fill('22:30').catch(() => {});
  await step('Next');
  await wizard.getByRole('button', { name: /Read 10 pages/ }).click();
  await wizard.getByRole('button', { name: /Meditate 10 minutes/ }).click();
  await step('Next');
  await wizard.getByRole('button', { name: /Morning Ritual/ }).click();
  await step('Next');
  await wizard.getByRole('button', { name: /^Hard/ }).click();
  await step('Next');
  await step('Skip for now');
  await step('Start Core');
  await wizard.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(600);
}
await dismissLock();
await page.keyboard.press('Escape');
await page.waitForTimeout(400);

const nav = page.getByRole('navigation', { name: 'Main navigation' });
const openGroups = async () => {
  for (let i = 0; i < 8; i++) {
    const folded = nav.locator('button[aria-expanded="false"]').first();
    if (!(await folded.count())) break;
    await folded.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(120);
  }
};
const go = async (label) => {
  await dismissLock();
  await openGroups();
  await nav.getByRole('button', { name: label, exact: true }).click({ timeout: 8000 });
  await dismissLock();
  await page.waitForTimeout(900);
};
const shot = async (name, full = true) => {
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: full });
  console.log('shot', name);
};

// Seed a little data so the screens show their real state. The store re-saves its in-memory state on
// unload, so the seed is injected into a FRESH context before any app code runs (not written under a live page).
const seeded = await page.evaluate(() => {
  const key = 'core_self_improvement_v1';
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    out[k] = localStorage.getItem(k);
  }
  const d = JSON.parse(out[key] || '{}');
  const today = new Date().toISOString().slice(0, 10);
  const at = (h, m) => new Date(new Date().setHours(h, m, 0, 0)).toISOString();
  d.dailyLogs = d.dailyLogs || {};
  d.dailyLogs[today] = { ...(d.dailyLogs[today] || {}), waterMl: 1250, workoutMinutes: 35, focusMinutes: 40, pagesRead: 6, sleepHours: 6.2 };
  d.waterLog = { [today]: [{ at: at(7, 10), ml: 300 }, { at: at(9, 30), ml: 250 }, { at: at(12, 15), ml: 500 }] };
  d.workoutLogs = [
    { id: 'w1', date: today, exerciseId: 'pushups', exerciseName: 'Push-Ups', category: 'Upper', amount: 22, unit: 'reps', sets: 4, calories: 40, timestamp: at(8, 5) },
    { id: 'w2', date: today, exerciseId: 'plank', exerciseName: 'Plank', category: 'Core', amount: 75, unit: 'sec', sets: 3, calories: 12, timestamp: at(8, 20) },
  ];
  d.books = d.books || [];
  d.books.unshift({ id: 'bk-demo', title: 'Deep Work', author: 'Cal Newport', currentPage: 64, totalPages: 280, completed: false, startedAt: today, logs: [{ date: today, pages: 6 }], chapters: [{ id: 'c1', title: 'Deep Work Is Valuable', startPage: 1, endPage: 40 }, { id: 'c2', title: 'Deep Work Is Rare', startPage: 41, endPage: 80 }], pages: [{ id: 'p1', page: 64, text: 'Our ability to go deep is being eroded by the constant pull of the shallows.', note: 'The chapter opens with the core tension: depth versus distraction.', createdAt: at(9, 0) }] });
  d.reminders = d.reminders || [];
  d.reminders.unshift({ id: 'rem-ai', title: 'Drink water', category: 'Water', time: '15:30', intervalMinutes: 0, enabled: true, oneOffDate: today, aiNote: 'Nothing for two hours — one glass now.', createdByAi: true });
  d.coachLog = [{ id: 'cl1', initiative: 'hydrate:gap', kind: 'reminder', line: 'Ari, water. 7 glasses to go.', why: '2 h since the last drink and there is no water reminder', at: at(11, 0), reminderId: 'rem-ai' }];
  d.scripts = [{ id: 'sc1', title: 'Morning Fire', kind: 'morning', text: 'Today is yours.\n\nStand tall and begin.', durationMin: 1, createdAt: at(6, 0), source: 'ai', favorite: true, repeatEveryMin: 30 }];
  out[key] = JSON.stringify(d);
  return out;
});
await context.close();
const seededContext = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 });
await seededContext.addInitScript((data) => {
  for (const [k, v] of Object.entries(data)) {
    try {
      if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    } catch {}
  }
}, seeded);
const page2 = await seededContext.newPage();
page2.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page2.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
const nav2 = page2.getByRole('navigation', { name: 'Main navigation' });
const dismissLock2 = async () => {
  for (let i = 0; i < 3; i++) {
    const lock = page2.getByRole('alertdialog').first();
    if (!(await lock.count())) return;
    const done = lock.getByRole('button', { name: /Mark Checked In|Check In — Done|Complete check-in/ }).first();
    if (await done.count()) await done.click({ timeout: 3000 }).catch(() => {});
    await page2.waitForTimeout(400);
  }
};
const openGroups2 = async () => {
  for (let i = 0; i < 8; i++) {
    const folded = nav2.locator('button[aria-expanded="false"]').first();
    if (!(await folded.count())) break;
    await folded.click({ timeout: 3000 }).catch(() => {});
    await page2.waitForTimeout(120);
  }
};
const go2 = async (label) => {
  await dismissLock2();
  await openGroups2();
  await nav2.getByRole('button', { name: label, exact: true }).click({ timeout: 8000 });
  await dismissLock2();
  await page2.waitForTimeout(900);
};
const shot2 = async (name, full = true) => {
  await page2.screenshot({ path: `${out}/${name}.png`, fullPage: full });
  console.log('shot', name);
};
await page2.goto(base, { waitUntil: 'domcontentloaded' });
await page2.waitForSelector('main', { timeout: 15000 });
await dismissLock2();
await page2.waitForTimeout(1500);
await shot2('v9-home', false);
await page2.evaluate(() => window.scrollTo(0, 900));
await page2.waitForTimeout(400);
await shot2('v9-home-mid', false);

await go2('Home');
await nav2.getByRole('button', { name: 'Water', exact: true }).click();
await page2.waitForTimeout(900);
await shot2('v9-water', false);
await go2('Reading Studio');
await shot2('v9-books', false);
await go2('Journey');
await shot2('v9-journey', false);
await go2('Workout & Yoga');
await page2.evaluate(() => window.scrollTo(0, 0));
await shot2('v9-gym', false);
await go2('Reminders');
await shot2('v9-reminders', false);
await go2('Skincare & Shower');
await shot2('v9-skincare', false);
await go2('Settings');
await page2.getByText('Coach intelligence', { exact: true }).first().scrollIntoViewIfNeeded().catch(() => {});
await page2.waitForTimeout(400);
await shot2('v9-settings', false);
// Desktop sidebar with badges (scroll to top so the nav is visible).
await page2.evaluate(() => window.scrollTo(0, 0));
await page2.waitForTimeout(300);
await shot2('v9-sidebar', false);

// v10: the avatar page (clay figure when the model file is absent) and the Home card.
await go2('My Avatar');
await page2.waitForTimeout(2500);
await shot2('v10-avatar', false);
await page2.getByRole('button', { name: 'Look', exact: true }).click();
await page2.waitForTimeout(400);
await shot2('v10-avatar-look', false);
await go2('Home');
await page2.evaluate(() => window.scrollTo(0, 700));
await page2.waitForTimeout(2500);
await shot2('v10-home-avatar', false);

// Phone viewport: dock + hub + bubble panel.
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
// Reuse the desktop profile (onboarded + seeded) so the phone starts inside the app.
const snapshot = await page2.evaluate(() => {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    out[k] = localStorage.getItem(k);
  }
  return out;
});
await phone.addInitScript((data) => {
  for (const [k, v] of Object.entries(data)) {
    try {
      if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    } catch {}
  }
}, snapshot);
const pp = await phone.newPage();
await pp.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
await pp.goto(base, { waitUntil: 'domcontentloaded' });
await pp.waitForSelector('main', { timeout: 15000 });
await pp.waitForTimeout(1800);
await pp.getByRole('button', { name: 'Open All Modules Grid' }).first().click({ timeout: 5000 });
await pp.waitForTimeout(600);
await pp.screenshot({ path: `${out}/v9-phone-hub.png` });
console.log('shot v9-phone-hub');
await pp.keyboard.press('Escape');
await pp.waitForTimeout(300);
await pp.getByRole('button', { name: /open the voice coach|voice coach/i }).first().click({ timeout: 5000 }).catch(() => {});
await pp.waitForTimeout(500);
await pp.screenshot({ path: `${out}/v9-phone-home.png` });
console.log('shot v9-phone-home');

console.log(errors.length ? `PAGE ERRORS:\n - ${errors.join('\n - ')}` : 'no page errors');
await browser.close();
