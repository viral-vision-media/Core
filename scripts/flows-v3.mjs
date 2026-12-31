// v3 runtime flows with a mock OpenAI-compatible provider: exercises the real gateway and UI end to end.
// Usage: node scripts/flows-v3.mjs <baseUrl>
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://127.0.0.1:4173/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });

const hm = (offsetMin) => {
  const d = new Date(Date.now() + offsetMin * 60000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const errors = [];
const seen = [];
await ctx.route('https://mock.test/v1/**', async (route) => {
  const req = route.request();
  const url = req.url();
  let body = {};
  try {
    body = req.postDataJSON() || {};
  } catch {
    body = {};
  }
  seen.push({ url, body });
  if (url.endsWith('/audio/speech')) return route.fulfill({ status: 200, contentType: 'audio/wav', body: Buffer.alloc(44) });
  const system = JSON.stringify(body.messages?.[0]?.content || '');
  const rawUser = body.messages?.[1]?.content;
  const userText = typeof rawUser === 'string' ? rawUser : JSON.stringify(rawUser);
  const hasImage = typeof rawUser !== 'string' && JSON.stringify(rawUser).includes('image_url');
  // Only the newest user turn decides what the mock "understands" (the request carries the whole transcript).
  const lastTurn = userText.split('\nUser: ').pop() || userText;
  let content = 'Locked in and ready.';
  if (/Plan today for/.test(userText)) {
    content = JSON.stringify({ items: [{ time: hm(35), title: 'Deep work block', category: 'Focus', aiNote: 'Phone away, one task.' }, { time: hm(70), title: 'Drink water', category: 'Water', aiNote: 'Refill the bottle.' }] });
  } else if (/check-in time/.test(userText)) {
    content = JSON.stringify({ action: 'speak', text: 'Eyes on the work.' });
  } else if (/Write the weekly review/.test(userText)) {
    content = JSON.stringify({ title: 'Steady week', summary: 'You logged most days and kept moving.', wins: ['Trained 3 times'], misses: ['Two late nights'], plan: ['Sleep by 22:30', 'Read 10 pages daily'] });
  } else if (/Design a 7-day workout plan/.test(userText)) {
    content = JSON.stringify({ days: { 1: { title: 'Push day', exerciseIds: ['pushups', 'squats', 'ghost-exercise'], sets: 3, reps: 12 }, 4: { title: 'Core day', exerciseIds: ['plank', 'crunches'], sets: 3, reps: 30 } }, notes: 'Rest between sessions.' });
  } else if (/Break this goal/.test(userText)) {
    content = JSON.stringify({ tasks: ['Book lesson one', 'Learn 20 words', 'Watch one lesson', 'Speak 10 sentences'] });
  } else if (/judging a proof photo/.test(system)) {
    content = JSON.stringify({ verified: true, score: 95, verdict: 'Desk is clear and the book is open', coachComment: 'Clean desk, open book. Now get to work.' });
  } else if (hasImage) {
    content = 'PHOTO-OK — that is a plate of rice and chicken, about 600 kcal.';
  } else if (/remember this/i.test(lastTurn)) {
    content = 'Noted. <<ACTIONS>>[{"name":"remember_fact","args":{"fact":"Trains at dawn","category":"routine"}}]';
  } else if (/goal into tasks/i.test(lastTurn)) {
    content = 'On it. <<ACTIONS>>[{"name":"break_down_goal","args":{}}]';
  } else if (/programme/i.test(lastTurn)) {
    content = 'Building it. <<ACTIONS>>[{"name":"build_workout_plan","args":{"planGoal":"strength","planLevel":"beginner"}}]';
  }
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 6 } }),
  });
});

// A fresh, already-onboarded user with one goal and a medicine that is almost out of stock.
await ctx.addInitScript(() => {
  localStorage.setItem(
    'core_ai_profiles_v2',
    JSON.stringify({
      migrated: true,
      usage: {},
      profiles: [{ id: 'mock', label: 'Mock AI', provider: 'openai', baseUrl: 'https://mock.test/v1', apiKey: 'test-key', model: 'mock-chat', visionModel: 'mock-vision', caps: ['chat', 'vision'], enabled: true, priority: 1, tier: 'free' }],
    })
  );
  if (!localStorage.getItem('core_self_improvement_v1')) {
    localStorage.setItem(
      'core_self_improvement_v1',
      JSON.stringify({
        settings: { name: 'Flow', onboarded: true, schemaVersion: 3, stoicAutoVoice: false, soundAlerts: false },
        goals: [{ id: 'g1', title: 'Learn Spanish', category: 'Learning', targetDate: '2027-06-01', current: 0, target: 100, unit: 'lessons', milestones: [] }],
        medicines: [{ id: 'm1', name: 'Vitamin D', dose: '1 tablet', times: ['08:00'], foodTiming: 'after', foodOffsetMinutes: 30, stock: 3, stockPerDose: 1, enabled: true, createdAt: '2026-12-01T00:00:00.000Z' }],
        habits: [],
        tasks: [],
        reminders: [],
      })
    );
  }
});

