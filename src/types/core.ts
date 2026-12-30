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
  | 'settings';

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
  | 'General';

// Male-only grounded coach voices
export type VoiceName = 'Charon' | 'Fenrir' | 'Puck';
export type TTSEngine = 'local' | 'hybrid' | 'gemini';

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
}

export interface Habit {
  id: string;
  title: string;
  category: HabitCategory;
  type: 'boolean' | 'target';
  target: number;
  unit: string;
  createdAt: string;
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
}

export interface RoutineStep {
  id: string;
  title: string;
  minutes: number;
  done: boolean;
}

export interface Routine {
  id: string;
  title: string;
  period: 'Morning' | 'Evening';
  steps: RoutineStep[];
  lastResetDate: string;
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
  | 'Wake Up'
  | 'Make Bed'
  | 'Workout'
  | 'Meal'
  | 'Brush Teeth'
  | 'Face Wash'
  | 'Book Reading'
  | 'Clean Room'
  | 'Shampoo';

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
}

export interface ShampooTracker {
  washDates: string[]; // YYYY-MM-DD sorted desc
  targetEveryDays: number; // e.g., 2, 3, or 4 days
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
}

export interface HealthBooster {
  id: string;
  title: string;
  dose: string;
  timing: 'Morning' | 'Afternoon' | 'Evening' | 'Anytime';
  benefit: string;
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
}

export type TrainingDiscipline =
  | 'Calisthenics'
  | 'Home & Wall'
  | 'Bed Workout'
  | 'Yoga'
  | 'Stretching'
  | 'Meditation';

export interface TrainingSlot {
  id: string;
  label: 'Morning' | 'Evening' | 'Night';
  time: string; // HH:MM 24h storage
  discipline: TrainingDiscipline;
  enabled: boolean;
}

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
  /** User's own Gemini API key — used when the app runs without the Express server (APK / static hosting). */
  geminiApiKey?: string;
  /** Set once the user has seen the one-time AI setup prompt. */
  aiSetupDismissed?: boolean;
  modules: ModuleToggles;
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
}
