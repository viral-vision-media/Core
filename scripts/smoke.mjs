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
  errors.push(`console.error: ${m.text()}`);
});
page.on('response', (r) => {
  const u = r.url();
  if (r.status() >= 400 && r.status() !== 429 && !u.includes('/api/') && !u.includes('fonts.g')) errors.push(`HTTP ${r.status()}: ${u}`);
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

// Every page through the desktop sidebar (clean labelled buttons), after checking the mobile hub opens.
const hubBtn = page.getByRole('button', { name: 'Open All Modules Grid' }).first();
await hubBtn.click({ timeout: 5000 });
await page.getByText('Command Hub', { exact: true }).waitFor({ timeout: 5000 });
console.log('mobile hub opens');
await page.keyboard.press('Escape').catch(() => {});
await ctx.close();

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const d = await desktop.newPage();
d.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console.error: ${m.text()}`); });
d.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
d.on('response', (r) => { const u = r.url(); if (r.status() >= 400 && r.status() !== 429 && !u.includes('/api/') && !u.includes('fonts.g')) errors.push(`HTTP ${r.status()}: ${u}`); });
await d.goto(base, { waitUntil: 'load' });
await d.waitForSelector('main', { timeout: 20000 });
const nav = d.getByRole('navigation', { name: 'Main navigation' });
const pages = ['Discipline HQ', 'Quit & Bed Escape', 'AI Voice Coach', 'Habits', 'Counters', 'To-Do Tasks', 'Routines', 'Life Goals', 'Water Intake', 'Meals & Care', 'Medicines', 'Breathing', 'Workout & Yoga', 'Sleep & Alarm', 'Timers & HIIT', 'Reminders', 'Music', 'AI Scripts', 'Charts & Growth', 'Focus Timer', 'Journal', 'Settings & Install'];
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
await nav.getByRole('button', { name: 'Settings & Install', exact: true }).click();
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
await nav.getByRole('button', { name: 'Medicines', exact: true }).click();
await d.getByRole('button', { name: 'Add medicine', exact: true }).click({ timeout: 5000 });
await d.getByRole('dialog', { name: 'Add medicine' }).waitFor({ timeout: 5000 });
await d.getByRole('button', { name: 'Close', exact: true }).click();
await nav.getByRole('button', { name: 'Music', exact: true }).click();
await d.getByText('Procedural mixes', { exact: true }).waitFor({ timeout: 5000 });
await nav.getByRole('button', { name: 'AI Scripts', exact: true }).click();
await d.getByRole('button', { name: 'Generate with AI', exact: true }).click({ timeout: 5000 });
await d.getByRole('dialog', { name: 'Generate script' }).waitFor({ timeout: 5000 });
await d.getByRole('button', { name: 'Close', exact: true }).click();
console.log('v2 pages ok');

await browser.close();
if (errors.length) {
  console.error('\nSMOKE TEST FAILED:');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}
console.log('\nSMOKE TEST PASSED');
