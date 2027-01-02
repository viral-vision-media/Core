import { CHALLENGE_TEMPLATES } from '../utils/challengeEngine';
// Agent tool definitions shared by the Express server (server.ts), the in-app gateway
// (src/services/ai.ts) and the Gemini Live coach (toLiveFunctionDeclarations below). The list is
// kept in sync with the action executor (src/services/agentExecutor.ts) by
// tests/v6-agent-tools.test.ts: every tool here must have a handler there and vice versa.

export interface AgentToolParam {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  items?: { type: string };
  required?: boolean;
}

export interface AgentToolDef {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, AgentToolParam>;
    required: string[];
  };
}

const NUM_WEEKDAYS = '0=Sun … 6=Sat';

/** Compact, token-cheap parameter digests used in the system prompt. */
const PARAM_HINTS: Record<string, string> = {
  amountMl: 'number ml',
  title: 'string',
  category: 'string',
  type: 'string',
  target: 'number',
  unit: 'string',
  titleMatch: 'string (keywords of existing title)',
  completed: 'boolean',
  priority: 'High|Medium|Low',
  delta: 'number',
  mood: '1-5',
  energy: '1-5',
  hours: 'number',
  quality: '1-5',
  minutes: 'number',
  workoutType: 'string',
  time: 'HH:MM 24h',
  intervalMinutes: 'number (0 = once a day)',
  repeatDays: 'number[] weekdays (' + NUM_WEEKDAYS + '), omit = every day',
  oneOffDate: 'YYYY-MM-DD',
  aiNote: 'string — one coaching sentence to say with it',
  description: 'string',
  calories: 'number kcal',
  proteinGrams: 'number g',
  carbsGrams: 'number g',
  fatGrams: 'number g',
  item: 'string',
  done: 'boolean',
  pages: 'number',
  bookTitle: 'string',
  label: 'string',
  hardUnlock: 'boolean',
  period: 'Morning|Evening',
  lesson: 'string',
  gratitude: 'string',
  note: 'string',
  tab: 'string page id',
  habitMatch: 'string',
  outcome: 'defeated|reset',
  action: 'open_mission|out_of_bed|in_bed',
  amount: 'number',
  wins: 'string[] up to 3',
  wins_count: 'number',
  // v2
  goal: 'waterMl|sleepHours|focusMinutes|workoutMinutes|calories|proteinGrams|screenTimeHours|pages|skillMinutes|dailyBudget',
  value: 'number',
  taskTitle: 'string',
  name: 'string',
  dose: 'string, e.g. "1 tablet (500 mg)"',
  times: 'string[] HH:MM doses per day',
  foodTiming: 'before|after|with|any (food)',
  foodOffsetMinutes: 'number minutes before/after food (default 30)',
  purpose: 'string why it is taken',
  stock: 'number units left',
  notes: 'string',
  status: 'taken|skipped',
  date: 'YYYY-MM-DD (default today)',
  activity: 'string what the user is doing right now',
  verdict: 'good|neutral|bad|unclear',
  prompt: 'string optional custom question',
  scope: 'workout (gym)|cardio|yoga|meditation|focus|sleep|general',
  trackName: 'string (match an uploaded track name)',
  procedural: 'epic|beast|champion (gym) · hustle|cardio (cardio) · yoga|calm (yoga, meditation) · motivation (anywhere) · focus · sleep',
  kind: 'motivation|morning|night|bedtime|workout|meditation|breathing|habit|custom',
  text: 'string — the full script text',
  sections: 'array of {label, text}',
  voiceStyle: 'string e.g. "calm bedtime narrator"',
  style: 'calm|energetic|stern',
  exercise: 'string exercise name',
  sets: 'number',
  reps: 'number',
  pattern: 'string breathing pattern name',
  cycles: 'number',
  weightKg: 'number kg',
  waistCm: 'number',
  chestCm: 'number',
  armsCm: 'number',
  place: 'set_place_mode: Home|Gym|Office|School|Outside|Other · schedule / im_away: anywhere|home|gym|office|school (things that need home cannot be done while out)',
  appName: 'string app name',
  minutesPerDay: 'number',
  protocol: 'string[] urge-protocol steps',
  dailyLimitMinutes: 'number allowed minutes/day for a digital habit',
  commitment: 'string daily "I will not … because …" sentence',
  recoveryPlan: 'string what to do in the first 24h after a slip',
  steps: 'number',
  nudgeMinutes: '0 (off) | 60 | 120 | 180',
  weekdays: 'number[] (' + NUM_WEEKDAYS + '), omit = every day',
  enabled: 'boolean',
  bedtime: 'HH:MM 24h',
  // v3
  fact: 'string — one clear sentence about the user',
  factMatch: 'string (keywords of the fact to forget)',
  pagesRead: 'number of pages just read',
  currentPage: 'number — page now reached',
  totalPages: 'number — total pages in the book',
  author: 'string — book author',
  why: 'string — the personal oath read during cravings',
  replacement: 'string — the immediate replacement behavior',
  dailyCost: 'number — money saved per clean day',
  benefit: 'string — what it helps with',
  timing: 'Morning|Afternoon|Evening|Anytime',
  volume: 'number 0-1 (0.35 = 35%)',
  theme: 'dark|light',
  days: 'number of days between shampoo washes',
  rule: 'string the promise, e.g. "No sugar after 8pm"',
  penalty: 'string the consequence if broken',
  match: 'string (keywords of an existing title/rule/item)',
  result: 'kept|broke',
  requirementType: 'streak|cleanDays|score|checkins',
  requirementValue: 'number needed to unlock',
  subject: 'string — the habit / quit clock it refers to (optional)',
  start: 'HH:MM 24h',
  end: 'HH:MM 24h',
  targetHours: 'number hours of fast',
  level: 'relaxed|normal|hard|extreme',
  planGoal: 'strength|fatloss|flexibility|endurance',
  planLevel: 'beginner|intermediate|advanced',
  // v6.1
  query: 'string — words to search for everywhere',
  range: 'today|week|month',
  goalMatch: 'string (keywords of an existing goal title)',
  bookMatch: 'string (keywords of a book title)',
  labelMatch: 'string (keywords of an alarm label)',
  milestoneMatch: 'string (keywords of a milestone title)',
  stepMatch: 'string (keywords of a routine step title)',
  // ---- v8 ----
  eventMatch: 'string (keywords of the schedule event title)',
  endTime: 'HH:MM 24h (omit = the default length of the type)',
  fixed: 'boolean — true = never move it (a meeting); omit = the coach may move it',
  alarm: 'boolean — ring like an alarm at the start time',
  from: 'HH:MM 24h — start of the time away',
  to: 'HH:MM 24h — end of the time away',
  reason: 'string (one or two words: "outside", "meeting", "at the gym")',
  anchor: 'wake|bed|custom — what the routine clock follows',
  startTime: 'HH:MM 24h — fixed start for anchor=custom',
  wakeTime: 'HH:MM 24h',
  offsetMinutes: 'number — minutes after the routine anchor when the step starts (omit = follow the previous step)',
  stepIds: 'string[] — skincare step ids or titles to log',
  skinPeriod: 'AM|PM',
  exerciseMatch: 'string (keywords of an exercise name)',
  feltRating: '1-5 how it felt',
  rating: '1-10 day rating',
  win: 'string — the day\'s main win',
  step: 'number — counter step size',
  // v6 — editing, reading and navigation
  newTitle: 'string new title (replaces the old one)',
  dueDate: 'YYYY-MM-DD, or "today" / "tomorrow" / "next monday" / a weekday name',
  mealMatch: 'string (keywords of the meal description; omit = most recent meal today)',
  current: 'number new current progress',
  includeCompleted: 'boolean (default false)',
  limit: 'number max items (default 20)',
  includeDoneToday: 'boolean (default true)',
  onlyEnabled: 'boolean (default false)',
  page: 'string page name in plain words, e.g. "my tasks", "gym", "medicines"',
  modal: 'checkin|panic|alarm_test',
};

