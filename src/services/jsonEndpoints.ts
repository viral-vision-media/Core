/**
 * The eleven JSON-returning AI endpoints (the v2/v3 "device-only" paths) as pure specs: the prompt,
 * the system instruction, the JSON schema and the sanitiser that turns the model's JSON into the
 * exact client-facing shape.
 *
 * Both transports run the same spec — the direct transport (`aiTransport.handleDirect`, any
 * provider) and the Express server (`runServerJson`, Gemini Interactions API with a JSON-schema
 * response_format) — so a response has the same fields whichever route served it.
 */
import { AiError, type Json } from './aiCore';
import { memoryLine, toneLine } from './agentPrompt';

export interface JsonEndpointSpec<T> {
  /** `/api/...` path this spec serves. */
  path: string;
  system: string;
  /** Output budget a direct provider gets (the server sends it as max_output_tokens). */
  maxTokens: number;
  /** JSON schema for the server's `response_format` ({} = none, the prompt asks for strict JSON). */
  schema: Record<string, unknown>;
  /** Endpoint whose schema depends on the request body (e.g. per-key objects); null = no enforced schema. */
  schemaFor?(body: Json): Record<string, unknown> | null;
  /** Builds the user prompt; throws AiError(400) when the request is unusable. */
  buildPrompt(body: Json): string;
  /** Normalises the model's JSON into the client shape; throws AiError(502) when nothing usable came back. */
  parse(parsed: Json | null, body: Json): T;
}

export type InitiativeAction = 'speak' | 'ask' | 'remind' | 'none';
const INITIATIVE_ACTIONS: InitiativeAction[] = ['speak', 'ask', 'remind', 'none'];
export const PLAN_CATEGORIES = ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Activity', 'Medicine', 'General'];
const PLAN_GOALS = ['strength', 'fatloss', 'flexibility', 'endurance'];
const PLAN_LEVELS = ['beginner', 'intermediate', 'advanced'];

// ---- small value helpers (shared with aiTransport) ----

export function textOf(v: unknown, max = 800): string {
  return String(v ?? '').trim().slice(0, max);
}

export function listOf(v: unknown, max = 6, each = 200): string[] {
  return Array.isArray(v) ? v.map((s) => textOf(s, each)).filter(Boolean).slice(0, max) : [];
}

export function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** First balanced JSON object / array in a model reply (tolerates prose and code fences around it). */
export function extractJson<T>(raw: string, open: '{' | '[' = '{', close: '}' | ']' = '}'): T | null {
  const start = raw.indexOf(open);
  const end = raw.lastIndexOf(close);
  if (start === -1 || end === -1 || end < start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1)) as T;
  } catch {
    try {
      // Tolerate trailing commas.
      return JSON.parse(raw.slice(start, end + 1).replace(/,\s*([\]}])/g, '$1')) as T;
    } catch {
      return null;
    }
  }
}

export function parseHmLocal(hhmm: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallback;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) return fallback;
  return h * 60 + min;
}

/** "9:5", "09:30", "21:00" → "HH:MM" or ''. */
export function toHhmmText(raw: unknown): string {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(raw ?? '').trim());
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function initiativeAction(raw: unknown): InitiativeAction {
  const action = String(raw || '').toLowerCase();
  return (INITIATIVE_ACTIONS as string[]).includes(action) ? (action as InitiativeAction) : 'none';
}

const arrOf = (v: unknown, max = 300) => (Array.isArray(v) ? v.map((s) => textOf(s, max)).filter(Boolean) : []);

// The response_format schema is deliberately simple: Gemini enforces a subset of JSON Schema and
// rejects "too complex" schemas with 400 INVALID_ARGUMENT, so only type / description / enum /
// nullable are used here (item counts are stated in the prompt and re-checked by the parsers).
const str = (description: string): Record<string, unknown> => ({ type: 'string', description });
const nullableStr = (description: string): Record<string, unknown> => ({ type: 'string', description, nullable: true });
const numSchema = (description: string): Record<string, unknown> => ({ type: 'number', description });
const strArray = (description: string): Record<string, unknown> => ({ type: 'array', items: { type: 'string' }, description });

// ---------------------------------------------------------------------------
// Specs
// ---------------------------------------------------------------------------

