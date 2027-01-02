// Runtime smoke test: boots the built app in headless Chromium, visits every page and the
// overlays, and fails on any console error / uncaught exception / error-boundary screen.
// Usage: node scripts/smoke.mjs <baseUrl>
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();

const errors = [];
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  // "Failed to load resource" is reported again below with its URL, where /api/* on a static host is expected.
  if (/Failed to load resource/.test(m.text())) return;
  // The network clock asks public time / IP sources; a sandbox proxy without CORS headers makes the browser
  // print a CORS error for them. The app handles the failure (next source / last offset), so it is not a bug.
  if (/blocked by CORS policy/.test(m.text()) && /(timeapi\.io|cloudflare\.com|ipwho\.is|ipinfo\.io)/.test(m.text())) return;
  errors.push(`console.error: ${m.text()}`);
});
/** The 3D model is optional until the GLB is added to public/avatar (the app then shows its clay figure). */
const OPTIONAL_ASSET = '/avatar/SelfDev_Avatar_Male_v1.glb';
/** HTTP failures that are expected on a static host: the API (no server), fonts, and the optional model's 404. */
const expectedHttpError = (u, status) => status === 429 || u.includes('/api/') || u.includes('fonts.g') || (u.includes(OPTIONAL_ASSET) && status === 404);
page.on('response', (r) => {
  const u = r.url();
  if (r.status() >= 400 && !expectedHttpError(u, r.status())) errors.push(`HTTP ${r.status()}: ${u}`);
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('requestfailed', (r) => {
  const u = r.url();
  // The static host has no /api — the app falls back to direct mode, so ignore those.
  if (!u.includes('/api/')) errors.push(`requestfailed: ${u} ${r.failure()?.errorText}`);
});

await page.goto(base, { waitUntil: 'load' });
/** The hub is a bottom sheet rendered after the dock in DOM order; its tiles are buttons whose text starts with the label. */
const openHub = async () => {
  await page.getByRole('button', { name: 'Open All Modules Grid' }).first().click({ timeout: 5000 });
  await page.getByText('Command Hub', { exact: true }).waitFor({ timeout: 5000 });
};
const hubTile = (name) => {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page.getByRole('button').filter({ hasText: new RegExp(`^\\s*${esc}(\\s|$)`) }).last();
};

await page.waitForSelector('main', { timeout: 15000 });
await page.waitForTimeout(500);
const body = await page.innerText('body');
if (/hit a snag loading/i.test(body)) errors.push('error boundary is showing on boot');
console.log('boot ok — title:', await page.title());

// ---- v3: first-day wizard on a fresh profile — walk it end to end ----
const wizard = page.getByRole('dialog', { name: 'Welcome to Core' });
await wizard.waitFor({ timeout: 8000 }).catch(() => errors.push('first-day wizard did not appear on a fresh profile'));
if (await wizard.count()) {
  const step = async (name) => {
    await page.getByRole('button', { name, exact: true }).last().click({ timeout: 5000 });
    await page.waitForTimeout(250);
  };
  await wizard.getByPlaceholder('Your name').fill('Smoke');
  await step('Next');
  await wizard.getByLabel('Wake up', { exact: true }).fill('05:45').catch(() => {});
  await wizard.getByLabel('Bedtime', { exact: true }).fill('21:45').catch(() => {});
  await step('Next');
  await wizard.getByRole('button', { name: /Read 10 pages/ }).click();
  await wizard.getByRole('button', { name: /Meditate 10 minutes/ }).click();
  await step('Next');
  await wizard.getByRole('button', { name: /Morning Ritual/ }).click();
  await step('Next');
  await wizard.getByRole('button', { name: /^Hard/ }).click();
  await step('Next');
  await step('Skip for now');
  await wizard.getByText(/Everything.s set/).waitFor({ timeout: 5000 }).catch(() => errors.push('wizard: final step text missing'));
  await step('Start Core');
  await wizard.waitFor({ state: 'detached', timeout: 5000 }).catch(() => errors.push('wizard did not close after Start Core'));
  await page.waitForTimeout(600);
  const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('core_self_improvement_v1') || '{}'));
  if (!saved.settings?.onboarded) errors.push('wizard: onboarded flag not saved');
  if (saved.settings?.strictness !== 'hard') errors.push(`wizard: strictness is ${saved.settings?.strictness}, expected hard`);
  if (saved.settings?.surpriseAudits !== true) errors.push('wizard: surprise audits should default on for Hard');
  if (saved.settings?.wakeTime !== '05:45' || saved.settings?.bedTime !== '21:45') errors.push(`wizard: sleep times not saved (${saved.settings?.wakeTime} / ${saved.settings?.bedTime})`);
  const titles = (saved.habits || []).map((h) => h.title.toLowerCase());
  for (const must of ['read 10 pages', 'make the bed', 'cold shower']) if (!titles.includes(must)) errors.push(`wizard: habit missing: ${must}`);
  if (!(saved.reminders || []).some((r) => /stillness/i.test(r.title))) errors.push('wizard: pack reminders not added');
  console.log(`wizard ok — ${saved.habits?.length} habits, ${saved.reminders?.length} reminders, strictness ${saved.settings?.strictness}`);
}

