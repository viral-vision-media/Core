export type HabitCategory = 'Health' | 'Mind' | 'Work' | 'Growth';

export type TaskPriority = 'High' | 'Medium' | 'Low';

export type GoalCategory = 'Health' | 'Career' | 'Learning' | 'Finance' | 'Personal';

export type ThemeMode = 'light' | 'dark';

export const MAX_WATER_ML = 6000;

export type NavTab =
  | 'today'
  | 'discipline'
  | 'quit'
  | 'habits'
  | 'counters'
  | 'tasks'
  | 'routines'
  | 'goals'
  | 'water'
  | 'breathing'
  | 'gym'
  | 'sleep'
  | 'meals'
  | 'timers'
  | 'reminders'
  | 'ai'
  | 'charts'
  | 'focus'
  | 'journal'
  | 'journey'
  | 'settings'
  | 'medicines'
  | 'music'
  | 'scripts'
  // ---- v8 ----
  | 'schedule'
  | 'skincare'
  /** v10: the 3D avatar. */
  | 'avatar'
  /** v9: Reading Studio — physical page photos, e-books, reading timer, AI chapter guides. */
  | 'books';

export type StudioSection = 'water' | 'breathing' | 'gym' | 'reps' | 'reminders';

export type ReminderCategory =
  | 'Water'
  | 'Breathing'
  | 'Gym'
  | 'Focus'
  | 'Sleep'
  | 'Stoic'
  | 'Meal'
  | 'Care'
  | 'Room'
  | 'Wake'
  | 'Posture'
  | 'Medicine'
  | 'Activity'
  | 'General';

// Male-only grounded coach voices.
// v5.4: the catalog lives in services/voices.ts. `SpeechifyVoiceName` ids are measured deep male voices
// (median pitch 70–95 Hz) on the Speechify neural TTS; the Gemini names stay as the backup voice set.
export type GeminiVoiceName = 'Charon' | 'Fenrir' | 'Puck';
export type SpeechifyVoiceName = 'rob' | 'benjamin' | 'oliver' | 'ken' | 'phil' | 'jesse' | 'mark' | 'arun' | 'george';
export type VoiceName = SpeechifyVoiceName | GeminiVoiceName;
export type TTSEngine = 'local' | 'hybrid' | 'gemini';

// ---- v5 recurrence ----
/** How often a reminder repeats. Legacy reminders without this field are read as `daily`. */
export type ReminderFrequency = 'daily' | 'weekly' | 'monthly' | 'once';
/** How often a habit is due. Legacy habits without this field are read as `daily`. */
export type HabitFrequency = 'daily' | 'weekly' | 'monthly';

/** v5: what happened with one occurrence of a reminder on one day. */
export interface ReminderOutcome {
  status: 'done' | 'missed' | 'skipped';
  /** Real ISO timestamp of the decision (or of the moment it was marked missed). */
  at: string;
  /** How the outcome was recorded, so the stats can explain themselves. */
  via?: 'checkin' | 'toast' | 'auto' | 'manual';
}

/** v5: `reminderLogs[dateKey][reminderId]` → outcome. One entry per reminder per day. */
export type ReminderLogs = Record<string, Record<string, ReminderOutcome>>;

/**
 * v5 intraday snapshot of the day, written while the app is open. `m` is minutes since midnight in
 * the user's location zone; the rest are the live values at that moment. These feed the candlestick
 * chart (open / high / low / close) and the real-time statistics.
 */
export interface ScoreSample {
  m: number;
  /** Discipline score 0-100 at that moment. */
  s: number;
  water: number;
  focus: number;
  workout: number;
  /** Share of due habits completed, 0..1. */
  habits: number;
  /** Share of reminders due so far that were done, 0..1 (1 when none were due yet). */
  reminders: number;
}

export type ScoreSamples = Record<string, ScoreSample[]>;

export interface Reminder {
  id: string;
  title: string;
  category: ReminderCategory;
  time: string; // HH:MM (24-hour storage, always shown in 12-hour AM/PM UI)
  intervalMinutes: number; // 0 = daily at `time`, >0 = repeat every N minutes while app is open
  enabled: boolean;
  strict?: boolean; // Requires mandatory check-in lock modal until completed
  speakAI?: boolean; // Speaks an AI-generated / TTS Stoic or coaching line when triggered
  lastTriggeredAt?: string; // ISO string
  snoozedUntil?: string; // ISO string
  /** v2: weekdays this reminder is active on (0 = Sunday … 6 = Saturday). Empty/undefined = every day. */
  repeatDays?: number[];
  /** v2: AI-written coaching line shown/spoken with this reminder ("AI makes reminders by itself"). */
  aiNote?: string;
  /** v2: the AI agent created this reminder (shown with an AI badge; user can delete anytime). */
  createdByAi?: boolean;
  /** v2: one-off date for a reminder that should fire once (YYYY-MM-DD). */
  oneOffDate?: string;
  /** v2: when the reminder was created by a medicine schedule, the medicine it belongs to. */
  medicineId?: string;
  /** v5: how often it repeats. `weekly` uses `repeatDays` as the weekdays; `monthly` uses `dayOfMonth`. */
  frequency?: ReminderFrequency;
  /** v5: day of month (1-28) for monthly reminders. */
  dayOfMonth?: number;
  /** v5: when the user created this reminder (ISO). Auto-created ones carry the moment of creation too. */
  createdAt?: string;
}

export interface Habit {
  id: string;
  title: string;
  category: HabitCategory;
  type: 'boolean' | 'target';
  target: number;
  unit: string;
  createdAt: string;
  /**
   * v5: `daily` (default) is due every day. `weekly` means "target times per week" and
   * `monthly` means "target times per month" — the period is complete once the logged total
   * reaches `target`, and missed when the period ends below it.
   */
  frequency?: HabitFrequency;
  /** v5.5 implementation intention: the anchor — "After I have my morning coffee, …" (habit stacking). */
  cue?: string;
  /** v5.5 identity statement: why this habit matters — "I am someone who trains." */
  why?: string;
  /** v5.5 if-then backup plan for obstacles: "If it rains, then I train indoors for 10 minutes." */
  backup?: string;
}

/** v5.5: details kept with one habit completion (note, felt rating, photo). */
export interface HabitCompletionDetail {
  note: string;
  rating?: number; // 1-5
  photoId?: string; // proof id
  at: string; // ISO
}