export const CHECKIN_SPEC: JsonEndpointSpec<{ verdict: string; category: string; reply: string; nudge: string | null }> = {
  path: '/api/coach/checkin',
  system: 'You are Core Coach. Return only valid JSON.',
  maxTokens: 220,
  schema: {
    type: 'object',
    properties: {
      verdict: { type: 'string', enum: ['good', 'neutral', 'bad', 'unclear'] },
      category: str('One word: training, sleep, work, study, food, rest, scroll, entertainment, hygiene, other'),
      reply: str('1-2 spoken sentences, max 40 words, honest and encouraging or firmly redirecting'),
      nudge: nullableStr('A concrete next action when the verdict is bad/neutral, else null'),
    },
    required: ['verdict', 'category', 'reply'],
  },
  buildPrompt(body) {
    const name = String(body.name || 'friend').trim();
    const activity = String(body.activity || '').trim();
    if (!activity) throw new AiError('Activity text is required.', 'server', 400);
    return [
      `User ${name} was asked "What are you doing right now?" and answered: "${activity.slice(0, 300)}"`,
      `Time: ${String(body.timeText || '')}. Place: ${String(body.place || 'unknown')}.`,
      'Classify the activity and answer like a grounded male coach. Output strict JSON only: {"verdict": "good"|"neutral"|"bad"|"unclear", "category": string (one word: training, sleep, work, study, food, rest, scroll, entertainment, hygiene, other), "reply": string (1-2 spoken sentences, max 40 words, honest and encouraging or firmly redirecting), "nudge": string or null (a concrete next action when verdict is bad/neutral)}.',
    ].join('\n');
  },
  parse(parsed) {
    if (!parsed) throw new AiError('Could not read that answer.', 'parse', 502);
    const verdict = ['good', 'neutral', 'bad', 'unclear'].includes(String(parsed.verdict)) ? String(parsed.verdict) : 'unclear';
    return { verdict, category: textOf(parsed.category, 30), reply: textOf(parsed.reply, 300), nudge: parsed.nudge ? textOf(parsed.nudge, 120) : null };
  },
};

export const MEDICINE_SPEC: JsonEndpointSpec<{ summary: string; insights: string[]; warnings: string[]; scheduleTips: string[]; disclaimer: string }> = {
  path: '/api/medicine/analyze',
  system: 'You are a careful health educator. Return only valid JSON, never medical advice beyond general education.',
  maxTokens: 900,
  schema: {
    type: 'object',
    properties: {
      summary: str('2-3 sentences'),
      insights: strArray('4-7 specific points, one sentence each'),
      warnings: strArray('0-4 red flags in plain language, empty array when none'),
      scheduleTips: strArray('2-4 practical timing tips'),
      disclaimer: str('General education disclaimer'),
    },
    required: ['summary', 'insights', 'warnings', 'scheduleTips', 'disclaimer'],
  },
  buildPrompt(body) {
    const medicines = String(body.medicines || '').trim();
    const adherence = String(body.adherence || '').trim();
    if (!medicines) throw new AiError('No medicines to analyse.', 'server', 400);
    return [
      'Analyse this medicine / supplement schedule honestly and in depth.',
      `Schedule:\n${medicines.slice(0, 3000)}`,
      adherence ? `Adherence:\n${adherence.slice(0, 1500)}` : '',
      'Cover: what each medicine is typically used for, why the before/after-food timing matters for it, common timing mistakes in this schedule, well-known food or supplement interactions and duplication, what adherence patterns suggest, and what to ask the doctor or pharmacist. Never change doses.',
      'Return strict JSON only: {"summary": string (2-3 sentences), "insights": string[] (4-7 specific points, one sentence each), "warnings": string[] (0-4 red flags in plain language, empty array when none), "scheduleTips": string[] (2-4 practical timing tips), "disclaimer": string}.',
    ]
      .filter(Boolean)
      .join('\n');
  },
  parse(parsed) {
    if (!parsed) throw new AiError('Could not analyse the medicines.', 'parse', 502);
    return {
      summary: textOf(parsed.summary, 600),
      insights: arrOf(parsed.insights),
      warnings: arrOf(parsed.warnings),
      scheduleTips: arrOf(parsed.scheduleTips),
      disclaimer: textOf(parsed.disclaimer, 300) || 'General education only — confirm with your doctor or pharmacist.',
    };
  },
};