function tool(
  name: string,
  description: string,
  params: Record<string, string>,
  required: string[] = []
): AgentToolDef {
  const properties: Record<string, AgentToolParam> = {};
  for (const [key, type] of Object.entries(params)) {
    properties[key] = { type: type as AgentToolParam['type'] };
    const hint = PARAM_HINTS[key];
    if (hint) properties[key].description = hint;
  }
  return { type: 'function', name, description, parameters: { type: 'object', properties, required } };
}

function enumTool(
  name: string,
  description: string,
  params: Record<string, string>,
  enums: Record<string, string[]>,
  required: string[] = []
): AgentToolDef {
  const def = tool(name, description, params, required);
  for (const [key, values] of Object.entries(enums)) {
    if (def.parameters.properties[key]) def.parameters.properties[key].enum = values;
  }
  return def;
}

const S = 'string';
const N = 'number';
const B = 'boolean';
const A = 'array';

export const AGENT_TOOLS: AgentToolDef[] = [
  tool('log_water', 'Add water intake in millilitres for today (e.g. 250 for a glass). Hard safety cap 6000 ml/day. Optional `at` (HH:MM) back-fills a drink at that time — "I drank water at 12".', { amountMl: N, at: S }, ['amountMl']),
  enumTool('add_habit', 'Create a new habit. frequency: daily (default) = every day; weekly / monthly = target times per week / month.', { title: S, category: S, type: S, target: N, unit: S, frequency: S }, { category: ['Health', 'Mind', 'Work', 'Growth'], frequency: ['daily', 'weekly', 'monthly'] }, ['title', 'category']),
  enumTool('set_habit_frequency', 'Change how often an existing habit is due (daily / weekly / monthly = times per period).', { titleMatch: S, frequency: S, target: N }, { frequency: ['daily', 'weekly', 'monthly'] }, ['titleMatch', 'frequency']),
  tool('toggle_habit', 'Mark an existing habit completed or incomplete for today by matching its title.', { titleMatch: S, completed: B }, ['titleMatch', 'completed']),
  tool('add_task', 'Create a new to-do task (due today unless a date is given).', { title: S, priority: S, category: S, dueDate: S }, ['title']),
  tool('make_todo_list', 'Create several to-do tasks in one call (e.g. the user lists their day). `items` is a JSON array of strings; priority and due date optional.', { items: A, priority: S, dueDate: S }, ['items']),
  tool('build_routine', 'Create a Morning or Evening routine from a list of steps (each "title:minutes"). E.g. the user says their morning flow in one sentence.', { period: S, steps: A }, ['period', 'steps']),
  tool('motivate_me', 'Hit the user with one hard-hitting motivational quote picked for this exact moment (state why it applies now in one clause first).', { focus: S }, []),
  tool('complete_task', 'Mark a task as completed by matching its title.', { titleMatch: S }, ['titleMatch']),
  tool('add_counter', 'Create a custom counter or clean-streak tracker.', { title: S, unit: S, step: N, goal: N, type: S }, ['title']),
  tool('update_counter', 'Increment or decrement an existing counter by a delta amount.', { titleMatch: S, delta: N }, ['titleMatch', 'delta']),
  tool('log_mood_energy', 'Log today mood and/or energy on a 1 to 5 scale.', { mood: N, energy: N }),
  tool('log_sleep', 'Log sleep hours and optional quality (1-5) for today.', { hours: N, quality: N }, ['hours']),
  tool('log_workout', 'Log workout/exercise minutes and activity type for today.', { minutes: N, workoutType: S }, ['minutes']),
  tool('log_screen_time', 'Set today phone screen time in hours.', { hours: N }, ['hours']),
  tool('log_steps', 'Log today step count (DailyMetrics.steps).', { steps: N }, ['steps']),
  enumTool('add_reminder', 'Create a reminder. frequency: daily (default), weekly (use repeatDays), monthly (use dayOfMonth 1-28) or once (use oneOffDate). Give a short aiNote coaching line to say with it.', { title: S, time: S, category: S, intervalMinutes: N, repeatDays: A, oneOffDate: S, dayOfMonth: N, frequency: S, aiNote: S }, { category: ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Medicine', 'Activity', 'General'], frequency: ['daily', 'weekly', 'monthly', 'once'] }, ['title', 'category']),
  tool('log_reminder_done', 'Mark a reminder as done (or skipped) for today by matching its title — use when the user says they already did it.', { titleMatch: S, status: S }, ['titleMatch']),
  enumTool('review_missed', 'List what the user missed — reminders not done and habits not completed — for today, this week or this month. Always answer with the returned summary.', { range: S }, { range: ['today', 'week', 'month'] }, ['range']),
  tool('remove_habit', 'Delete an existing daily habit by matching its title.', { titleMatch: S }, ['titleMatch']),
  tool('remove_task', 'Delete an existing to-do task by matching its title.', { titleMatch: S }, ['titleMatch']),
  tool('remove_reminder', 'Delete an existing reminder by matching its title.', { titleMatch: S }, ['titleMatch']),
  tool('log_meal', 'Log a meal (Breakfast, Lunch, Dinner or Snack) eaten today with calories and macros.', { type: S, description: S, calories: N, proteinGrams: N, carbsGrams: N, fatGrams: N }, ['type', 'description']),
  tool('log_care', 'Check off daily hygiene, oral/face care & room environment (bath, skincareAm, makeBed, openWindows, cleanRoom, brushAm, brushEve, brushNight, faceWashAm, …).', { item: S, done: B }, ['item']),
  tool('log_shampoo', 'Log a hair wash / shampoo session today.', { date: S }),
  tool('log_book_pages', 'Log pages read today in a book (or create a new book if none exists).', { pages: N, bookTitle: S }, ['pages']),
  // v9 — the coach reads the whole app and acts on its own
  tool('get_forecast', "Today's weather forecast for the user's location: when it will rain, when the sun is out, and the shower advice (warm / hot / cold water). Use it for any weather, rain, shower or going-outside question.", {}),
  tool('read_book_pages', 'Read the text of photographed book pages so you can explain, quiz or guide the user through them.', { bookMatch: S, fromPage: N, toPage: N }, ['bookMatch']),
  enumTool('book_command', 'Ask the Reading Studio to run something on a book: analyze a photographed page (AI reads the image), write the in-depth guide for a chapter, or open the book.', { action: S, bookMatch: S, page: N, chapterIdx: N }, { action: ['analyze', 'guide', 'open'] }, ['action']),
  tool('add_custom_alarm', 'Create an additional custom alarm at a 24-hour HH:MM time with a clear label.', { time: S, label: S, hardUnlock: B }, ['time', 'label']),
  tool('set_alarm', 'Update the morning wake-up hard alarm time, label, or enabled status.', { time: S, enabled: B, label: S }),
  tool('add_routine_step', 'Add a new step to the Morning or Evening daily routine.', { period: S, title: S, minutes: N }, ['period', 'title']),
  tool('add_journal', 'Add a daily journal reflection entry.', { win: S, lesson: S, gratitude: S, note: S, mood: N }),
  enumTool('navigate_tab', 'Open a specific page in the Core app.', { tab: S }, { tab: ['today', 'habits', 'counters', 'tasks', 'routines', 'goals', 'water', 'breathing', 'gym', 'sleep', 'meals', 'timers', 'reminders', 'ai', 'charts', 'focus', 'journal', 'journey', 'discipline', 'quit', 'settings', 'medicines', 'music', 'scripts', 'books'] }, ['tab']),
  tool('log_quit_craving', 'Log defeating a craving or resetting a quit addiction clock (Smoking, Nail Biting, TV, Bad Scroll, …).', { habitMatch: S, outcome: S }, ['habitMatch', 'outcome']),
  tool('log_booster', 'Mark a natural health booster as taken (Garlic, ginger, lemon water, Turmeric, Almonds, Green tea, Honey, Sunlight).', { titleMatch: S, done: B }, ['titleMatch']),
  tool('log_bed_escape', 'Bed-Loop Breaker: open_mission (60s escape), out_of_bed (+1 win) or in_bed.', { action: S }, ['action']),
  tool('log_expense', 'Log a daily expense entry for spending discipline.', { amount: N, label: S, category: S }, ['amount', 'label']),
  tool('toggle_no_spend', 'Toggle today as a No-Spend discipline day.', {}),
  tool('lock_morning_contract', 'Lock in up to 3 non-negotiable Must-Win goals for today.', { wins: A }, ['wins']),
  tool('open_panic_reset', 'Immediately open the 90-second emergency Panic Reset urge shield.', {}),
  tool('set_goal', 'Change a daily goal (water, sleep, focus, workout, calories, protein, screen time, pages, skill minutes, budget).', { goal: S, value: N }, ['goal', 'value']),
  tool('set_bedtime', "Change the user's bedtime (start of the sleep window), e.g. 'set my bedtime to 11'.", { time: S }, ['time']),
  tool('log_focus', 'Log focused work minutes for today.', { minutes: N, taskTitle: S }, ['minutes']),
  tool('add_medicine', 'Add a medicine / supplement schedule: name, dose, dose times per day, before/after/with food, purpose, stock.', { name: S, dose: S, times: A, foodTiming: S, foodOffsetMinutes: N, purpose: S, stock: N, notes: S, weekdays: A }, ['name', 'dose', 'times']),
  tool('log_medicine', 'Mark a dose as taken or skipped (default: the next due dose today).', { nameMatch: S, time: S, status: S, date: S }, ['nameMatch']),
  tool('update_medicine', 'Update a medicine: times, food rule, stock, enabled, notes, end date.', { nameMatch: S, times: A, foodTiming: S, stock: N, enabled: B, notes: S, date: S }),
  tool('remove_medicine', 'Delete a medicine by matching its name.', { nameMatch: S }, ['nameMatch']),
  tool('log_activity', 'Save what the user says they are doing right now (used by the "what are you doing?" check-in).', { activity: S, verdict: S, note: S }, ['activity']),
  tool('ask_check_in', 'Open a quick "What are you doing right now?" check-in card so the user answers in one tap.', { prompt: S }),
  tool('play_music', 'Play music: an uploaded track by name/scope, or a station (procedural: epic, beast, champion for the gym; hustle, cardio for cardio; yoga, calm for yoga and breathing; motivation anywhere; focus; sleep). Pick the station that matches what the user is doing.', { scope: S, trackName: S, procedural: S }),
  tool('stop_music', 'Stop any music playing.', {}),
  tool('next_music', 'Skip to the next track in the queue, or to the next station of the same section when a station is playing.', {}),
  tool('previous_music', 'Go back to the previous track in the queue or the previous station of the same section.', {}),
  tool('search_music', 'Find music by words — a track name, a tag ("lofi", "hype") or a mood ("something calm", "cardio") — and play the best match. Prefer this over guessing a track name.', { query: S }, ['query']),
  tool('save_script', 'Save a coaching script (motivation, morning, bedtime, workout, meditation…) that the TTS voice can read aloud later.', { title: S, kind: S, text: S, sections: A, voiceStyle: S }, ['title', 'kind', 'text']),
  tool('speak_text', 'Speak a short line out loud right now (≤ 40 words) with the coach voice.', { text: S, style: S }, ['text']),
  tool('play_script', 'Read a saved script aloud by matching its title.', { titleMatch: S }, ['titleMatch']),
  tool('start_workout', 'Open the Workout studio with an exercise and optional sets/reps.', { exercise: S, sets: N, reps: N }),
  tool('start_breathing', 'Open the Breathing studio with a pattern (Box, 4-7-8, Deep sigh, Coherent 5.5, Energise, Bed release).', { pattern: S, cycles: N }),
  tool('start_focus', 'Start a focus timer for N minutes.', { minutes: N }, ['minutes']),
  tool('add_measurement', 'Log body measurements (weight kg, waist/chest/arms cm).', { weightKg: N, waistCm: N, chestCm: N, armsCm: N }, ['weightKg']),
  tool('set_place', "Set the user's current place mode so advice adapts (Home, Gym, Office, School, Outside, Other).", { place: S }, ['place']),
  tool('log_app_usage', 'Log minutes spent today in another app (manual when Phone Reality is off).', { appName: S, minutes: N }, ['appName', 'minutes']),
  tool('set_app_limit', 'Set a daily minutes limit for another app (Phone Reality warnings).', { appName: S, minutesPerDay: N }, ['appName', 'minutesPerDay']),
  tool('set_quit_plan', 'Upgrade a quit habit: urge-protocol steps, daily limit for digital habits, daily commitment, relapse recovery plan.', { habitMatch: S, protocol: A, dailyLimitMinutes: N, commitment: S, recoveryPlan: S }, ['habitMatch']),
  tool('set_nudge_cadence', "Change how often the background coach nudges (0 off, 60, 120 or 180 minutes).", { nudgeMinutes: N }, ['nudgeMinutes']),
  // ---- v3 ----
  enumTool('remember_fact', 'Remember a durable personal fact about the user (a goal, struggle, health note, preference or routine) so future replies can use it. Only when it truly matters.', { fact: S, category: S }, { category: ['goal', 'struggle', 'preference', 'health', 'routine', 'other'] }, ['fact']),
  tool('forget_fact', 'Delete a remembered fact by matching its words.', { factMatch: S }, ['factMatch']),
  tool('add_stake', 'Create a commitment stake: if the user breaks the rule, the stated penalty follows (tracked daily).', { rule: S, penalty: S, category: S }, ['rule', 'penalty']),
  tool('remove_stake', 'Delete a commitment stake by matching its rule.', { match: S }, ['match']),
  tool('log_stake', 'Mark a commitment stake as kept or broken today.', { match: S, result: S }, ['match', 'result']),
  tool('add_reward', 'Create a reward the user unlocks at a milestone (habit streak, clean days, today\'s score or check-in days).', { title: S, requirementType: S, requirementValue: N, subject: S }, ['title', 'requirementType', 'requirementValue']),
  tool('claim_reward', 'Mark a reward as claimed by matching its title.', { titleMatch: S }, ['titleMatch']),
  tool('log_fast', 'Log today\'s completed fast length in hours.', { hours: N }, ['hours']),
  tool('set_fasting', 'Set the eating window (24h HH:MM, may cross midnight) and the target fast hours.', { start: S, end: S, targetHours: N }, ['start', 'end']),
  tool('set_strictness', 'Set how hard the app pushes: friction, snooze, check-in cadence, coach tone.', { level: S }, ['level']),
  tool('plan_day', 'Open the AI day planner: the coach proposes today\'s schedule for the user to review and apply.', {}),
  tool('break_down_goal', 'Ask the AI to split a goal into concrete tasks (opens on the Goals page).', { goalMatch: S }),
  tool('build_workout_plan', 'Create a 7-day AI workout plan (shown on the Training page).', { planGoal: S, planLevel: S }, ['planGoal', 'planLevel']),
  tool('start_nap', 'Start a cycle-safe nap timer: 20 (power nap) or 90 (full cycle) minutes.', { minutes: N }, ['minutes']),
  tool('add_shopping', 'Add an item to the shopping list.', { item: S }, ['item']),
  tool('remove_shopping', 'Remove an item from the shopping list.', { match: S }, ['match']),
  tool('weekly_review', 'Run the AI weekly review of the last 7 days.', {}),
  // ---- v5.5 challenges ----
  tool('challenge_checkin', 'Check in today for an active challenge (its timer runs from the start day). rest=true takes a rest day on a flexible challenge.', { challengeMatch: S, rest: B }, []),
  tool('start_challenge', 'Start a challenge today — the timer starts now. template: one of ' + CHALLENGE_TEMPLATES.map((t) => t.title).join(', ') + '. Or pass title/days/rules for a custom one.', { template: S, title: S, days: N, rules: S }, ['template']),
  // ---- v6: edit what already exists ----
  tool('update_task', 'Edit an existing to-do task found by its title: rename, re-prioritise, reschedule (dueDate), recategorise or reopen/mark done. Only the given fields change.', { titleMatch: S, newTitle: S, priority: S, dueDate: S, category: S, completed: B }, ['titleMatch']),
  enumTool('update_habit', 'Edit an existing habit found by its title: rename, recategorise, change target/unit or how often it is due. Only the given fields change.', { titleMatch: S, newTitle: S, category: S, target: N, unit: S, frequency: S }, { category: ['Health', 'Mind', 'Work', 'Growth'], frequency: ['daily', 'weekly', 'monthly'] }, ['titleMatch']),
  enumTool('update_reminder', 'Edit an existing reminder found by its title: rename, move the time ("7pm" or "19:00"), change weekdays, turn it on/off, recategorise, rewrite the coaching note or the repeat interval. Only the given fields change.', { titleMatch: S, newTitle: S, time: S, repeatDays: A, enabled: B, category: S, aiNote: S, intervalMinutes: N }, { category: ['Water', 'Breathing', 'Gym', 'Focus', 'Sleep', 'Stoic', 'Meal', 'Care', 'Room', 'Wake', 'Posture', 'Medicine', 'Activity', 'General'] }, ['titleMatch']),
  tool('update_journal', 'Edit today\'s journal reflection in place (creates today\'s entry when there is none): win, lesson, gratitude, note, mood.', { win: S, lesson: S, gratitude: S, note: S, mood: N }),
  enumTool('edit_meal', 'Correct a meal that was already logged today (default: the most recent one) — description, calories, macros or type. Only the given fields change.', { mealMatch: S, description: S, calories: N, proteinGrams: N, carbsGrams: N, fatGrams: N, type: S }, { type: ['Breakfast', 'Lunch', 'Dinner', 'Snack'] }),
  tool('update_goal', 'Edit an existing goal found by its title: rename it, change the target number, or set the current progress.', { goalMatch: S, title: S, target: N, current: N }, ['goalMatch']),
  // ---- v6: read ----
  tool('get_today_summary', 'Read everything about today in one compact text block (habits, water, sleep, mood, focus, meals, open tasks, reminders, medicines, missed items). Answer from the returned text — never guess numbers.', {}),
  tool('list_tasks', 'List to-do tasks (open ones by default) as spoken-friendly lines.', { includeCompleted: B, limit: N }),
  tool('list_habits', 'List habits with their progress for today.', { includeDoneToday: B }),
  tool('list_reminders', 'List reminders with time, schedule and category.', { onlyEnabled: B, category: S }),
  // ---- v6: navigation, modals, undo ----
  tool('navigate_to', 'Open a page of the Core app described in plain words ("my tasks", "gym", "medicines", "coach", "home" …).', { page: S }, ['page']),
  enumTool('open_modal', 'Open a system dialog: the "what are you doing?" check-in card or the 90-second Panic Reset, or run a test of the wake alarm.', { modal: S }, { modal: ['checkin', 'panic', 'alarm_test'] }, ['modal']),
  tool('undo_last_action', 'Undo the most recent change the coach made (one step).', {}),
  // ---- v6.1: read everything ----
  tool('list_counters', 'List every counter and streak tracker with its current value, unit, step and goal.', {}),
  tool('list_goals', 'List every goal: progress vs target, unit, due date and its milestones (done/open).', {}),
  tool('list_medicines', 'List every medicine: dose, dose times, food rule, stock days left and enabled state.', {}),
  tool('list_challenges', 'List challenges — active ones with day X of N and the timer, plus history (completed/failed).', {}),
  tool('list_stakes', 'List commitment stakes: the rule, the penalty, and today\'s verdict (kept / broke / open).', {}),
  tool('list_rewards', 'List rewards with their unlock requirement and whether each was claimed.', {}),
  tool('list_books', 'List the books in the Reading Studio with their chapters, page photos (how many have text) and reading position.', {}),
  tool('list_scripts', 'List saved coaching scripts the voice can read aloud (title, kind, length).', {}),
  tool('list_alarms', 'List the morning wake alarm and every custom alarm (time, label, weekdays, enabled).', {}),
  tool('list_meals', 'List the meals logged on a date (default today) with calories and protein.', { date: S }),
  tool('list_journal', 'List recent journal entries, newest first (win, lesson, gratitude, mood).', { limit: N }),
  tool('list_quit_habits', 'List the quit clocks: clean days, urges beaten, money saved and the personal why.', {}),
  tool('list_shopping', 'List the items on the shopping list.', {}),
  tool('list_music', 'List the uploaded music tracks by name and scope — the play_music tool can play any of them by name.', {}),
  tool('list_memory', 'List the personal facts remembered about the user, grouped by category.', {}),
  tool('list_routines', 'List routines and their steps (minutes and done state).', {}),
  enumTool('get_stats', 'Averages and totals over a range — habit completion %, water, sleep, workouts, focus minutes, calories, protein, screen time. Answer from the returned text.', { range: S }, { range: ['today', 'week', 'month'] }, ['range']),
  tool('get_streaks', 'Every live streak in one text block: habits (current/best), quit clocks, bed-escape streak and challenge runs.', {}),
  tool('search_app', 'Search everything at once — tasks, habits, reminders, medicines, goals, counters, scripts, books, memory facts, shopping items — and report exactly what matched. Use this when the user asks "do I have anything about X?".', { query: S }, ['query']),
  // ---- v6.1: create / edit everything ----
  tool('add_goal', 'Create a new goal with a measurable target and a due date.', { title: S, category: S, target: N, unit: S, targetDate: S, current: N }, ['title', 'target']),
  tool('remove_goal', 'Delete a goal by matching its title (the app asks the user to confirm first).', { goalMatch: S }, ['goalMatch']),
  tool('add_milestone', 'Add a milestone step to an existing goal.', { goalMatch: S, title: S }, ['goalMatch', 'title']),
  tool('toggle_milestone', 'Mark one milestone of a goal as done (or open again).', { goalMatch: S, milestoneMatch: S, done: B }, ['goalMatch', 'milestoneMatch']),
  tool('edit_counter', 'Edit an existing counter: rename it, or change its unit, goal or step size.', { titleMatch: S, newTitle: S, unit: S, goal: N, step: N }, ['titleMatch']),
  tool('add_book', 'Add a book so reading progress can be tracked.', { title: S, author: S, totalPages: N }, ['title', 'totalPages']),
  tool('update_book', 'Update a book: log pages read, set the current page, or mark the book completed.', { bookMatch: S, pagesRead: N, currentPage: N, completed: B }, ['bookMatch']),
  tool('remove_book', 'Delete a book by matching its title (the app asks the user to confirm first).', { bookMatch: S }, ['bookMatch']),
  tool('add_quit_habit', 'Start a new quit clock (smoking, nail biting, bad scroll…) with the money it saves per clean day and the personal reason why.', { title: S, category: S, dailyCost: N, why: S, replacement: S }, ['title']),
  tool('update_quit_habit', 'Edit a quit habit: rename it, change its category, the daily cost it saves, the why-oath or the replacement behavior.', { habitMatch: S, newTitle: S, category: S, dailyCost: N, why: S, replacement: S }, ['habitMatch']),
  tool('remove_quit_habit', 'Delete a quit clock by matching its title (the app asks the user to confirm first).', { habitMatch: S }, ['habitMatch']),
  tool('update_custom_alarm', 'Edit a custom alarm: change its time, label, enabled state or weekdays.', { labelMatch: S, time: S, newLabel: S, enabled: B, repeatDays: A }, ['labelMatch']),
  tool('remove_custom_alarm', 'Delete a custom alarm by matching its label (the app asks the user to confirm first).', { labelMatch: S }, ['labelMatch']),
  tool('update_script', 'Edit a saved script: new title, new full text, kind or voice style.', { titleMatch: S, newTitle: S, text: S, kind: S, voiceStyle: S }, ['titleMatch']),
  tool('remove_script', 'Delete a saved script by matching its title (the app asks the user to confirm first).', { titleMatch: S }, ['titleMatch']),
  tool('add_routine', 'Create a new routine from a list of steps (each "title:minutes"). period: Morning or Evening.', { period: S, title: S, steps: A }, ['period', 'steps']),
  tool('remove_routine_step', 'Remove one step from a routine (the app asks the user to confirm first).', { period: S, stepMatch: S }, ['period', 'stepMatch']),
  tool('save_day_review', 'Save the evening day review by voice: rating 1-10 and the day\'s win (an optional lesson is appended).', { rating: N, win: S, lesson: S, date: S }, ['rating', 'win']),
  tool('set_day_plan', 'Replace the day plan with a schedule. items is a JSON array of {"time":"HH:MM","title":"…","category":"Focus|Gym|Meal|Water|…"} — one line per block.', { date: S, items: A }, ['items']),
  tool('set_habit_detail', 'Record how a habit felt today: feltRating 1-5 and a short note (shown on the habit and in Journey).', { habitMatch: S, feltRating: N, note: S }, ['habitMatch']),
  tool('set_shampoo_cadence', 'Change how often shampoo days come (every N days, e.g. 2 or 3).', { days: N }, ['days']),
  tool('log_workout_set', 'Log one finished exercise set: exercise name, amount (reps or seconds) and sets. Workout minutes are estimated unless given.', { exercise: S, amount: N, unit: S, sets: N, minutes: N }, ['exercise', 'amount']),
  tool('remove_workout_log', 'Delete a saved workout set log (the app asks the user to confirm first) — for sets that were logged by mistake.', { exerciseMatch: S, date: S }, ['exerciseMatch']),
  tool('remove_challenge', 'Delete a challenge by matching its title (the app asks the user to confirm first).', { challengeMatch: S }, ['challengeMatch']),
  tool('clear_shopping', 'Clear the whole shopping list (the app always asks the user to confirm first).', {}),
  tool('add_booster', 'Add a custom natural health booster (title, dose, timing, benefit).', { title: S, dose: S, timing: S, benefit: S }, ['title']),
  tool('remove_booster', 'Delete a health booster by matching its title (the app asks the user to confirm first).', { titleMatch: S }, ['titleMatch']),
  enumTool('toggle_theme', 'Switch the whole app between dark and light theme (no argument = flip).', { theme: S }, { theme: ['dark', 'light'] }),
  tool('set_user_name', 'Change the name the coach calls the user.', { name: S }, ['name']),
  tool('set_music_volume', 'Set the music volume, 0 (muted) to 1 (full).', { volume: N }, ['volume']),
  tool('stop_focus', 'Stop the running focus timer early (the commitment lock is respected — say so if it refuses).', {}),
  tool('share_progress_card', 'Open the shareable progress card so the user can draw and share their progress.', {}),
  enumTool('open_capture', 'Open the camera capture sheet for a proof photo. category: Wake Up, Make Bed, Workout, Meal, Brush Teeth, Face Wash, Book Reading, Clean Room, Shampoo, Memory, Challenge, Habit, Focus, Journal, Skill, Cold Shower, Body Progress.', { category: S }, { category: ['Body Progress', 'Wake Up', 'Make Bed', 'Workout', 'Meal', 'Brush Teeth', 'Face Wash', 'Book Reading', 'Clean Room', 'Shampoo', 'Memory', 'Challenge', 'Habit', 'Focus', 'Journal', 'Skill', 'Cold Shower'] }),
  // ---- v8: the smart schedule ----
  enumTool('add_schedule_event', 'Put an event on the smart schedule (a meeting, an errand, a workout, anything with a time). The coach later moves it when the day changes unless fixed=true. Give the place so "I\'m going out" can move things that need home.', { title: S, date: S, start: S, endTime: S, category: S, place: S, notes: S, alarm: B, fixed: B }, { category: ['Work', 'Meeting', 'Study', 'Training', 'Meal', 'Care', 'Medicine', 'Errand', 'Personal', 'Other'] }, ['title', 'start']),
  enumTool('update_schedule_event', 'Change an existing schedule event (time, title, type, place, notes). Use it to move something when the user says "move X to 5".', { eventMatch: S, start: S, endTime: S, date: S, title: S, category: S, place: S, notes: S }, { category: ['Work', 'Meeting', 'Study', 'Training', 'Meal', 'Care', 'Medicine', 'Errand', 'Personal', 'Other'] }, ['eventMatch']),
  tool('remove_schedule_event', 'Remove an event from the schedule by matching its title (the app asks the user to confirm first).', { eventMatch: S }, ['eventMatch']),
  tool('list_schedule', 'List the schedule of one day (default today) with every item — routines, events, reminders, medicines — plus free gaps and overlaps. Use before moving things.', { date: S }, []),
  tool('plan_my_day', 'Plan the day: place the user\'s open tasks into the free gaps between their fixed events and routines, as schedule events. Say what went where.', { date: S, blockMinutes: N }, []),
  enumTool('im_away', 'The user is going out / away for a while (from-to). Moves the events that need home (or another place) to the nearest free time after the absence, keeps what can be done anywhere, and reports fixed events that clash. Say what moved.', { from: S, to: S, place: S, reason: S, date: S }, { place: ['anywhere', 'home', 'gym', 'office', 'school'] }, ['from', 'to']),
  // ---- v8: the routine clock ----
  enumTool('set_routine_clock', 'Set what a routine\'s clock follows: the wake-up time (default for morning), bedtime (default for evening) or a fixed start time. Every step then gets real clock times. Without routineMatch: the morning/evening routine given by period.', { routineMatch: S, period: S, anchor: S, startTime: S }, { anchor: ['wake', 'bed', 'custom'] }, ['anchor']),
  tool('update_routine_step', 'Edit a routine step: its title, how many minutes it takes, or an explicit start offset (minutes after the routine anchor) to leave a gap. The timeline recalculates every clock time.', { period: S, stepMatch: S, title: S, minutes: N, offsetMinutes: N }, ['stepMatch']),
  // ---- v8: skincare ----
  tool('log_skincare', 'Log skincare steps as done (or undone) for today: a period (AM/PM) means every step of it, or name the steps. say a short encouraging line.', { skinPeriod: S, stepIds: A, done: B }, []),
  tool('list_skincare', 'Show the skincare routine for AM or PM with each step\'s clock time and whether it is done today, plus the streak.', { skinPeriod: S }, []),
];

export type AgentToolName =
  | 'log_water' | 'add_habit' | 'toggle_habit' | 'add_task' | 'complete_task' | 'add_counter'
  | 'update_counter' | 'log_mood_energy' | 'log_sleep' | 'log_workout' | 'log_screen_time' | 'log_steps'
  | 'add_reminder' | 'remove_habit' | 'remove_task' | 'remove_reminder' | 'log_meal' | 'log_care'
  | 'log_shampoo' | 'log_book_pages' | 'add_custom_alarm' | 'set_alarm' | 'add_routine_step' | 'add_journal'
  // v9
  | 'get_forecast' | 'list_books' | 'read_book_pages' | 'book_command'
  | 'navigate_tab' | 'log_quit_craving' | 'log_booster' | 'log_bed_escape' | 'log_expense' | 'toggle_no_spend'
  | 'lock_morning_contract' | 'open_panic_reset' | 'set_goal' | 'set_bedtime' | 'log_focus'
  | 'add_medicine' | 'log_medicine' | 'update_medicine' | 'remove_medicine' | 'log_activity' | 'ask_check_in'
  | 'play_music' | 'stop_music' | 'next_music' | 'previous_music' | 'search_music' | 'save_script' | 'speak_text' | 'play_script' | 'start_workout'
  | 'start_breathing' | 'start_focus' | 'add_measurement' | 'set_place' | 'log_app_usage' | 'set_app_limit'
  | 'set_quit_plan' | 'set_nudge_cadence' | 'challenge_checkin' | 'start_challenge'
  // v5
  | 'set_habit_frequency' | 'log_reminder_done' | 'review_missed'
  | 'make_todo_list' | 'build_routine' | 'motivate_me'
  // v3
  | 'remember_fact' | 'forget_fact' | 'add_stake' | 'remove_stake' | 'log_stake' | 'add_reward' | 'claim_reward'
  | 'log_fast' | 'set_fasting' | 'set_strictness' | 'plan_day' | 'break_down_goal' | 'build_workout_plan'
  | 'start_nap' | 'add_shopping' | 'remove_shopping' | 'weekly_review'
  // v6
  | 'update_task' | 'update_habit' | 'update_reminder' | 'update_journal' | 'edit_meal' | 'update_goal'
  | 'get_today_summary' | 'list_tasks' | 'list_habits' | 'list_reminders'
  | 'navigate_to' | 'open_modal' | 'undo_last_action'
  // v6.1 — read everything
  | 'list_counters' | 'list_goals' | 'list_medicines' | 'list_challenges' | 'list_stakes' | 'list_rewards'
  | 'list_books' | 'list_scripts' | 'list_alarms' | 'list_meals' | 'list_journal' | 'list_quit_habits'
  | 'list_shopping' | 'list_music' | 'list_memory' | 'list_routines' | 'get_stats' | 'get_streaks' | 'search_app'
  // v6.1 — create / edit everything
  | 'add_goal' | 'remove_goal' | 'add_milestone' | 'toggle_milestone' | 'edit_counter'
  | 'add_book' | 'update_book' | 'remove_book'
  | 'add_quit_habit' | 'update_quit_habit' | 'remove_quit_habit'
  | 'update_custom_alarm' | 'remove_custom_alarm' | 'update_script' | 'remove_script'
  | 'add_routine' | 'remove_routine_step' | 'save_day_review' | 'set_day_plan' | 'set_habit_detail'
  | 'set_shampoo_cadence' | 'log_workout_set' | 'remove_workout_log' | 'remove_challenge' | 'clear_shopping'
  | 'add_booster' | 'remove_booster' | 'toggle_theme' | 'set_user_name' | 'set_music_volume'
  | 'stop_focus' | 'share_progress_card' | 'open_capture'
  // v8
  | 'add_schedule_event' | 'update_schedule_event' | 'remove_schedule_event' | 'list_schedule' | 'plan_my_day' | 'im_away'
  | 'set_routine_clock' | 'update_routine_step' | 'log_skincare' | 'list_skincare';

/** Every tool name the model is allowed to call — used to validate model output. */
export const AGENT_TOOL_NAMES = new Set<string>(AGENT_TOOLS.map((t) => t.name));

export interface AgentAction {
  name: string;
  args: Record<string, unknown>;
}

const ACTION_MARKER = '<<ACTIONS>>';

/**
 * Compact text digest of every tool for the system prompt. `compact` keeps only names and
 * parameter hints (≈ 60% fewer tokens than full descriptions).
 */
export function buildToolDigest(compact: boolean): string {
  return AGENT_TOOLS.map((t) => {
    const params = Object.entries(t.parameters.properties)
      .map(([k, v]) => `${k}${t.parameters.required.includes(k) ? '' : '?'}:${v.enum ? v.enum.join('|') : v.type}`)
      .join(', ');
    if (compact) return `${t.name}(${params})`;
    return `${t.name}(${params}) — ${t.description}`;
  }).join('\n');
}

/** Instructions shared by every provider for emitting actions. */
export function buildActionProtocol(compact: boolean): string {
  return [
    'TOOLS (call by writing an action block):',
    buildToolDigest(compact),
    '',
    'To act, output at the very end of your reply one line starting with ' + ACTION_MARKER + ' followed by a JSON array of {"name": toolName, "args": {...}}. Example: ' + ACTION_MARKER + '[{"name":"log_water","args":{"amountMl":250}}]. Use several actions in one block when needed. Always also write the natural spoken reply above the block. Never invent tool names.',
  ].join('\n');
}

/**
 * Params that text-protocol models sometimes emit as strings. Every `number` / `boolean` property of
 * AGENT_TOOLS is included automatically; the explicit list keeps params the executor reads but the
 * older tool definitions do not declare (boostGain, bedtime…).
 */
const NUMERIC_PARAMS = new Set<string>([
  'amountMl', 'minutes', 'hours', 'pages', 'delta', 'amount', 'steps', 'value', 'stock', 'reps', 'sets', 'cycles',
  'weightKg', 'waistCm', 'chestCm', 'armsCm', 'minutesPerDay', 'nudgeMinutes', 'foodOffsetMinutes', 'dailyLimitMinutes',
  'requirementValue', 'targetHours', 'boostGain', 'intervalMinutes', 'mood', 'energy', 'quality',
]);
const BOOLEAN_PARAMS = new Set<string>(['completed', 'done', 'enabled', 'hardUnlock', 'rest']);
for (const def of AGENT_TOOLS) {
  for (const [key, param] of Object.entries(def.parameters.properties)) {
    if (param.type === 'number') NUMERIC_PARAMS.add(key);
    else if (param.type === 'boolean') BOOLEAN_PARAMS.add(key);
  }
}

function coerceArgs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) && NUMERIC_PARAMS.has(k)) {
      out[k] = Number(v);
    } else if (typeof v === 'string' && BOOLEAN_PARAMS.has(k)) {
      const s = v.trim().toLowerCase();
      out[k] = s === 'true' || s === 'yes' || s === '1' ? true : s === 'false' || s === 'no' || s === '0' ? false : v;
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Extracts actions from a model reply: the `<<ACTIONS>>[...]` block when present, otherwise any
 * trailing JSON array whose objects name known tools. Unknown tool names are dropped.
 */
export function parseActions(text: string): AgentAction[] {
  if (!text) return [];
  const idx = text.indexOf(ACTION_MARKER);
  const candidates: string[] = [];
  if (idx !== -1) candidates.push(text.slice(idx + ACTION_MARKER.length));
  // Fallback: last balanced JSON array in the text that mentions "name"
  const lastBracket = text.lastIndexOf('[');
  if (lastBracket !== -1 && /"name"/.test(text.slice(lastBracket))) candidates.push(text.slice(lastBracket));
  for (const cand of candidates) {
    let raw = cand.trim();
    const fence = raw.indexOf('```');
    if (fence !== -1) raw = raw.slice(0, fence);
    // Cut at the first balanced closing bracket.
    let depth = 0;
    let end = -1;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.slice(0, end + 1));
    } catch {
      // Common model slips: trailing commas, smart quotes around keys.
      try {
        parsed = JSON.parse(raw.slice(0, end + 1).replace(/,\s*([\]}])/g, '$1'));
      } catch {
        continue;
      }
    }
    if (!Array.isArray(parsed)) continue;
    const actions: AgentAction[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const it = item as Record<string, unknown>;
      const name = String(it.name || it.tool || '');
      if (!AGENT_TOOL_NAMES.has(name)) continue;
      const args = coerceArgs(it.args ?? it.parameters ?? it.arguments ?? {});
      actions.push({ name, args });
    }
    if (actions.length > 0) return actions;
  }
  return [];
}