/** v5.5 day review: rate the day, one win, photo of the day. */
export interface DayReview {
  date: string; // YYYY-MM-DD
  rating: number; // 1-10
  win: string;
  photoId?: string; // proof id
  createdAt: string; // ISO
}

export interface Counter {
  id: string;
  title: string;
  unit: string;
  step: number;
  value: number;
  goal?: number;
  kind: 'count' | 'streak';
  startedAt: string; // used for streak/quit counters
  updatedAt: string;
  /** v8: short emoji/picture key shown on the big counter card (see `counterIconFor`). */
  icon?: string;
  /** v8: the last ~90 changes (newest last) — powers the sparkline and the "today +N" line. */
  history?: Array<{ at: string; value: number }>;
  /** v8: best value ever reached (for streak counters: longest streak). */
  best?: number;
}

// ---- v8: the smart schedule ----

/**
 * Where an event has to happen. `home` events (make the bed, tidy the room, skincare) cannot be
 * done while the user is out, so the AI moves them when the user says "I'm going outside".
 */
export type SchedulePlace = 'home' | 'anywhere' | 'gym' | 'office' | 'school';

export type ScheduleCategory =
  | 'Wake'
  | 'Routine'
  | 'Meal'
  | 'Work'
  | 'Meeting'
  | 'Study'
  | 'Training'
  | 'Care'
  | 'Medicine'
  | 'Errand'
  | 'Personal'
  | 'Sleep'
  | 'Other';

export interface ScheduleEvent {
  id: string;
  title: string;
  /** HH:MM, 24-hour storage. */
  start: string;
  /** HH:MM. Missing = the default length of the category (30 min for a meeting, …). */
  end?: string;
  /** First day (YYYY-MM-DD). */
  date: string;
  /** Last day for a multi-day / repeating block. Missing = `date`. */
  endDate?: string;
  /** Weekdays (0 = Sunday … 6 = Saturday). Empty = every day between date and endDate. */
  repeatDays?: number[];
  category: ScheduleCategory;
  place: SchedulePlace;
  notes?: string;
  /** The coach may move this event when the day changes (default true). Fixed events (a meeting) stay. */
  flexible?: boolean;
  /** Ring like an alarm at the start time (default false — a reminder is enough). */
  alarm?: boolean;
  /** Minutes before the start to remind (default 10; 0 = at the start). */
  remindBefore?: number;
  /** ISO of completion (per date key in `doneDates`). */
  doneDates?: Record<string, string>;
  /** v8: created by the coach. */
  createdByAi?: boolean;
  /** Set when the coach moved the event, with the original time for the undo. */
  movedFrom?: { start: string; date: string };
  createdAt: string;
  /** The reminder the app keeps in sync for this event (so the Reminders page shows it too). */
  reminderId?: string;
}

export interface Task {
  id: string;
  title: string;
  priority: TaskPriority;
  category: string;
  dueDate: string; // YYYY-MM-DD
  completed: boolean;
  completedAt?: string;
}

export interface GoalMilestone {
  id: string;
  title: string;
  done: boolean;
}

export interface Goal {
  id: string;
  title: string;
  category: GoalCategory;
  targetDate: string;
  current: number;
  target: number;
  unit: string;
  milestones: GoalMilestone[];
  /** v5: when the goal was created (ISO). Older goals fall back to their target date. */
  createdAt?: string;
}

/** v8: icon key for a routine / skincare step (see `stepIconFor` in utils/routineIcons.ts). */
export type StepIcon =
  | 'bed' | 'brush' | 'water' | 'shower' | 'skincare' | 'sunlight' | 'walk' | 'run'
  | 'gym' | 'yoga' | 'meditate' | 'read' | 'journal' | 'clean' | 'food' | 'sleep'
  | 'study' | 'work' | 'music' | 'phone' | 'vitamins' | 'stretch' | 'breathe' | 'generic';

export interface RoutineStep {
  id: string;
  title: string;
  minutes: number;
  done: boolean;
  /**
   * v8: minutes after the routine's anchor (wake-up for a morning routine) when this step starts.
   * When missing, the step simply follows the previous one (sequential), so older routines keep
   * working and get clock times for free.
   */
  offsetMinutes?: number;
  /** v8: optional picture for the step card. Guessed from the title when missing. */
  icon?: StepIcon;
}

/** v8: what a routine's clock is anchored to. Morning routines default to the wake-up time, evening ones end at bedtime. */
export type RoutineAnchor = 'wake' | 'bed' | 'custom';

export interface Routine {
  id: string;
  title: string;
  period: 'Morning' | 'Evening';
  steps: RoutineStep[];
  lastResetDate: string;
  /** v5: when the routine was created (ISO). */
  createdAt?: string;
  /** v5: how many times every step was completed — the "I actually use this" counter. */
  completions?: number;
  /** v8: the clock anchor. Missing = `wake` for Morning and `bed` for Evening routines. */
  anchor?: RoutineAnchor;
  /** v8: fixed start time (HH:MM) when `anchor` is `custom`. */
  startTime?: string;
  /** v8: when false the routine has no clock (plain checklist). Default true — the clock is the point of v8. */
  timed?: boolean;
  /** v8: the coach opens a forcing check-in at each step's time (default true). */
  coach?: boolean;
  /** v8: weekdays the routine is for (0 = Sunday … 6 = Saturday). Empty = every day. */
  repeatDays?: number[];
}

export type MealType = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack';

export interface MealEntry {
  id: string;
  date: string; // YYYY-MM-DD
  type: MealType;
  description: string;
  calories?: number;
  proteinGrams?: number;
  carbsGrams?: number;
  fatGrams?: number;
  aiSummary?: string;
  time: string; // HH:MM 24h storage
  /** v8: a small photo of the meal (downscaled JPEG data URL kept inline — it is a thumbnail, the proof vault has the full one). */
  photoDataUrl?: string;
}

export interface DailyChecklist {
  bath?: boolean;
  skincareAm?: boolean;
  skincarePm?: boolean;
  makeBed?: boolean;
  openWindows?: boolean;
  cleanRoom?: boolean;
  sunlight?: boolean;
  coldShower?: boolean;
  stepsDone?: boolean;
  brushAm?: boolean;
  brushEve?: boolean;
  brushNight?: boolean;
  faceWashAm?: boolean;
  faceWashEve?: boolean;
  faceWashNight?: boolean;
}