export const SCRIPT_SPEC: JsonEndpointSpec<{ title: string; kind: string; voiceStyle: string; sections: Array<{ label: string; text: string; pauseAfterSec: number }>; text: string }> = {
  path: '/api/script/generate',
  system: 'You are a master motivational writer. Return only valid JSON.',
  maxTokens: 2400,
  schema: {
    type: 'object',
    properties: {
      title: str('Script title'),
      kind: str('The requested kind'),
      voiceStyle: str('e.g. "calm bedtime narrator"'),
      sections: { type: 'array', items: { type: 'object', properties: { label: str('Short section label'), text: str('60-140 words of spoken text') }, required: ['label', 'text'] }, description: '4-8 sections' },
    },
    required: ['title', 'sections'],
  },
  buildPrompt(body) {
    const title = String(body.title || '').trim();
    const kind = String(body.kind || 'motivation').trim();
    const brief = String(body.brief || '').trim();
    const name = String(body.name || 'friend').trim();
    return [
      `Write a powerful spoken script titled "${title || kind + ' script'}" of kind "${kind}" for ${name}.`,
      brief ? `What the user asked for: "${brief.slice(0, 500)}"` : '',
      'Rules: written to be READ ALOUD by a calm, deep male coach voice. Natural spoken English, short sentences, second person, no markdown, no stage directions in brackets, no emojis. Break it into 4-8 sections, each 60-140 words, with a short section label.',
      'Return strict JSON only: {"title": string, "kind": "' + kind + '", "voiceStyle": string (e.g. "calm bedtime narrator"), "sections": [{"label": string, "text": string}]}',
    ]
      .filter(Boolean)
      .join('\n');
  },
  parse(parsed, body) {
    const title = String(body.title || '').trim();
    const kind = String(body.kind || 'motivation').trim();
    if (!parsed || !Array.isArray(parsed.sections)) throw new AiError('Could not generate that script. Try again.', 'parse', 502);
    const sections = (parsed.sections as Json[])
      .map((s) => ({ label: textOf(s.label, 60), text: textOf(s.text, 1200), pauseAfterSec: 2 }))
      .filter((s) => s.text);
    if (!sections.length) throw new AiError('The script came back empty. Try again.', 'parse', 502);
    const text = sections.map((s) => (s.label ? `${s.label}: ` : '') + s.text).join('\n\n');
    return { title: textOf(parsed.title, 100) || title || 'Coach Script', kind, voiceStyle: textOf(parsed.voiceStyle, 80), sections, text };
  },
};

export const PLAN_DAY_SPEC: JsonEndpointSpec<{ items: Array<{ time: string; title: string; category: string; aiNote: string }> }> = {
  path: '/api/coach/plan-day',
  system: 'You are Core Coach planning a disciplined day. Return only valid JSON.',
  maxTokens: 900,
  schema: {
    type: 'object',
    properties: {
      items: { type: 'array', description: '4 to 9 schedule items, nothing during the sleep window', minItems: 4, maxItems: 9, items: { type: 'object', properties: { time: str('HH:MM 24h'), title: str('Short title'), category: { type: 'string', enum: PLAN_CATEGORIES }, aiNote: str('Coaching line, max 14 words') }, required: ['time', 'title', 'category'] } },
    },
    required: ['items'],
  },
  buildPrompt(body) {
    const name = String(body.name || 'friend').trim();
    return [
      `Plan today for ${name}.`,
      `Context:\n${String(body.snapshot || '').slice(0, 1800)}`,
      `Already scheduled:\n${String(body.existing || 'nothing').slice(0, 1200)}`,
      `Current local time: ${String(body.timeText || '').trim()}. The user sleeps from ${String(body.bedTime || '23:00')} to ${String(body.wakeTime || '06:00')} — NEVER plan anything during those hours; it is night, not exercise time.`,
      'Create a realistic schedule from now until bedtime using reminders. Avoid duplicates with what already exists. Each item needs a time, a short title, a category (Water, Breathing, Gym, Focus, Sleep, Stoic, Meal, Care, Room, Wake, Posture, Activity, General) and an aiNote coaching line (max 14 words) the coach will say at that moment. No item later than bedtime.',
      'Return strict JSON only: {"items": [{"time": "HH:MM 24h", "title": string, "category": string, "aiNote": string}]} — 4 to 9 items.',
    ].join('\n');
  },
  parse(parsed, body) {
    const items = Array.isArray(parsed?.items) ? (parsed.items as Json[]) : [];
    const nowMin = Number(body.nowMinutes || 0);
    // v5.2: hard sleep-window guard — a plan item during the user's night is dropped, whatever the model said.
    const bedMin = parseHmLocal(String(body.bedTime || '23:00'), 23 * 60);
    const wakeMin = parseHmLocal(String(body.wakeTime || '06:00'), 6 * 60);
    const inSleep = (min: number) => (bedMin > wakeMin ? min >= bedMin || min < wakeMin : min >= bedMin && min < wakeMin);
    const plan = items
      .map((it) => {
        const time = /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(it.time)) ? String(it.time).padStart(5, '0') : '';
        const [h, m] = time ? time.split(':').map(Number) : [NaN, NaN];
        const minutes = Number.isFinite(h) ? h * 60 + m : -1;
        const category = String(it.category || 'General');
        const sleepSafe = minutes < 0 || !inSleep(minutes) || category === 'Sleep';
        return {
          time,
          title: textOf(it.title, 80),
          category: PLAN_CATEGORIES.includes(category) ? category : 'General',
          aiNote: textOf(it.aiNote, 120),
          valid: Boolean(time && minutes >= nowMin && it.title && sleepSafe),
        };
      })
      .filter((p) => p.valid)
      .sort((a, b) => a.time.localeCompare(b.time))
      .slice(0, 9)
      .map(({ valid: _valid, ...rest }) => rest);
    return { items: plan };
  },
};

