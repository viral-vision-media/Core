/**
 * v6: imperative handle from the app shell (App.tsx) into the always-on coach provider.
 * App renders the provider as a child, so it cannot read the coach's React context — this bridge
 * lets reminders, navigation and other shell events reach the live voice session without prop drilling.
 */
export interface CoachBridge {
  /** A Gemini Live session is open right now. */
  isLive(): boolean;
  /** Coach audio or Voice Talk is active (Live session, Voice Talk, or a spoken reply playing). */
  isVoiceActive(): boolean;
  /** Send a text cue to the live model (e.g. "a reminder fired — tell the user in one line"). */
  cue(text: string): void;
  /** Tell the live model what the user is looking at / did, without it being spoken as a reply. */
  pushContext(text: string): void;
  /**
   * The shell is about to speak a line of its own (a reminder, a cue) while Voice Talk is
   * listening: pause the listener so it does not transcribe that line as a command, register the
   * text as "our own voice" for the echo guard, and re-arm once the line has finished.
   */
  announceSpokenLine(text: string): void;
  /** Open the Coach page (used by the floating bar). */
  openCoach(): void;
  /** v8: start a hands-free Voice Talk session from anywhere (the bubble, a native launch action). */
  startTalk(): void;
  /** v8: end every voice session (Live, Voice Talk, spoken reply). */
  stopVoice(): void;
  /** v8: true while Voice Talk is listening. */
  isTalking(): boolean;
}

let bridge: CoachBridge | null = null;

export function setCoachBridge(next: CoachBridge | null): void {
  bridge = next;
}

export function getCoachBridge(): CoachBridge | null {
  return bridge;
}

/** Human page names for context cues ("the user is now on the Tasks page"). */
export const PAGE_LABELS: Record<string, string> = {
  today: 'Today (home)',
  discipline: 'Discipline HQ',
  quit: 'Quit Tracker',
  habits: 'Habits',
  counters: 'Counters',
  tasks: 'Tasks',
  routines: 'Routines',
  goals: 'Goals',
  water: 'Water',
  breathing: 'Breathing',
  gym: 'Gym / Workout',
  sleep: 'Sleep',
  meals: 'Meals',
  timers: 'Timers',
  reminders: 'Reminders',
  ai: 'Coach',
  charts: 'Charts',
  focus: 'Focus',
  journal: 'Journal',
  journey: 'Journey',
  settings: 'Settings',
  medicines: 'Medicines',
  music: 'Music',
  scripts: 'Scripts',
  // v8
  schedule: 'Smart schedule',
  skincare: 'Skincare & hygiene',
};