export interface DailyMetrics {
  waterMl: number;
  /** v9: every drink with its time and amount — powers the hydration pattern. */
  waterLog?: WaterDrink[];
  sleepHours: number;
  sleepQuality: number; // 1-5
  mood: number; // 1-5 (0 = unset)
  energy: number; // 1-5 (0 = unset)
  workoutMinutes: number;
  workoutType: string;
  focusMinutes: number;
  screenTimeHours: number;
  gratitude: string;
  steps?: number;
  pagesRead?: number;
  skillMinutes?: number;
  spentAmount?: number;
  noSpend?: boolean;
  dailyChecklist?: DailyChecklist;
}

export interface MorningContract {
  date: string; // YYYY-MM-DD
  wins: string[];
  locked: boolean;
  signedAt: string; // ISO
}

export interface NightAudit {
  date: string; // YYYY-MM-DD
  keptWord: boolean;
  distraction: string;
  tomorrowWin: string;
  score: number;
  createdAt: string; // ISO
}

export type TriggerReason = 'Bored' | 'Tired' | 'Stressed' | 'Late Night' | 'Social';

export interface TriggerLog {
  id: string;
  timestamp: string; // ISO
  hour: number; // 0-23
  reason: TriggerReason;
  note: string;
  kind: 'urge' | 'defeated' | 'relapse';
}

export type ProofCategory =
  | 'Body Progress'
  | 'Wake Up'
  | 'Make Bed'
  | 'Workout'
  | 'Meal'
  | 'Brush Teeth'
  | 'Face Wash'
  | 'Book Reading'
  | 'Clean Room'
  | 'Shampoo'
  // ---- v5.5 "capture everything" ----
  | 'Memory'
  | 'Challenge'
  | 'Habit'
  | 'Focus'
  | 'Journal'
  | 'Skill'
  | 'Cold Shower'
  | 'Meditation';

/** What a capture belongs to (v5.5). */
export interface CaptureLink {
  kind: 'habit' | 'challenge' | 'review' | 'journal' | 'day';
  id?: string;
  /** Label shown in the gallery, e.g. "Day 12 of 30-Day Standard" or the habit title. */
  label?: string;
}

export interface ProofPhoto {
  id: string;
  date: string; // YYYY-MM-DD
  category: ProofCategory;
  mediaId?: string; // Stored inside IndexedDB for 100+ days without bloating localStorage
  dataUrl?: string; // Optional inline fallback thumbnail
  note: string;
  createdAt: string; // ISO
  aiVerified?: boolean;
  aiScore?: number;
  aiVerdict?: string;
  aiFeedback?: string;
  /** v5.5: the moment (ISO) is in createdAt; this is where the capture belongs. */
  link?: CaptureLink;
  /** v5.5: AI description of what the photo shows (generic categories). */
  caption?: string;
  /** v5.5: local time label HH:MM when captured. */
  timeOfDay?: string;
}

export interface ShampooTracker {
  washDates: string[]; // YYYY-MM-DD sorted desc
  targetEveryDays: number; // e.g., 2, 3, or 4 days
}

// ---- v8: skincare (and the hygiene that belongs with it) ----

export type SkincarePeriod = 'AM' | 'PM';

export interface SkincareStep {
  id: string;
  title: string;
  /** Picture key (`StepIcon`), e.g. `skincare`, `brush`, `shower`. */
  icon?: StepIcon;
  period: SkincarePeriod;
  /** HH:MM — when the step belongs in the day (AM steps are anchored to the wake-up time). */
  time?: string;
  /** How long the step takes (seconds). */
  seconds?: number;
  /** Short how-to shown under the title. */
  hint?: string;
  /** A photo proof is offered when the step is ticked (face wash, …). */
  photo?: boolean;
  /** Built-in step (cannot be deleted, can be hidden). */
  builtin?: boolean;
  hidden?: boolean;
  /** Optional product name ("Niacinamide 10%"). */
  product?: string;
}

/** dateKey → stepId → ISO time the step was done. */
export type SkincareLogs = Record<string, Record<string, string>>;

export interface SkincareState {
  steps: SkincareStep[];
  logs: SkincareLogs;
  /** Once the default routine was seeded so an empty state is never re-seeded over the user's edits. */
  seeded?: boolean;
}

export interface BookReadingLog {
  date: string; // YYYY-MM-DD
  pages: number;
}

export interface BookEntry {
  id: string;
  title: string;
  author: string;
  currentPage: number;
  totalPages: number;
  completed: boolean;
  startedAt: string;
  logs: BookReadingLog[];
  /** v9: chapter map for the in-depth guides. */
  chapters?: BookChapter[];
  /** v9: photos of physical pages (with the text the AI read). */
  pages?: BookPagePhoto[];
  /** v9: an imported e-book (text kept in IndexedDB, chapters in memory while reading). */
  ebook?: EbookFile;
  coverDataUrl?: string;
  /** v9: the coach's running notes about the book. */
  aiNotes?: string;
}

export interface CustomAlarm {
  id: string;
  label: string;
  time: string; // HH:MM 24h storage
  enabled: boolean;
  soundId?: string; // IndexedDB song key
  soundName?: string;
  boostGain?: number; // 1.0 - 2.8 Web Audio overdrive multiplier
  hardUnlock?: boolean;
  /** v5: weekdays the alarm rings on (0 = Sunday … 6 = Saturday). Empty = every day. */
  repeatDays?: number[];
  /** v5: when the alarm was created (ISO). */
  createdAt?: string;
  /** v5: how many times the alarm rang and was solved. */
  solvedCount?: number;
  /** v5: days the alarm rang but was not solved by the time it was due (missed). */
  missedCount?: number;
}

export interface WorkoutLogEntry {
  id: string;
  date: string; // YYYY-MM-DD
  exerciseId: string;
  exerciseName: string;
  category: string;
  amount: number; // reps or seconds
  unit: 'reps' | 'sec';
  sets: number;
  calories: number;
  timestamp: string; // ISO
}

export interface ExpenseEntry {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number;
  label: string;
  category: 'Food' | 'Needs' | 'Impulse' | 'Bills' | 'Other';
  createdAt: string; // ISO
}