export const QUIT_REVIEW_SPEC: JsonEndpointSpec<{ summary: string; riskTimes: string[]; advice: string[]; protocol: string[]; commitment: string }> = {
  path: '/api/coach/quit-review',
  system: 'You are Core Coach, an addiction-recovery mentor. Return only valid JSON.',
  maxTokens: 700,
  schema: {
    type: 'object',
    properties: {
      summary: str('2 sentences'),
      riskTimes: strArray('e.g. "23:00–01:00"'),
      advice: strArray('3-5 specific lines'),
      protocol: strArray('4-6 short imperative steps to follow when an urge hits'),
      commitment: str('A daily "I will not … because …" sentence in the user\'s voice'),
    },
    required: ['summary', 'riskTimes', 'advice', 'protocol', 'commitment'],
  },
  buildPrompt(body) {
    return [
      'Review this quit / addiction progress as a firm, warm coach.',
      `Quit clocks & history:\n${String(body.summary || '').slice(0, 2500)}`,
      'Identify the risky hours and triggers, praise real progress, and design a concrete plan. Return strict JSON only: {"summary": string (2 sentences), "riskTimes": string[] (e.g. "23:00–01:00"), "advice": string[] (3-5 specific lines), "protocol": string[] (4-6 short imperative steps to follow when an urge hits), "commitment": string (a daily "I will not … because …" sentence in the user\'s voice)}.',
    ].join('\n');
  },
  parse(parsed) {
    if (!parsed) throw new AiError('Could not review that habit.', 'parse', 502);
    return {
      summary: textOf(parsed.summary, 500),
      riskTimes: arrOf(parsed.riskTimes, 240),
      advice: arrOf(parsed.advice, 240),
      protocol: arrOf(parsed.protocol, 240),
      commitment: textOf(parsed.commitment, 200),
    };
  },
};

export const PHONE_REVIEW_SPEC: JsonEndpointSpec<{ summary: string; worstApps: string[]; advice: string[] }> = {
  path: '/api/coach/phone-review',
  system: 'You are Core Coach reviewing screen time. Return only valid JSON.',
  maxTokens: 400,
  schema: {
    type: 'object',
    properties: { summary: str('2 sentences'), worstApps: strArray('0-3 app names'), advice: strArray('2-4 practical lines') },
    required: ['summary', 'worstApps', 'advice'],
  },
  buildPrompt(body) {
    return [
      'Review this phone usage report as a discipline coach.',
      `Report:\n${String(body.report || '').slice(0, 1800)}`,
      'Return strict JSON only: {"summary": string (2 sentences), "worstApps": string[] (0-3 app names), "advice": string[] (2-4 practical lines)}.',
    ].join('\n');
  },
  parse(parsed) {
    return { summary: textOf(parsed?.summary, 500), worstApps: arrOf(parsed?.worstApps, 240), advice: arrOf(parsed?.advice, 240) };
  },
};