const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('main', { timeout: 20000 });

const dismissLock = async () => {
  for (let i = 0; i < 3; i++) {
    const lock = page.getByRole('alertdialog').first();
    if (!(await lock.count())) return;
    const done = lock.getByRole('button', { name: /Mark Checked In|Check In — Done/ }).first();
    if (await done.count()) await done.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
};
const nav = page.getByRole('navigation', { name: 'Main navigation' });
const go = async (name) => {
  await dismissLock();
  try {
    await nav.getByRole('button', { name, exact: true }).click({ timeout: 6000 });
  } catch {
    await dismissLock();
    await nav.getByRole('button', { name, exact: true }).click({ timeout: 8000 });
  }
};
const data = () => page.evaluate(() => JSON.parse(localStorage.getItem('core_self_improvement_v1') || '{}'));
const waitSaved = async (label, fn, timeout = 8000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (fn(await data())) return;
    await page.waitForTimeout(250);
  }
  errors.push(`not saved: ${label}`);
};
const sleep = (ms) => page.waitForTimeout(ms);
const results = [];
const step = async (label, fn) => {
  try {
    await fn();
    results.push(`ok   ${label}`);
  } catch (e) {
    errors.push(`${label}: ${e.message.split('\n')[0]}`);
    results.push(`FAIL ${label}`);
  }
};

await step('agent: photo goes to the vision model', async () => {
  await go('AI Voice Coach');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'meal.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') });
  await page.getByPlaceholder(/Ask Coach/).fill('What is on this plate?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText(/PHOTO-OK/).first().waitFor({ timeout: 15000 });
  const sent = seen.filter((r) => r.url.endsWith('/chat/completions')).pop();
  if (!JSON.stringify(sent.body.messages?.[1]?.content).includes('image_url')) throw new Error('image part missing in request');
  if (sent.body.model !== 'mock-vision') throw new Error(`model ${sent.body.model} — image must use the vision model`);
});

await step('agent: remember_fact tool', async () => {
  await page.getByPlaceholder(/Ask Coach/).fill('Remember this: I train before breakfast');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('Noted.', { exact: false }).first().waitFor({ timeout: 15000 }); // the turn is over
  await page.getByText('What the coach knows', { exact: true }).scrollIntoViewIfNeeded();
  await page.getByText('Trains at dawn', { exact: false }).first().waitFor({ timeout: 15000 });
  await waitSaved('memory fact', (d) => (d.agentMemory || []).some((e) => e.fact === 'Trains at dawn'));
});

await step('goals: AI breakdown adds dated tasks', async () => {
  await page.getByPlaceholder(/Ask Coach/).fill('Break my goal into tasks');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await waitSaved('goal tasks', (d) => (d.tasks || []).filter((t) => t.category === 'Goal').length === 4, 15000);
  const breakdown = seen.find((r) => /Break this goal/.test(JSON.stringify(r.body)));
  if (!breakdown) throw new Error('breakdown request not sent');
  await page.getByText('To-Do Tasks', { exact: true }).first().waitFor({ timeout: 8000 }); // lands on the Tasks page
});

await step('gym: AI workout plan is validated and stored', async () => {
  await go('AI Voice Coach');
  await page.getByPlaceholder(/Ask Coach/).fill('Could you prepare my seven-day strength programme?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await waitSaved('workout plan', (d) => Boolean(d.workoutPlan), 20000);
  const plan = (await data()).workoutPlan;
  const ids = Object.values(plan.days).flatMap((day) => (day ? day.exerciseIds : []));
  if (ids.includes('ghost-exercise')) throw new Error('unknown exercise survived validation');
  if (plan.days['1'].exerciseIds.length !== 2) throw new Error('plan day wrong');
  await page.getByText('Push day').first().waitFor({ timeout: 8000 }); // the Training page was opened
});

await step('home: day planner applies reminders + plan card', async () => {
  await go('Home');
  await page.getByRole('button', { name: /Plan my day/ }).first().click();
  await page.getByRole('button', { name: 'Propose a schedule' }).click();
  await page.getByText('Deep work block', { exact: true }).first().waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: /^Apply 2 items/ }).click();
  await page.getByText('Deep work block', { exact: true }).first().waitFor({ timeout: 8000 });
  await waitSaved('plan reminders', (d) => (d.reminders || []).filter((r) => r.createdByAi && r.oneOffDate).length === 2);
  await waitSaved('day plan', (d) => (d.dayPlans || {})[new Date().toISOString().slice(0, 10)]?.length === 2);
});