/** Defined for any page: acknowledge a strict reminder lock that fired on load. */
const dismissLockOn = async (pg) => {
  for (let i = 0; i < 3; i++) {
    const lock = pg.getByRole('alertdialog').first();
    if (!(await lock.count())) return;
    const done = lock.getByRole('button', { name: /Mark Checked In|Check In — Done|Complete check-in/ }).first();
    if (await done.count()) await done.click({ timeout: 3000 }).catch(() => {});
    await pg.waitForTimeout(400);
  }
};
await dismissLockOn(page);

// Every page through the desktop sidebar (clean labelled buttons), after checking the mobile hub opens.
const hubBtn = page.getByRole('button', { name: 'Open All Modules Grid' }).first();
await hubBtn.click({ timeout: 5000 });
await page.getByText('Command Hub', { exact: true }).waitFor({ timeout: 5000 });
console.log('mobile hub opens');
await page.keyboard.press('Escape').catch(() => {});
await ctx.close();

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const d = await desktop.newPage();
/** Console errors the browser itself prints for the external clock sources (see the note above). */
const expectedConsoleError = (text) => /Failed to load resource/.test(text) || (/blocked by CORS policy/.test(text) && /(timeapi\.io|cloudflare\.com|ipwho\.is|ipinfo\.io)/.test(text));
d.on('console', (m) => { if (m.type() === 'error' && !expectedConsoleError(m.text())) errors.push(`console.error: ${m.text()}`); });
d.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
d.on('response', (r) => { const u = r.url(); if (r.status() >= 400 && !expectedHttpError(u, r.status())) errors.push(`HTTP ${r.status()}: ${u}`); });
await d.goto(base, { waitUntil: 'load' });
await d.waitForSelector('main', { timeout: 20000 });
// v3: second fresh profile — the Skip path of the wizard
const skipWizard = d.getByRole('dialog', { name: 'Welcome to Core' });
await skipWizard.waitFor({ timeout: 8000 }).catch(() => {});
if (await skipWizard.count()) {
  await skipWizard.getByRole('button', { name: 'Skip', exact: true }).click();
  await skipWizard.waitFor({ state: 'detached', timeout: 5000 }).catch(() => errors.push('wizard did not close after Skip'));
}
const nav = d.getByRole('navigation', { name: 'Main navigation' });
const dismissLock = async () => dismissLockOn(d);
await dismissLock();
/** Navigate via the desktop sidebar, acknowledging any lock modal that fired in between. */
const go = async (name) => {
  await dismissLock();
  try {
    await nav.getByRole('button', { name, exact: true }).click({ timeout: 6000 });
  } catch (e) {
    await dismissLock();
    await nav.getByRole('button', { name, exact: true }).click({ timeout: 8000 });
  }
};
// v8: the sidebar folds its groups — open every folded group first so each page button is visible.
for (let i = 0; i < 7; i++) {
  const foldedHeader = nav.locator('button[aria-expanded="false"]').first();
  if (!(await foldedHeader.count())) break;
  await foldedHeader.click({ timeout: 3000 }).catch(() => {});
  await d.waitForTimeout(150);
}
// v9: labels come from the shared nav map (src/utils/navMap.ts).
const pages = ['My Avatar', 'Discipline HQ', 'Quit & Bed Escape', 'AI Voice Coach', 'Habits', 'Counters', 'To-Do Tasks', 'Routines', 'Life Goals', 'Water', 'Meals', 'Medicines', 'Breathing', 'Workout & Yoga', 'Sleep & Alarm', 'Timers & HIIT', 'Reminders', 'Music', 'AI Scripts', 'Charts & Growth', 'Focus Timer', 'Journal', 'Settings', 'Smart Schedule', 'Skincare & Shower', 'Reading Studio', 'Journey'];
let visited = 0;
for (const name of pages) {
  try {
    await nav.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
    await d.waitForTimeout(900);
    const text = await d.innerText('body');
    if (/hit a snag loading/i.test(text)) errors.push(`error boundary on ${name}`);
    if (/Loading page/i.test(text)) errors.push(`page stuck loading: ${name}`);
    visited++;
  } catch (e) {
    errors.push(`navigation failed for ${name}: ${e.message.split('\n')[0]}`);
  }
}
console.log(`visited ${visited}/${pages.length} pages`);

// Settings → AI panel exists
await go('Settings');
await d.waitForTimeout(800);
const settingsText = await d.innerText('body');
for (const must of ['AI Providers', 'Permissions Center', 'Coach & 24/7 automation', 'Backup']) {
  if (!settingsText.includes(must)) errors.push(`settings missing: ${must}`);
}
console.log('settings panel ok');

// v2: AI providers → adding a preset shows an editable profile card
await d.getByRole('button', { name: 'Z.AI · GLM', exact: true }).click({ timeout: 5000 });
await d.getByText('Chat model id', { exact: true }).first().waitFor({ timeout: 5000 });
console.log('ai provider preset added ok');