export const LINES_BATCH_SPEC: JsonEndpointSpec<{ lines: Record<string, string> }> = {
  path: '/api/coach/lines-batch',
  system: "You are Core Coach writing tomorrow's spoken nudges in one go. Return only valid JSON.",
  maxTokens: 1300,
  // The object keys are request line keys ("date|reminderId") — too free-form for an enforced
  // schema, so the server asks for plain strict JSON (schemaFor → null) and the prompt carries the keys.
  schema: {},
  buildPrompt(body) {
    const keys = Array.isArray(body.keys) ? (body.keys as string[]).map((k) => String(k)).slice(0, 12) : [];
    if (!keys.length) throw new AiError('Nothing to generate.', 'server', 400);
    return [
      `Write fresh spoken coaching lines for ${String(body.name || 'friend')} for tomorrow's schedule. Time: ${String(body.timeText || '')}. Weather: ${String(body.weather || 'unknown')}.`,
      `Today snapshot: ${String(body.snapshot || '').slice(0, 900)}`,
      'Return strict JSON only: an object whose keys are exactly the request keys below and whose values are 1-2 spoken sentences (max 32 words), each tailored to that moment, no markdown.',
      `Request keys: ${JSON.stringify(keys)}`,
      `Moment hints: ${String(body.hints || '{}').slice(0, 1500)}`,
    ].join('\n');
  },
  schemaFor(): Record<string, unknown> | null {
    return null;
  },
  parse(parsed, body) {
    const keys = Array.isArray(body.keys) ? (body.keys as unknown[]).map((k) => String(k)).slice(0, 12) : [];
    const lines: Record<string, string> = {};
    keys.forEach((k) => {
      const v = textOf(parsed?.[k], 220);
      if (v && !/^\s*\{/.test(v)) lines[k] = v;
    });
    return { lines };
  },
};

export const INITIATIVE_SPEC: JsonEndpointSpec<{ action: InitiativeAction; text: string; question: string; reminder: { title: string; time: string; category: string } | null }> = {
  path: '/api/coach/initiative',
  system: 'You are Core Coach deciding your next move. Return only valid JSON.',
  maxTokens: 260,
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: INITIATIVE_ACTIONS },
      text: str('The spoken line for speak, max 35 words, plain text, empty otherwise'),
      question: str('Optional short check-in question for ask'),
      reminder: { type: 'object', properties: { title: str('Short title'), time: str('HH:MM 24h'), category: { type: 'string', enum: PLAN_CATEGORIES } }, required: ['title', 'time', 'category'] },
    },
    required: ['action'],
  },
  buildPrompt(body) {
    const name = String(body.name || 'friend').trim();
    return [
      `You are the always-on discipline coach inside the Core app. It is check-in time for ${name} (the app checks in every ${Math.round(Number(body.intervalMinutes) || 60)} minutes while it is open).`,
      `Local time: ${String(body.timeText || '')}.`,
      `Live snapshot:\n${String(body.snapshot || '').slice(0, 1600)}`,
      memoryLine(body.memory),
      toneLine(body.tone),
      `Coach decides next. Rules: "speak" = one short out-loud nudge when something is clearly off track; "ask" = open the "what are you doing right now?" card when the activity is unknown or vague; "remind" = create ONE concrete reminder only when something specific and time-sensitive is still unscheduled (max 1 a day, never a duplicate of what exists); "none" = stay quiet when the day is on track or the user is focused. Prefer none or speak over ask unless you truly do not know what they are doing.`,
      'Return strict JSON only: {"action": "speak"|"ask"|"remind"|"none", "text": string (the spoken line for speak, max 35 words, plain text, empty otherwise), "question": string (optional short check-in question for ask), "reminder": {"title": string, "time": "HH:MM 24h", "category": string}}.',
    ]
      .filter(Boolean)
      .join('\n');
  },
  parse(parsed) {
    if (!parsed) throw new AiError('The coach had nothing to say.', 'parse', 502);
    const action = initiativeAction(parsed.action);
    const rawReminder = (parsed.reminder && typeof parsed.reminder === 'object' ? parsed.reminder : null) as Json | null;
    const time = rawReminder ? toHhmmText(rawReminder.time) : '';
    const category = rawReminder ? String(rawReminder.category || '') : '';
    const reminder = rawReminder && time && PLAN_CATEGORIES.includes(category) ? { title: textOf(rawReminder.title, 80) || 'Coach reminder', time, category } : null;
    return {
      action,
      text: action === 'speak' ? textOf(parsed.text, 240) || 'Eyes up. Back to the plan.' : '',
      question: action === 'ask' ? textOf(parsed.question, 120) : '',
      reminder,
    };
  },
};