/** Strips the action block from a reply so it is never read aloud. */
export function stripActions(text: string): string {
  const idx = text.indexOf(ACTION_MARKER);
  const cleaned = idx !== -1 ? text.slice(0, idx) : text;
  return cleaned.replace(/```(?:json)?/gi, '').replace(/\s+$/, '').trim();
}

/** One tool in the Gemini Live `functionDeclarations` shape (`tools: [{ functionDeclarations }]`). */
export interface LiveFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, { type: string; description?: string; enum?: string[]; items?: { type: string } }>;
    required: string[];
    propertyOrdering?: string[];
  };
}

/**
 * AGENT_TOOLS converted to the Gemini Live `Schema` shape: property types are UPPERCASE
 * ('STRING' | 'NUMBER' | 'BOOLEAN' | 'ARRAY'), arrays carry `items`, and the prompt-only
 * `required?: boolean` flag of AgentToolParam is never included (Live rejects unknown fields).
 */
export function toLiveFunctionDeclarations(): LiveFunctionDeclaration[] {
  return AGENT_TOOLS.map((def) => {
    const properties: LiveFunctionDeclaration['parameters']['properties'] = {};
    const propertyOrdering: string[] = [];
    for (const [key, param] of Object.entries(def.parameters.properties)) {
      const prop: LiveFunctionDeclaration['parameters']['properties'][string] = { type: param.type.toUpperCase() };
      if (param.description) prop.description = param.description;
      if (param.enum) prop.enum = [...param.enum];
      if (param.type === 'array') prop.items = { type: (param.items?.type || 'string').toUpperCase() };
      properties[key] = prop;
      propertyOrdering.push(key);
    }
    const parameters: LiveFunctionDeclaration['parameters'] = { type: 'OBJECT', properties, required: [...def.parameters.required] };
    if (propertyOrdering.length) parameters.propertyOrdering = propertyOrdering;
    return { name: def.name, description: def.description, parameters };
  });
}