export interface BodyMeasurement {
  id: string;
  date: string; // YYYY-MM-DD
  weightKg: number;
  waistCm?: number;
  chestCm?: number;
  armsCm?: number;
}

export interface ChallengeState {
  id: string;
  title: string;
  targetDays: 7 | 30 | 75;
  startDate: string; // YYYY-MM-DD
  rules: string[];
  checkIns: Record<string, boolean>; // dateKey -> completed
  resets: number;
}

/** v5.5 multi-challenge system. */
export type ChallengeCategory = 'discipline' | 'health' | 'fitness' | 'mind' | 'digital' | 'custom';
/**
 * strict: one missed day restarts the run (75 Hard / "Hard Mode").
 * flexible: up to 3 missed days ("free days") and explicit rest days are allowed — the challenge
 * simply extends; one missed day never erases the work (the forgiving model users keep).
 */
export type ChallengeMode = 'strict' | 'flexible';
export type ChallengeDayStatus = 'done' | 'rest' | 'free';
export type ChallengeStatus = 'active' | 'completed' | 'failed' | 'abandoned';

export interface Challenge {
  id: string;
  title: string;
  days: number;
  category: ChallengeCategory;
  mode: ChallengeMode;
  /** First day of the current run (YYYY-MM-DD). */
  startDate: string;
  /** Moment the start button was pressed — powers the live timer. */
  startedAt: string; // ISO
  rules: string[];
  templateId?: string;
  /** dateKey → status. A date between startDate and yesterday with no entry counts as missed. */
  log: Record<string, ChallengeDayStatus>;
  resets: number;
  /** Farthest run reached before a restart (strict mode). */
  bestRun: number;
  status: ChallengeStatus;
  endedAt?: string; // ISO
  /** Farthest completed day count when it ended (completed → days). */
  finalDays?: number;
  /** dateKey → proof id: the photo taken for that day. */
  photos?: Record<string, string>;
  lastCheckInAt?: string; // ISO
  createdAt: string; // ISO
}

export interface ExerciseOverloadEntry {
  bonusReps: number;
  cleanSets: number;
  lastUpdated: string;
}

export interface QuitHabit {
  id: string;
  title: string;
  category: 'Smoking' | 'Nail Biting' | 'TV' | 'Bad Scroll' | 'Substance' | 'Other';
  startedAt: string; // ISO timestamp for live clean clock
  dailyCost: number; // $ saved per clean day
  dailyMinutesWasted: number; // minutes reclaimed per clean day
  cravingsDefeated: number;
  resets: number;
  why: string; // personal oath read aloud during cravings
  replacement: string; // immediate replacement behavior
  /** v2: longest clean streak ever reached (days). */
  bestStreak?: number;
  /** v2: milestones (1, 3, 7, 14, 30, 60, 90 days) already celebrated. */
  milestonesHit?: number[];
  /** v2: step-by-step urge protocol the user follows when a craving hits. */
  protocol?: string[];
  /** v2: for digital habits — daily allowed minutes before the app warns. */
  dailyLimitMinutes?: number;
  /** v2: daily commitment text re-read each morning ("I will not … today because …"). */
  commitment?: string;
  /** v2: what to do in the first 24h after a slip (recovery plan). */
  recoveryPlan?: string;
}

/** v2 medicines: which food rule a dose follows. */
export type FoodTiming = 'before' | 'after' | 'with' | 'any';

export interface Medicine {
  id: string;
  name: string;
  dose: string; // e.g. "1 tablet (500 mg)"
  purpose?: string; // why it is taken (shown to the AI for analysis)
  times: string[]; // HH:MM, 24-hour
  foodTiming: FoodTiming;
  /** Minutes before/after food (used for `before` / `after`). */
  foodOffsetMinutes: number;
  /** Weekdays (0 = Sunday … 6 = Saturday). Empty = every day. */
  weekdays?: number[];
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD (open-ended when missing)
  /** Units left in the pack (tablets / capsules). Optional stock tracking. */
  stock?: number;
  /** Units consumed per dose (default 1). */
  stockPerDose?: number;
  notes?: string;
  enabled: boolean;
  createdAt: string; // ISO
}

export type DoseStatus = 'taken' | 'skipped';

/** medicationLogs[dateKey][`${medicineId}@${HH:MM}`] = taken | skipped */
export type MedicationLog = Record<string, Record<string, DoseStatus>>;

/** v2 music scopes — an uploaded track "only stays" in the sections it belongs to. */
export type MusicScope = 'workout' | 'cardio' | 'yoga' | 'meditation' | 'focus' | 'sleep' | 'general';

export interface MusicTrack {
  id: string;
  name: string;
  scope: MusicScope;
  mediaId: string; // IndexedDB key (binary never lives in localStorage)
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  addedAt: string; // ISO
  /** Optional AI tag the agent can match ("hype", "calm", "lofi", "nature"). */
  tags?: string[];
}

export type ScriptKind =
  | 'motivation'
  | 'morning'
  | 'night'
  | 'bedtime'
  | 'workout'
  | 'meditation'
  | 'breathing'
  | 'habit'
  | 'custom';

export interface ScriptSection {
  label: string;
  text: string;
  /** Extra pause after this section while the TTS reader plays it. */
  pauseAfterSec?: number;
}

/** v2 AI Script Library: the agent writes a script, the TTS reads it aloud like a coach. */
export interface Script {
  id: string;
  title: string;
  kind: ScriptKind;
  text: string;
  sections?: ScriptSection[];
  voiceStyle?: string;
  durationMin: number;
  createdAt: string; // ISO
  source: 'ai' | 'user';
  favorite?: boolean;
  playCount?: number;
  lastPlayedAt?: string; // ISO
  /** v9: play this script every N minutes while the app is open (0 / undefined = only on demand). */
  repeatEveryMin?: number;
}

export type ActivityVerdict = 'good' | 'neutral' | 'bad' | 'unclear';

/** v2 "What are you doing right now?" sample written by the coach's check-ins. */
export interface ActivitySample {
  id: string;
  at: string; // ISO
  date: string; // YYYY-MM-DD
  hour: number; // 0-23
  activity: string;
  verdict: ActivityVerdict;
  note?: string;
  /** Short coach reaction saved with the sample. */
  coachReply?: string;
  source: 'user' | 'ai';
}