export const WEEKLY_REVIEW_SPEC: JsonEndpointSpec<{ title: string; summary: string; wins: string[]; misses: string[]; plan: string[]; score: number }> = {
  path: '/api/coach/weekly-review',
  system: 'You are Core Coach writing a weekly review. Return only valid JSON.',
  maxTokens: 800,
  schema: {
    type: 'object',
    properties: {
      title: str('Max 8 words'),
      summary: str('3-5 honest sentences spoken to the user in second person, plain text, no flattery'),
      wins: strArray('2-4 short lines'),
      misses: strArray('2-4 short lines, blame-free'),
      plan: strArray('3-5 concrete actions for next week, one line each'),
      score: numSchema('0-100'),
    },
    required: ['title', 'summary', 'wins', 'misses', 'plan', 'score'],
  },
  buildPrompt(body) {
    const name = String(body.name || 'friend').trim();
    return [
      `Write the weekly review for ${name} as Core Coach, a grounded male mentor.`,
      toneLine(body.tone),
      memoryLine(body.memory),
      `Week in numbers:\n${String(body.assessment || '').slice(0, 2400)}`,
      String(body.context || '').trim() ? `Extra context:\n${String(body.context).slice(0, 900)}` : '',
      'Return strict JSON only: {"title": string (max 8 words), "summary": string (3-5 honest sentences spoken to the user in second person, plain text, no flattery), "wins": string[] (2-4 short lines), "misses": string[] (2-4 short lines, blame-free), "plan": string[] (3-5 concrete actions for next week, one line each), "score": number 0-100}.',
    ]
      .filter(Boolean)
      .join('\n');
  },
  parse(parsed) {
    if (!parsed || !textOf(parsed.summary)) throw new AiError('The weekly review came back empty.', 'parse', 502);
    return {
      title: textOf(parsed.title, 80) || 'Weekly review',
      summary: textOf(parsed.summary, 900),
      wins: listOf(parsed.wins, 5, 200),
      misses: listOf(parsed.misses, 5, 200),
      plan: listOf(parsed.plan, 6, 220),
      score: Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0))),
    };
  },
};

export const WORKOUT_PLAN_SPEC: JsonEndpointSpec<{ days: Json; notes: string }> = {
  path: '/api/workout/plan',
  system: 'You are Core Coach, a careful strength coach. Return only valid JSON.',
  maxTokens: 800,
  schema: {
    type: 'object',
    properties: {
      days: { type: 'object', description: 'Keys "0" to "6" (0 = Sunday); rest days left out', additionalProperties: { type: 'object', properties: { title: str('Session title'), exerciseIds: { type: 'array', items: { type: 'string' }, description: 'Ids from the catalogue' }, sets: numSchema('Sets'), reps: numSchema('Reps') }, required: ['title', 'exerciseIds'] } },
      notes: str('Two sentences of guidance'),
    },
    required: ['days'],
  },
  buildPrompt(body) {
    const goal = PLAN_GOALS.includes(String(body.goal)) ? String(body.goal) : 'strength';
    const level = PLAN_LEVELS.includes(String(body.level)) ? String(body.level) : 'beginner';
    return [
      `Design a 7-day workout plan for ${String(body.name || 'the user')}. Goal: ${goal}. Level: ${level}.`,
      `Minutes available per session: ${Math.round(Number(body.minutes) || 30)}. Rest days wanted: ${Math.round(Number(body.restDays) || 2)}.`,
      `Constraints / notes: ${String(body.notes || 'none').slice(0, 400)}`,
      `Exercises the app can run (use these ids exactly):\n${String(body.catalog || '').slice(0, 1800)}`,
      'Return strict JSON only: {"days": {"1": {"title": string, "exerciseIds": string[], "sets": number, "reps": number}}, "notes": string}. Keys are "0" to "6" (0 = Sunday); leave rest days out. 3 to 5 training days, balanced across Upper / Lower / Core / Cardio, realistic for the level. notes = two sentences of guidance.',
    ].join('\n');
  },
  parse(parsed) {
    const days = parsed && parsed.days && typeof parsed.days === 'object' ? (parsed.days as Json) : {};
    if (!Object.keys(days).length) throw new AiError('No usable plan came back.', 'parse', 502);
    return { days, notes: textOf(parsed?.notes, 400) };
  },
};

