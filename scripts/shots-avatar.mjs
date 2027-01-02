/**
 * v10 avatar screenshot pass — opens *My Avatar* with a few body profiles (default day, athlete,
 * heavy) and saves the 3D view (front / face / three-quarter) to /tmp/render so the fallback
 * figure and the page can be checked before a release.
 *   NODE_PATH=/tmp/pw/node_modules node scripts/shots-avatar.mjs http://127.0.0.1:4173/
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const out = '/tmp/render';
fs.mkdirSync(out, { recursive: true });
const browser = await browser_init();

async function browser_init() {
  return chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
}

const block = (page) => page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());

// 1. Fresh profile → finish the first-day wizard once, then keep its storage as the seed.
const boot = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const page = await boot.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await block(page);
await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('main', { timeout: 15000 });
await page.waitForTimeout(600);
const wizard = page.getByRole('dialog', { name: 'Welcome to Core' });
if (await wizard.count()) {
  const step = async (name) => {
    await page.getByRole('button', { name, exact: true }).last().click({ timeout: 5000 });
    await page.waitForTimeout(200);
  };
  await wizard.getByPlaceholder('Your name').fill('Ari');
  await step('Next');
  await wizard.getByLabel('Wake up', { exact: true }).fill('06:00').catch(() => {});
  await wizard.getByLabel('Bedtime', { exact: true }).fill('22:30').catch(() => {});
  await step('Next');
  await page.getByRole('button', { name: /Read 10 pages/ }).click();
  await page.getByRole('button', { name: /Meditate 10 minutes/ }).click();
  await step('Next');
  await page.getByRole('button', { name: /Morning Ritual/ }).click();
  await step('Next');
  await page.getByRole('button', { name: /^Hard/ }).click();
  await step('Next');
  await step('Skip for now');
  await step('Start Core');
  await wizard.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(500);
}
const seeded = await page.evaluate(() => {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    out[k] = localStorage.getItem(k);
  }
  return out;
});
await boot.close();

const profiles = {
  day: null,
  athlete: { bodyFatPct: 12, muscle: 'very_high', build: 'broad', belly: 0.05, posture: 'upright', updatedAt: new Date().toISOString(), source: 'manual' },
  heavy: { bodyFatPct: 38, muscle: 'low', build: 'average', belly: 0.9, posture: 'slouched', updatedAt: new Date().toISOString(), source: 'manual' },
};
for (const [name, profile] of Object.entries(profiles)) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const data = { ...seeded };
  const key = 'core_self_improvement_v1';
  const d = JSON.parse(data[key] || '{}');
  if (profile) d.avatar = { ...(d.avatar || {}), profile };
  data[key] = JSON.stringify(d);
  await ctx.addInitScript((store) => {
    for (const [k, v] of Object.entries(store)) {
      try {
        if (!localStorage.getItem(k)) localStorage.setItem(k, v);
      } catch {}
    }
  }, data);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await block(p);
  await p.goto(base, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('main', { timeout: 15000 });
  await p.waitForTimeout(500);
  for (let i = 0; i < 3; i++) {
    const lock = p.getByRole('alertdialog').first();
    if (!(await lock.count())) break;
    const done = lock.getByRole('button', { name: /Mark Checked In|Check In — Done|Complete check-in/ }).first();
    if (await done.count()) await done.click({ timeout: 3000 }).catch(() => {});
    await p.waitForTimeout(300);
  }
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /My Avatar/ }).first().click();
  await p.waitForSelector('canvas.avatar-canvas', { timeout: 20000 });
  await p.waitForTimeout(2500);
  const canvas = p.locator('canvas.avatar-canvas').first();
  for (const preset of ['Front', 'Face', '3/4']) {
    await p.getByRole('button', { name: preset, exact: true }).first().click();
    await p.waitForTimeout(900);
    await canvas.screenshot({ path: `${out}/v10-rig-${name}-${preset.replace('/', '')}.png` });
  }
  console.log(`shot ${name}`);
  await ctx.close();
}
await browser.close();
if (errors.length) console.log(errors.join('\n'));
else console.log('no page errors');