await step('discipline: weekly review saved, journalled and readable', async () => {
  await go('Discipline HQ');
  await page.getByRole('button', { name: /Stakes · Rewards · Review/ }).click();
  await page.getByRole('button', { name: 'Review my week' }).click();
  await waitSaved('weekly review', (d) => (d.weeklyReviews || []).length === 1, 15000);
  await page.getByText('Steady week').first().waitFor({ timeout: 8000 });
  const before = ((await data()).scripts || []).length;
  await page.getByText('Steady week').first().click();
  await page.getByRole('button', { name: 'Read aloud' }).first().click();
  await waitSaved('review script', (d) => ((d.scripts || []).length === before + 1) && Boolean((d.weeklyReviews || [])[0].scriptId), 10000);
  if (((await data()).journal || []).length < 1) errors.push('weekly review was not journalled');
});

// ---- time-dependent features share the next minute tick ----
await step('pin: set, lock on relaunch, wrong + right PIN', async () => {
  await go('Settings & Install');
  await page.getByRole('button', { name: 'Set a PIN' }).click();
  await page.getByLabel('PIN', { exact: true }).fill('4321');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('PIN', { exact: true }).fill('4321');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('PIN lock is on', { exact: true }).waitFor({ timeout: 5000 });
  if (!(await page.evaluate(() => localStorage.getItem('core_pin_v1')))) throw new Error('PIN record missing');
  await page.reload({ waitUntil: 'domcontentloaded' });
  const gate = page.getByRole('alertdialog', { name: 'Core is locked' });
  await gate.waitFor({ timeout: 15000 });
  await page.keyboard.type('1111');
  await page.getByText('Wrong PIN', { exact: false }).waitFor({ timeout: 6000 });
  await sleep(900); // the keypad ignores input for a moment after a wrong attempt
  await page.keyboard.type('4321');
  await gate.waitFor({ state: 'detached', timeout: 6000 });
  if (/core_pin_v1|salt|hash/.test(JSON.stringify(await data()))) errors.push('PIN leaked into app data');
});

await step('strictness hard + medicine refill + digital sunset on the minute tick', async () => {
  // Settings must be seeded before the app boots: a live page flushes its own state on pagehide.
  const in8 = hm(8);
  await ctx.addInitScript((bed) => {
    const d = JSON.parse(localStorage.getItem('core_self_improvement_v1') || '{}');
    if (!d.settings) return;
    d.settings = { ...d.settings, strictness: 'hard', surpriseAudits: true, bedTime: bed, nightGuard: true, digitalSunset: true };
    localStorage.setItem('core_self_improvement_v1', JSON.stringify(d));
  }, in8);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const gate = page.getByRole('alertdialog', { name: 'Core is locked' });
  await gate.waitFor({ timeout: 15000 });
  await page.keyboard.type('4321');
  await gate.waitFor({ state: 'detached', timeout: 6000 });
  await dismissLock();

  const audit = page.getByRole('alertdialog', { name: 'Surprise audit' });
  await audit.waitFor({ timeout: 80000 });
  await audit.locator('input[type=file]').setInputFiles({ name: 'audit.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') });
  await audit.getByRole('button', { name: 'Submit proof' }).click();
  await audit.waitFor({ state: 'detached', timeout: 20000 });
  await waitSaved('audit counted', (d) => (d.audits || {})[new Date().toISOString().slice(0, 10)] === 1, 6000);
  await waitSaved('audit proof', (d) => (d.proofs || []).some((p) => /Surprise audit/.test(p.note || '')), 6000);
  await waitSaved('refill in shopping list', (d) => (d.shopping || []).some((x) => /Vitamin D/.test(x)), 6000);
  await page.getByText(/Digital Sunset — put the phone down/).first().waitFor({ timeout: 15000 });
  const dim = await page.getByText('Digital Sunset · light is leaving', { exact: false }).count();
  if (!dim) errors.push('dim overlay not rendered during Digital Sunset');
});

console.log(results.join('\n'));
await browser.close();
if (errors.length) {
  console.error('\nV3 FLOWS FAILED:');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}
console.log('\nV3 FLOWS PASSED');