export const GOAL_BREAKDOWN_SPEC: JsonEndpointSpec<{ tasks: string[] }> = {
  path: '/api/goal/breakdown',
  system: 'You are Core Coach planning next steps. Return only valid JSON.',
  maxTokens: 400,
  schema: {
    type: 'object',
    properties: { tasks: strArray('4 to 8 short imperative tasks, each starting with a verb, max 12 words, ordered first to last') },
    required: ['tasks'],
  },
  buildPrompt(body) {
    return [
      `Break this goal into concrete doable tasks for ${String(body.name || 'the user')}.`,
      `Goal: "${String(body.goalTitle || '').slice(0, 160)}" — ${Number(body.current) || 0}/${Number(body.target) || '?'} ${String(body.unit || '')}, deadline ${String(body.deadline || 'none')}.`,
      `Notes: ${String(body.notes || 'none').slice(0, 400)}`,
      'Return strict JSON only: {"tasks": string[]} — 4 to 8 short imperative tasks, each starting with a verb, max 12 words, ordered first to last.',
    ].join('\n');
  },
  parse(parsed) {
    const tasks = listOf(parsed?.tasks, 8, 140);
    if (!tasks.length) throw new AiError('No tasks came back for that goal.', 'parse', 502);
    return { tasks };
  },
};

/** Every JSON endpoint by path. The server registers one route per entry. */
// ---- v9: Reading Studio + coach autopilot ----

export interface ChapterGuide {
  title: string;
  summary: string;
  keyPoints: string[];
  actions: string[];
  questions: string[];
}

export const CHAPTER_GUIDE_SPEC: JsonEndpointSpec<ChapterGuide> = {
  path: '/api/books/guide',
  system: 'You are a thoughtful reading coach writing an in-depth chapter guide. Return only valid JSON.',
  maxTokens: 1100,
  schema: {
    type: 'object',
    properties: {
      title: str('Chapter title as printed'),
      summary: str('4-7 sentences: what the chapter argues and how it connects to the previous ideas'),
      keyPoints: strArray('4-7 key ideas, one line each, specific to this text'),
      actions: strArray('2-4 practical exercises or ways to apply the chapter'),
      questions: strArray('3-5 reflective questions for the reader'),
    },
    required: ['title', 'summary', 'keyPoints', 'actions', 'questions'],
  },
  buildPrompt(body) {
    const title = String(body.title || '').trim();
    const chapter = String(body.chapter || '').trim();
    const text = String(body.text || '').trim();
    if (!text) throw new AiError('No chapter text to guide.', 'server', 400);
    return [
      `Book: "${title}". Chapter: "${chapter}".`,
      `Chapter text:\n${text.slice(0, 9000)}`,
      'Write an in-depth guide to THIS chapter (quote or refer to its actual ideas — never generic advice).',
      'Return strict JSON only: {"title": string, "summary": string (4-7 sentences), "keyPoints": string[] (4-7), "actions": string[] (2-4), "questions": string[] (3-5)}.',
    ].join('\n');
  },
  parse(parsed) {
    if (!parsed || (!textOf(parsed.summary) && !Array.isArray(parsed.keyPoints))) throw new AiError('The guide came back empty.', 'parse', 502);
    return {
      title: textOf(parsed.title, 120),
      summary: textOf(parsed.summary, 1600),
      keyPoints: listOf(parsed.keyPoints, 8, 260),
      actions: listOf(parsed.actions, 5, 260),
      questions: listOf(parsed.questions, 6, 220),
    };
  },
};