/** v2 cached AI coaching lines so the coach speaks even when offline / over budget. */
export interface AiLineCache {
  /** `${dateKey}` -> lines keyed by `${kind}:${key}` */
  days: Record<string, Record<string, string>>;
}

export interface HealthBooster {
  id: string;
  title: string;
  dose: string;
  timing: 'Morning' | 'Afternoon' | 'Evening' | 'Anytime';
  benefit: string;
  /** v5: when the booster was added (ISO). */
  createdAt?: string;
}

export interface BedEscapeState {
  inBedNow: boolean;
  lastStatusAt: string; // ISO
  escapesToday: Record<string, number>; // dateKey -> times got out of bed
  minutesOutToday: Record<string, number>; // dateKey -> active minutes out of bed
  phoneOutOfBedRule: boolean;
  noTvInBedRule: boolean;
  bedEscapeStreak: number;
  lastEscapeDate: string;
  bedAlertIntervalMin: number;
}

export interface FocusSession {
  id: string;
  date: string; // YYYY-MM-DD
  minutes: number;
  mode: 'Focus' | 'Deep' | 'Short Break' | 'Long Break';
  taskTitle: string;
  completedAt: string;
}

export interface JournalEntry {
  id: string;
  date: string; // YYYY-MM-DD
  mood: number; // 1-5
  win: string;
  lesson: string;
  gratitude: string;
  note: string;
  createdAt: string;
}

export interface ModuleToggles {
  water: boolean;
  sleep: boolean;
  mood: boolean;
  workout: boolean;
  counters: boolean;
  routines: boolean;
  focus: boolean;
  journal: boolean;
  medicines?: boolean;
  music?: boolean;
  scripts?: boolean;
}

/** v2 AI gateway: what a profile is allowed to serve. Routing picks the best profile per capability. */
export type AiCapability = 'chat' | 'vision' | 'tts' | 'stt';

/**
 * `gemini` uses the native Google SDK; `openai` speaks the OpenAI-compatible REST protocol (GLM, Groq,
 * OpenRouter, …); `speechify` is the neural voice service (TTS only, see services/voices.ts).
 */
export type AiProviderKind = 'gemini' | 'openai' | 'speechify';

export interface AiProfile {
  id: string;
  label: string;
  provider: AiProviderKind;
  /** OpenAI-compatible base URL (…/v1). Ignored for Gemini. */
  baseUrl: string;
  apiKey: string;
  /** Chat + vision model id. */
  model: string;
  /** Text-to-speech model for OpenAI-compatible providers (e.g. playai-tts, tts-1). Speechify: simba-3.5. */
  ttsModel?: string;
  /** Speechify output format (e.g. mp3_24000_64). Ignored elsewhere. */
  ttsFormat?: string;
  /** Voice name for the TTS model. */
  ttsVoice?: string;
  /** Speech-to-text model (e.g. whisper-large-v3-turbo). */
  sttModel?: string;
  /** Vision model override when the chat model cannot see images (e.g. glm-4v-flash). */
  visionModel?: string;
  caps: AiCapability[];
  enabled: boolean;
  /** Lower is tried first inside the same tier. */
  priority: number;
  tier: 'free' | 'paid';
  /** Optional per-profile daily token cap. */
  maxTokensPerDay?: number;
  notes?: string;
}

export interface AiProfileUsage {
  requests: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  lastUsedAt?: string; // ISO
  lastError?: string;
  lastErrorAt?: string; // ISO
  /** Timestamp until which the router skips this profile (quota / bad key cooldown). */
  cooldownUntil?: number;
  /** v9: when the cooldown started (a per-minute rate limit may be retried after a minute). */
  cooldownStartedAt?: number;
  /** v9: the whole day's quota is gone (not only the per-minute window). */
  cooldownDaily?: boolean;
  /** ISO date of the daily counters below (reset when the day changes). */
  day?: string;
  todayTokens?: number;
  todayRequests?: number;
  /** v5.6: calendar month (YYYY-MM) of `voiceChars`. */
  voiceMonth?: string;
  /** v5.6: characters a Speechify key billed this month — the router prefers the least-used key. */
  voiceChars?: number;
}

/** v5.6: free characters per month on one Speechify Free API key (Speechify's published plan, October 2026). */
export const SPEECHIFY_FREE_MONTH_CHARS = 500_000;