// v2: Medicines → add form opens; Music → upload prompt; AI Scripts → generate modal
await go('Medicines');
await d.getByRole('button', { name: 'Add medicine', exact: true }).click({ timeout: 5000 });
await d.getByRole('dialog', { name: 'Add medicine' }).waitFor({ timeout: 5000 });
await d.getByRole('button', { name: 'Close', exact: true }).click();
await go('Music');
await d.getByRole('heading', { name: 'Music', exact: true }).waitFor({ timeout: 5000 });
await d.getByRole('heading', { name: /Stations for/ }).first().waitFor({ timeout: 5000 });
await go('AI Scripts');
await d.getByRole('button', { name: 'Generate with AI', exact: true }).click({ timeout: 5000 });
await d.getByRole('dialog', { name: 'Generate script' }).waitFor({ timeout: 5000 });
await d.getByRole('button', { name: 'Close', exact: true }).click();
console.log('v2 pages ok');

// ---- v3 pages & overlays ----
try {
  await d.keyboard.press('Control+k');
  const palette = d.getByRole('dialog', { name: 'Search Core' });
  await palette.waitFor({ timeout: 5000 });
  await palette.getByPlaceholder(/Search pages/).fill('sleep');
  await d.waitForTimeout(200);
  const results = await palette.innerText();
  if (!/Sleep/.test(results)) errors.push('palette: no Sleep result');
  await d.keyboard.press('Escape');
  await palette.waitFor({ state: 'detached', timeout: 3000 }).catch(() => errors.push('palette did not close on Escape'));

  await dismissLock();
  await go('Home');
  await d.getByText("Today's plan", { exact: true }).waitFor({ timeout: 6000 });
  await d.getByRole('button', { name: /Plan my day/ }).first().click();
  await d.getByRole('dialog', { name: 'Day planner' }).waitFor({ timeout: 5000 });
  await d.getByRole('button', { name: 'Close', exact: true }).click();

  await dismissLock();
  await go('Discipline HQ');
  await d.getByRole('button', { name: /Stakes · Rewards · Review/ }).click({ timeout: 5000 });
  await d.getByLabel('Rule', { exact: true }).fill('No sugar after 8pm');
  await d.getByLabel('Penalty', { exact: true }).fill('20 push-ups');
  await d.getByRole('button', { name: 'Add', exact: true }).click();
  await d.getByText('No sugar after 8pm').first().waitFor({ timeout: 4000 });
  await d.getByRole('button', { name: /Kept today/ }).first().click();
  if (!(await d.getByText('1 kept · 0 broke', { exact: true }).count())) errors.push('stake: verdict not counted');
  await d.getByText('Rewards', { exact: true }).first().waitFor({ timeout: 4000 });
  await d.getByText('Weekly deep review', { exact: true }).waitFor({ timeout: 4000 });

  await go('Sleep & Alarm');
  await d.getByText('Sleep debt · 14 days', { exact: true }).waitFor({ timeout: 6000 });
  await go('Meals');
  await d.getByText('Fasting window', { exact: true }).waitFor({ timeout: 6000 });
  await go('Medicines');
  await d.getByText('Shopping list', { exact: true }).waitFor({ timeout: 6000 });
  await go('Workout & Yoga');
  await d.getByText('AI workout plan', { exact: true }).waitFor({ timeout: 6000 });
  await go('Charts & Growth');
  await d.getByText('24-hour time use', { exact: true }).waitFor({ timeout: 6000 });
  await go('Timers & HIIT');
  await d.getByRole('button', { name: /Power nap · 20m/ }).waitFor({ timeout: 6000 });
  await dismissLock();
  await go('AI Voice Coach');
  await d.getByText('What the coach knows', { exact: true }).waitFor({ timeout: 6000 });
  await d.getByLabel('Fact to remember').fill('Prefers to train before breakfast');
  await d.getByRole('button', { name: 'Remember this fact' }).click();
  await d.getByText('Prefers to train before breakfast').first().waitFor({ timeout: 4000 });

  await dismissLock();
  await go('Settings');
  await d.getByText('Strictness', { exact: true }).first().waitFor({ timeout: 6000 });
  const v3Settings = await d.innerText('body');
  for (const must of ['Surprise audits', 'Digital Sunset', 'Coach initiative', 'Haptics', 'PIN lock', 'What the coach knows', 'Backups & export', 'First-day setup']) {
    if (!v3Settings.includes(must)) errors.push(`v3 settings missing: ${must}`);
  }
  await d.getByRole('button', { name: /^Hard/ }).last().click();
  await d.getByRole('button', { name: /Monthly report/ }).click();
  await d.getByRole('dialog', { name: 'Monthly report' }).waitFor({ timeout: 5000 });
  await d.getByRole('button', { name: 'Close report' }).click();
  await d.getByRole('button', { name: /Export CSV/ }).click();
  console.log('v3 pages ok');
} catch (e) {
  errors.push(`v3 checks failed: ${e.message.split('\n')[0]}`);
}

await browser.close();
if (errors.length) {
  console.error('\nSMOKE TEST FAILED:');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}
console.log('\nSMOKE TEST PASSED');