export const BOOK_ASK_SPEC: JsonEndpointSpec<{ answer: string; citations: string[] }> = {
  path: '/api/books/ask',
  system: 'You are a reading companion answering questions about a specific book from its text. Return only valid JSON.',
  maxTokens: 700,
  schema: {
    type: 'object',
    properties: { answer: str('3-6 sentences, grounded in the text'), citations: strArray('1-3 short verbatim phrases from the text that support the answer') },
    required: ['answer'],
  },
  buildPrompt(body) {
    const question = String(body.question || '').trim();
    if (!question) throw new AiError('No question asked.', 'server', 400);
    return [
      `Book: "${String(body.title || '').trim()}".`,
      `Text available (pages / chapter):\n${String(body.text || '').trim().slice(0, 9000)}`,
      `Reader's question: ${question.slice(0, 400)}`,
      'Answer from the text above. If the text does not contain the answer, say so plainly and answer from general knowledge of the book, marking it as such. Return strict JSON only: {"answer": string, "citations": string[]}.',
    ].join('\n');
  },
  parse(parsed) {
    if (!parsed || !textOf(parsed.answer)) throw new AiError('No answer came back.', 'parse', 502);
    return { answer: textOf(parsed.answer, 1400), citations: listOf(parsed.citations, 3, 160) };
  },
};

/** One call writes fresh lines for every rule the autopilot fired this round (cheap: one request). */
export const AUTOPILOT_SPEC: JsonEndpointSpec<{ lines: Record<string, string> }> = {
  path: '/api/coach/autopilot',
  system: 'You are Core Coach speaking in your own voice, unprompted, about something you noticed in the user’s day. Return only valid JSON.',
  maxTokens: 500,
  schema: {},
  buildPrompt(body) {
    const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    if (!items.length) throw new AiError('Nothing to say.', 'server', 400);
    return [
      `You are the discipline coach inside the Core app. It is ${String(body.timeText || '')} for ${String(body.name || 'friend')}. You checked the app on your own and noticed the things below.`,
      'Rewrite each draft as ONE short spoken line (max 32 words), second person, specific, warm but firm, no markdown. Keep the key fact (time, number, weather).',
      `Noticed: ${JSON.stringify(items.map((i) => ({ id: i.id, draft: i.line, why: i.why }))).slice(0, 1800)}`,
      'Return strict JSON only: an object { "<id>": "<spoken line>" } with every id.',
    ].join('\n');
  },
  schemaFor() {
    return null;
  },
  parse(parsed) {
    const lines: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      const t = textOf(v, 240);
      if (t && !/^\s*\{/.test(t)) lines[k] = t;
    }
    if (!Object.keys(lines).length) throw new AiError('No lines came back.', 'parse', 502);
    return { lines };
  },
};

export const JSON_ENDPOINTS: Record<string, JsonEndpointSpec<unknown>> = {
  [CHECKIN_SPEC.path]: CHECKIN_SPEC,
  [MEDICINE_SPEC.path]: MEDICINE_SPEC,
  [SCRIPT_SPEC.path]: SCRIPT_SPEC,
  [PLAN_DAY_SPEC.path]: PLAN_DAY_SPEC,
  [QUIT_REVIEW_SPEC.path]: QUIT_REVIEW_SPEC,
  [PHONE_REVIEW_SPEC.path]: PHONE_REVIEW_SPEC,
  [LINES_BATCH_SPEC.path]: LINES_BATCH_SPEC,
  [INITIATIVE_SPEC.path]: INITIATIVE_SPEC,
  [WEEKLY_REVIEW_SPEC.path]: WEEKLY_REVIEW_SPEC,
  [WORKOUT_PLAN_SPEC.path]: WORKOUT_PLAN_SPEC,
  [GOAL_BREAKDOWN_SPEC.path]: GOAL_BREAKDOWN_SPEC,
  [CHAPTER_GUIDE_SPEC.path]: CHAPTER_GUIDE_SPEC,
  [BOOK_ASK_SPEC.path]: BOOK_ASK_SPEC,
  [AUTOPILOT_SPEC.path]: AUTOPILOT_SPEC,
};

/** True when `path` is served by a spec in this module. */
export function isJsonEndpoint(path: string): boolean {
  return Object.prototype.hasOwnProperty.call(JSON_ENDPOINTS, path);
}

/**
 * The JSON schema to enforce for a request, or null when the endpoint's shape is too free-form for
 * an enforced schema (the prompt then asks for strict JSON and the parser extracts it).
 */
export function schemaFor(spec: JsonEndpointSpec<unknown>, body: Json): Record<string, unknown> | null {
  if (spec.schemaFor) return spec.schemaFor(body);
  return Object.keys(spec.schema).length ? spec.schema : null;
}