export interface AiDailyUsage {
  date: string; // YYYY-MM-DD
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

export type AiRouterSettings = {
  /** Rotate to the next profile when one hits its quota or errors (default true). */
  aiAutoRotate?: boolean;
  /** Daily total token budget across profiles (default 150k). Background coaching stops above it. */
  aiDailyTokenBudget?: number;
  /** Compact prompts, short histories and max-token limits (default true). */
  aiSmartTokens?: boolean;
};

export type TrainingDiscipline =
  | 'Calisthenics'
  | 'Home & Wall'
  | 'Bed Workout'
  | 'Yoga'
  | 'Stretching'
  | 'Meditation';

// ---- v3 ----
export type Strictness = 'relaxed' | 'normal' | 'hard' | 'extreme';

/** "If I break X, consequence Y" — checked daily and by the Night Audit. */
export interface Stake {
  id: string;
  rule: string;
  penalty: string;
  category: 'Health' | 'Focus' | 'Money' | 'Sleep' | 'Habit' | 'Other';
  active: boolean;
  misses: number;
  createdAt: string; // ISO
}

export type StakeVerdict = 'kept' | 'broke';
/** stakeLogs[dateKey][stakeId] = kept | broke */
export type StakeLog = Record<string, Record<string, StakeVerdict>>;

export interface PenaltyEntry {
  id: string;
  date: string; // YYYY-MM-DD
  stakeId?: string;
  label: string;
  /** Optional money value of the penalty (e.g. fine to your savings jar). */
  amount?: number;
  createdAt: string; // ISO
}

export type RewardRequirement = 'streak' | 'cleanDays' | 'score' | 'checkins';

export interface Reward {
  id: string;
  title: string;
  requirementType: RewardRequirement;
  requirementValue: number;
  /** Optional habit / quit-clock title the streak or clean days refer to. */
  subject?: string;
  claimed: boolean;
  claimedAt?: string; // ISO
  createdAt: string; // ISO
}

export interface FastingState {
  enabled: boolean;
  /** Eating window (24h). Fasting is everything outside it. */
  windowStart: string; // HH:MM
  windowEnd: string; // HH:MM
  /** Planned fast length in hours (default 16). */
  targetHours: number;
}

export interface FastLog {
  hours: number;
  startedAt?: string; // ISO
  endedAt: string; // ISO
}

/** fastLogs[dateKey] = completed fast logged that day */
export type FastLogs = Record<string, FastLog>;

export interface WorkoutPlanDay {
  title: string;
  exerciseIds: string[];
  sets: number;
  reps: number;
}

export interface WorkoutPlan {
  goal: 'strength' | 'fatloss' | 'flexibility' | 'endurance';
  level: 'beginner' | 'intermediate' | 'advanced';
  /** weekday 0 (Sun) … 6 (Sat) → session; empty array = rest day */
  days: Record<string, WorkoutPlanDay | null>;
  notes?: string;
  createdAt: string; // ISO
}

export type DayPlanCategory =
  | 'Water'
  | 'Breathing'
  | 'Gym'
  | 'Focus'
  | 'Sleep'
  | 'Stoic'
  | 'Meal'
  | 'Care'
  | 'Room'
  | 'Wake'
  | 'Posture'
  | 'Medicine'
  | 'Activity'
  | 'General';

export interface DayPlanItem {
  time: string; // HH:MM
  title: string;
  category: DayPlanCategory;
  aiNote?: string;
  reminderId?: string;
}

export type DayPlan = Record<string, DayPlanItem[]>; // dateKey → items

export type AgentMemoryCategory = 'goal' | 'struggle' | 'preference' | 'health' | 'routine' | 'other';

/** Something the coach learned about the user (facts the agent judges worth keeping). */
export interface AgentMemoryEntry {
  id: string;
  fact: string;
  category: AgentMemoryCategory;
  createdAt: string; // ISO
  source: 'ai' | 'user';
  /** Relevance score so the prompt only carries the most useful facts (0-100). */
  importance?: number;
}

export interface WeeklyReview {
  id: string;
  /** ISO week key like "2026-W01" */
  weekKey: string;
  title: string;
  summary: string;
  wins: string[];
  misses: string[];
  plan: string[];
  createdAt: string; // ISO
  /** Script created to read the review aloud (Script Library). */
  scriptId?: string;
}

/** Per-day counts of surprise audits already run. */
export type AuditLog = Record<string, number>;

export interface RefillState {
  /** medicineId → stock level when the user was last notified (re-notify only after a change). */
  notifiedAtStock: Record<string, number>;
}

export interface TrainingSlot {
  id: string;
  label: 'Morning' | 'Evening' | 'Night';
  time: string; // HH:MM 24h storage
  discipline: TrainingDiscipline;
  enabled: boolean;
  /** v5: when the slot was added (ISO). */
  createdAt?: string;
}

export type AccentId = 'teal' | 'ocean' | 'violet' | 'emerald';

export interface UserSettings {
  name: string;
  theme: ThemeMode;
  waterGoalMl: number;
  sleepGoalHours: number;
  focusGoalMinutes: number;
  workoutGoalMinutes: number;
  calorieGoal?: number;
  proteinGoalGrams?: number;
  screenTimeLimitHours?: number;
  screenTimeAlertEnabled?: boolean;
  talkativeCoach?: boolean;
  voiceName: VoiceName;
  ttsEngine?: TTSEngine;
  localVoiceURI?: string;
  localVoiceRate?: number;
  localVoicePitch?: number;
  autoSpeak: boolean;
  soundAlerts: boolean;
  // Discipline, Sleep Schedule & Alarm
  wakeTime: string; // HH:MM 24h storage
  bedTime: string; // HH:MM 24h storage
  alarmEnabled: boolean;
  alarmLabel: string;
  alarmBoostGain?: number; // 1.0 - 2.8 loudness overdrive
  alarmSoundId?: string;
  alarmSoundName?: string;
  strictCheckIn: boolean;
  batteryAlerts: boolean;
  nightGuard: boolean;
  stoicAutoVoice: boolean;
  hourlyChime: boolean;
  liteMode?: boolean;
  dailyBudget?: number;
  savingsGoal?: number;
  savingsCurrent?: number;
  readingGoalPages?: number;
  skillGoalMinutes?: number;
  frictionDelaySeconds?: number;
  trainingSchedule?: TrainingSlot[];
  /** User's own Gemini API key — used when the app runs without the Express server (APK / static hosting). v2 migrates it into an AI profile. */
  geminiApiKey?: string;
  /** Set once the user has seen the one-time AI setup prompt. */
  aiSetupDismissed?: boolean;
  /** v2: migration of geminiApiKey into the multi-provider profile list is done. */
  aiProfilesMigrated?: boolean;
  // ---- v2 AI router ----
  aiAutoRotate?: boolean;
  aiDailyTokenBudget?: number;
  aiSmartTokens?: boolean;
  /** Local phone TTS volume 0..1 (default 1). */
  localVoiceVolume?: number;
  /** Speak long texts in chunks so Android never stalls mid-sentence (default true). */
  localVoiceChunking?: boolean;
  // ---- v2 music ----
  musicVolume?: number; // 0..1, default 0.7
  autoWorkoutMusic?: boolean; // start workout-scope music when a set starts (default true)
  coachDucksMusic?: boolean; // lower music while the coach speaks (default true)
  // ---- v2 activity check-ins ("What are you doing now?") ----
  activityCheckinEnabled?: boolean; // default true
  activityCheckinMinutes?: number; // interval while app is open (default 90; 0 = off)
  activityCheckinVoice?: boolean; // ask out loud (default true)
  activityCheckinQuietHours?: boolean; // never ask inside the sleep window (default true)
  // ---- v2 background coach ----
  backgroundCoachEnabled?: boolean; // pre-generate AI lines for notifications (default true)
  nudgeEveryMinutes?: number; // 0 = off; 60 / 120 / 180 = proactive "what now" notification
  aiNudgesOnlyWhenCharging?: boolean; // default false
  // ---- v2 place mode (manual, no GPS tracking) ----
  placeMode?: 'Home' | 'Gym' | 'Office' | 'School' | 'Outside' | 'Other';
  // ---- v2 screen reality (Android usage stats) ----
  phoneRealityEnabled?: boolean; // default false — needs Usage Access
  phoneRealityPerAppLimits?: Record<string, number>; // package -> minutes/day
  // ---- v4 ----
  /** Accent colour for every teal-* utility (default teal). */
  accent?: AccentId;
  // ---- v3 ----
  /** Data shape version: 3 from this release on. Absent on data saved by v1/v2. */
  schemaVersion?: number;
  /** First-day wizard completed (existing users count as onboarded). */
  onboarded?: boolean;
  strictness?: Strictness;
  /** Coach decides what to do at check-in intervals (speak / ask / remind) instead of always asking. */
  coachInitiative?: boolean;
  /** Ask the AI for a personal nudge line when a coach rule fires (budget-aware) instead of the static line. */
  aiPersonalNudges?: boolean;
  /** Wind-down nudge at bedtime −60 and a dimming, locked screen at bedtime −30. */
  digitalSunset?: boolean;
  /** Random strict photo-proof check-ins (default on for Hard / Extreme strictness). */
  surpriseAudits?: boolean;
  /** Daily protein goal follows the latest body weight (1.8 g / kg) when on. */
  proteinByWeight?: boolean;
  /** More water (+500 ml goal) on hot days (≥ 30 °C). */
  waterByHeat?: boolean;
  haptics?: boolean;
  /** Lock the app on launch with a PIN (hash lives outside backups). */
  pinLockEnabled?: boolean;
  modules: ModuleToggles;
  // ---- v5 clock & tracking ----
  /** `auto` (default) reads the time zone from your location; `device` uses the phone's own zone. */
  clockMode?: 'auto' | 'device';
  /** Last detected IANA time zone from location (cached so the clock is right before GPS answers). */
  timeZone?: string;
  /** Last detected coordinates, kept only to avoid re-asking GPS for the same spot. */
  locationLat?: number;
  locationLon?: number;
  locationDetectedAt?: string; // ISO
  /** Correct the clock with network time when the device clock looks wrong (default true). */
  networkTimeSync?: boolean;
  /** Minutes a reminder may stay un-done after its time before it counts as missed (default 15). */
  missedGraceMinutes?: number;
  /** Track missed reminders and habits (default true). */
  missedTracking?: boolean;
  /** v7: when a reminder is missed, the coach schedules a one-off "Catch up" reminder later the same day (default true). */
  autoFollowUpMissed?: boolean;
  /** v7: when a photo-proven habit (making the bed, face wash…) is logged without its photo, offer the camera (default true). */
  photoPrompts?: boolean;
  /** v5: language for speech-to-text (BCP-47, default en-US). */
  sttLanguage?: string;
  /** v5: true once the user picked a TTS engine themselves (older data had the device voice as an untouched default). */
  ttsEngineChosen?: boolean;
  /** v5: also use the device's built-in voice when the AI voice is unavailable (offline / over quota). Off by default. */
  localVoiceFallback?: boolean;
  /** v5.4: coach speaking pace 0.8–1.2 (default 1). Applied at playback so every voice engine honours it. */
  coachPace?: number;
  /** v5.4: highlight each word of the reply while the coach speaks it (default true). */
  coachCaptions?: boolean;
  /** v5.4: true once the user picked the coach voice themselves (the default may otherwise be migrated). */
  voicePicked?: boolean;
  /** v5.4: set once the untouched v5.3 default voice (Charon) was moved to the measured best male voice. */
  voice54Migrated?: boolean;
  /** v5.4 (experimental): while a Voice Talk reply is playing, start speaking to interrupt the coach (default off). */
  voiceInterrupt?: boolean;
  /** v5.3: when Core was first installed (ISO) — powers the "20 days 2 h 25 m" timer. */
  installedAt?: string;
  /** v5: interface sound effects (default true). */
  sfx?: boolean;
  /** v5: sound-effects volume 0..1 (default 0.6). */
  sfxVolume?: number;
  // ---- v8 ----
  /** v8: the coach opens a forcing check-in when a timed routine step starts (default true). */
  routineNudge?: boolean;
  /** v8: show the floating voice bubble on every page (default true). */
  voiceBubble?: boolean;
  /** v8: Android "draw over other apps" bubble that stays while other apps are open (default false until granted). */
  voiceBubbleOverlay?: boolean;
  /** v8: speak charger events — connected, full, removed (default true). */
  chargerAnnouncements?: boolean;
  /** v8: the coach may move flexible schedule events when the day changes (default true). */
  smartSchedule?: boolean;
  /** v8: daily "what's next" briefing at wake-up (default true). */
  dayBriefing?: boolean;
  // ---- v9 ----
  /** v9: the coach checks the whole app on its own and acts (reminders into gaps, spoken nudges). Default true. */
  coachAutopilot?: boolean;
  /** v9: reminders get a fresh AI line spoken at their time (default true). */
  aiReminderLines?: boolean;
  /** v9: the voice bubble's mini panel offers recent scripts. Default true. */
  bubbleScripts?: boolean;
  /** v9: scripts with a repeat interval play while the app is open (default true). */
  scriptIntervals?: boolean;
}

/** v9: one drink of water (or any fluid) at a moment. */
export interface WaterDrink {
  at: string; // ISO
  ml: number;
}

/** v9: what the coach did on its own initiative, so each nudge fires once and the user can see it. */
export interface CoachLogEntry {
  id: string;
  /** Initiative id (`hydrate:gap`). */
  initiative: string;
  kind: 'reminder' | 'speak' | 'task';
  line: string;
  why: string;
  at: string; // ISO
  /** The reminder it created (so it can be undone). */
  reminderId?: string;
  /** For task nudges: the tasks it pointed at. */
  taskIds?: string[];
}

export interface CoreData {
  version: number;
  settings: UserSettings;
  habits: Habit[];
  // habitLogs[dateKey][habitId] = number (1 for boolean done, or numeric value)
  habitLogs: Record<string, Record<string, number>>;
  dailyLogs: Record<string, DailyMetrics>;
  counters: Counter[];
  tasks: Task[];
  goals: Goal[];
  routines: Routine[];
  reminders: Reminder[];
  focusSessions: FocusSession[];
  journal: JournalEntry[];
  meals: MealEntry[];
  contracts?: Record<string, MorningContract>;
  nightAudits?: NightAudit[];
  triggers?: TriggerLog[];
  proofs?: ProofPhoto[];
  expenses?: ExpenseEntry[];
  measurements?: BodyMeasurement[];
  challenge?: ChallengeState | null;
  exerciseOverload?: Record<string, ExerciseOverloadEntry>;
  quitHabits?: QuitHabit[];
  healthBoosters?: HealthBooster[];
  boosterLogs?: Record<string, Record<string, boolean>>;
  bedEscape?: BedEscapeState;
  shampoo?: ShampooTracker;
  books?: BookEntry[];
  customAlarms?: CustomAlarm[];
  workoutLogs?: WorkoutLogEntry[];
  // ---- v2 ----
  medicines?: Medicine[];
  medicationLogs?: MedicationLog;
  musicTracks?: MusicTrack[];
  scripts?: Script[];
  activitySamples?: ActivitySample[];
  aiLines?: AiLineCache;
  /** v2 app-usage snapshots (per-day, per-package foreground minutes) when Phone Reality is on. */
  appUsage?: Record<string, Record<string, number>>;
  // ---- v3 ----
  stakes?: Stake[];
  stakeLogs?: StakeLog;
  penalties?: PenaltyEntry[];
  rewards?: Reward[];
  fasting?: FastingState;
  fastLogs?: FastLogs;
  workoutPlan?: WorkoutPlan | null;
  dayPlans?: DayPlan;
  agentMemory?: AgentMemoryEntry[];
  weeklyReviews?: WeeklyReview[];
  audits?: AuditLog;
  refill?: RefillState;
  shopping?: string[];
  // ---- v4 ----
  /** Badge unlocks the user has already been told about ({ id, at }). */
  rankLog?: RankLogEntry[];
  // ---- v5 ----
  /** v5: per-day outcome of every reminder occurrence (done / missed / skipped). */
  reminderLogs?: ReminderLogs;
  /** v5: intraday snapshots that power the candlestick chart (pruned to ~120 days). */
  scoreSamples?: ScoreSamples;
  /** v5.3: quitId → dateKey → ISO — the "I renew my pledge today" ritual (I-Am-Sober style). */
  quitPledges?: Record<string, Record<string, string>>;
  /** v5.3: milestone days (1, 3, 7…) already celebrated, per quit clock. */
  quitMilestonesSeen?: Record<string, number[]>;
  // ---- v5.5 ----
  /** v5.5: every challenge (active, finished, abandoned). Legacy `challenge` is migrated in. */
  challenges?: Challenge[];
  /** dateKey → the evening review of that day. */
  dayReviews?: Record<string, DayReview>;
  /** `${dateKey}:${habitId}` → note / rating / photo kept with a completion. */
  habitDetails?: Record<string, HabitCompletionDetail>;
  /** ISO of the last time a challenge milestone fanfare played (so it plays once). */
  lastChallengeCelebration?: string;
  // ---- v8 ----
  /** v8: the smart schedule — events the user or the coach placed on the day. */
  schedule?: ScheduleEvent[];
  /** v8: the skincare routine and its logs. */
  skincare?: SkincareState;
  /** v8: `${dateKey}:${routineId}:${stepId}` → ISO — when a routine step's forcing check-in was opened. */
  routineNudgeLog?: Record<string, string>;
  // ---- v9 ----
  /** v9: per-drink water history (`dateKey → drinks`). */
  waterLog?: Record<string, WaterDrink[]>;
  /** v9: the coach's own actions (newest first, kept to ~200). */
  coachLog?: CoachLogEntry[];
  /** v9: reading studio — page photos and e-book files live in IndexedDB (`mediaDb`), their text here. */
  bookNotes?: Record<string, string>;
  // ---- v10 ----
  /** v10: the 3D avatar — the user's look choices and the body profile from the photo. */
  avatar?: AvatarData;
}

// ---- v10: the avatar ----

export type AvatarSkin = 'Light' | 'Tan' | 'Dark' | 'Old' | 'Tired';

export interface AvatarLook {
  hair: 'short01' | 'short02' | 'short03' | 'short04' | 'bald';
  brows: '01' | '02' | '03';
  skin: AvatarSkin;
  eyes: 'Brown' | 'Brownlight' | 'Blue' | 'Green' | 'Grey';
}

/** What the AI (or the user) says the body looks like — the anchor the daily balance slowly moves. */
export type AvatarMuscleLevel = 'low' | 'average' | 'high' | 'very_high';
export type AvatarMusclePart = 'chest' | 'shoulders' | 'arms' | 'back' | 'core' | 'legs';

export interface BodyProfile {
  /** Estimated body fat percentage. */
  bodyFatPct?: number;
  muscle: AvatarMuscleLevel;
  /** v10: muscle per body part from the photo (a part that was not judged is left out). */
  muscleByPart?: Partial<Record<AvatarMusclePart, AvatarMuscleLevel>>;
  /** 0..1 — how sure the assessor was about the photo. */
  confidence?: number;
  build: 'slim' | 'average' | 'broad';
  /** Where fat sits, 0..1. */
  belly: number;
  posture: 'slouched' | 'neutral' | 'upright';
  notes?: string;
  updatedAt: string;
  source: 'photo' | 'manual';
}

export interface AvatarData {
  look?: AvatarLook;
  profile?: BodyProfile | null;
}

// ---- v9: the reading studio ----

export interface ChapterGuide {
  summary: string;
  keyPoints: string[];
  actions: string[];
  questions: string[];
}

export interface BookChapter {
  id: string;
  title: string;
  startPage: number;
  endPage: number;
  /** AI-written in-depth guide of the chapter (cached until the text changes). */
  guide?: ChapterGuide;
}

export interface BookPagePhoto {
  id: string;
  page: number;
  /** IndexedDB key of the image (full size); `thumb` is a small inline data URL for the list. */
  mediaId?: string;
  thumb?: string;
  /** Text the AI read on the page (OCR), so the coach can answer without the image. */
  text?: string;
  /** AI notes: what the page says and why it matters. */
  note?: string;
  createdAt: string; // ISO
}

export interface EbookFile {
  id: string;
  name: string;
  /** IndexedDB key of the raw file (txt / epub / html / md). */
  mediaId: string;
  mimeType: string;
  sizeBytes: number;
  addedAt: string; // ISO
  /** Reading position: chapter index and the character offset inside it. */
  chapterIdx?: number;
  charIdx?: number;
}

/** v5: data shape version written by this release. */
export const SCHEMA_VERSION = 5;

export interface RankLogEntry {
  id: string;
  at: string; // ISO
}
