import { EXERCISES, type ExerciseSpec } from '../data/exercises';
import { MusicScope, NavTab } from '../types/core';
import { parseSpokenTime } from './date';

export type QuickCommandResult =
  | {
      kind: 'workout_reps';
      exercise: ExerciseSpec;
      count: number;
      estimatedMinutes: number;
      reply: string;
    }
  | {
      kind: 'water';
      amountMl: number;
      reply: string;
    }
  | {
      kind: 'journal';
      note: string;
      reply: string;
    }
  | {
      kind: 'task';
      title: string;
      reply: string;
    }
  | {
      kind: 'navigate';
      tab: NavTab;
      reply: string;
    }
  | {
      kind: 'booster';
      titleMatch: string;
      reply: string;
    }
  | {
      kind: 'bed_escape';
      mode: 'escape' | 'in_bed' | 'out_bed';
      reply: string;
    }
  | {
      kind: 'quit_craving';
      habitMatch: string;
      reply: string;
    }
  | {
      kind: 'panic';
      reply: string;
    }
  | {
      kind: 'bedtime';
      time: string;
      reply: string;
    }
  | {
      kind: 'wake';
      time: string;
      reply: string;
    }
  | {
      kind: 'music';
      stop: boolean;
      scope?: MusicScope;
      procedural?: 'epic' | 'calm' | 'focus' | 'sleep';
      reply: string;
    }
  | null;

const EXERCISE_ALIASES: Array<{ patterns: RegExp[]; id: ExerciseSpec['id'] }> = [
  { id: 'incline_pushups', patterns: [/\bincline\s+push[\s-]?ups?\b/i] },
  { id: 'decline_pushups', patterns: [/\bdecline\s+push[\s-]?ups?\b/i] },
  { id: 'pushups', patterns: [/\bpush[\s-]?ups?\b/i] },
  { id: 'chinups', patterns: [/\bchin[\s-]?ups?\b/i, /\bpull[\s-]?ups?\b/i] },
  { id: 'wall_sit', patterns: [/\bwall\s+sit\b/i] },
  { id: 'split_squats', patterns: [/\bsplit\s+squats?\b/i, /\bbulgarian\b/i] },
  { id: 'squats', patterns: [/\bleg\s+squats?\b/i, /\bsquats?\b/i] },
  { id: 'lunges', patterns: [/\blunges?\b/i] },
  { id: 'dips', patterns: [/\bdips?\b/i] },
  { id: 'bed_bridge', patterns: [/\bbed\s+(?:glute\s+)?bridges?\b/i] },
  { id: 'bridges', patterns: [/\bbridges?\b/i, /\bglute\s+bridges?\b/i] },
  { id: 'jumping_jacks', patterns: [/\bjumping\s+jacks?\b/i, /\bjacks?\b/i] },
  { id: 'burpees', patterns: [/\bburpees?\b/i] },
  { id: 'climbers', patterns: [/\bmountain\s+climbers?\b/i, /\bclimbers?\b/i] },
  { id: 'high_knees', patterns: [/\bhigh\s+knees?\b/i] },
  { id: 'plank', patterns: [/\bplanks?\b/i] },
  { id: 'crunches', patterns: [/\bcrunches?\b/i, /\bsit[\s-]?ups?\b/i] },
  { id: 'bed_knee_chest', patterns: [/\bknee[\s-]+to[\s-]+chest\b/i] },
  { id: 'bed_happy_release', patterns: [/\bbed\s+hip\b/i, /\bbed\s+release\b/i] },
  { id: 'bed_chest_open', patterns: [/\bbed\s+chest\b/i, /\bthoracic\b/i] },
  { id: 'vajrasana', patterns: [/\bvajrasana\b/i, /\bthunderbolt\b/i] },
  { id: 'happy_baby', patterns: [/\bhappy\s+baby\b/i] },
  { id: 'fish_pose', patterns: [/\bfish\s+pose\b/i] },
  { id: 'cobra', patterns: [/\bcobra\b/i] },
  { id: 'childs_pose', patterns: [/\bchild'?s?\s+pose\b/i] },
  { id: 'forward_fold', patterns: [/\bforward\s+fold\b/i, /\bhamstring\s+stretch\b/i] },
  { id: 'meditation', patterns: [/\bmeditat(e|ion)\b/i] },
];

export function matchExerciseByText(text: string): ExerciseSpec | null {
  for (const entry of EXERCISE_ALIASES) {
    if (entry.patterns.some((re) => re.test(text))) {
      return EXERCISES.find((e) => e.id === entry.id) || null;
    }
  }
  return null;
}

export function parseQuickLocalCommand(raw: string): QuickCommandResult {
  const text = raw.trim();
  if (!text) return null;

  // 1. Journal / Idea capture ("idea: ...", "note: ...", "i have an idea ...")
  const ideaMatch = text.match(/^(?:i\s+have\s+an?\s+idea|idea|note|journal)\s*[:,-]?\s+(.+)$/i);
  if (ideaMatch && ideaMatch[1].trim().length >= 3) {
    const note = ideaMatch[1].trim();
    return {
      kind: 'journal',
      note,
      reply: `Saved to your Journal: "${note}". Zero tokens used.`,
    };
  }

  // 1b. v2 zero-token settings: bedtime / wake time / music
  const timeLike = text.match(/^(?:set\s+)?(?:my\s+)?bed\s*time\s*(?:to|at)?\s*(.+)$/i);
  if (timeLike) {
    const time = parseSpokenTime(timeLike[1]);
    if (time) return { kind: 'bedtime', time, reply: `Bedtime set to ${time}. The sleep window and night guard follow it.` };
  }
  const wakeLike = text.match(/^(?:wake\s+me\s+up|wake\s+up|set\s+(?:my\s+)?wake(?:\s*up)?\s*(?:time|alarm)?\s*)(?:to|at)?\s*(.+)$/i);
  if (wakeLike) {
    const time = parseSpokenTime(wakeLike[1]);
    if (time) return { kind: 'wake', time, reply: `Hard wake alarm set to ${time}.` };
  }
  const musicMatch = text.match(/\b(play|start|stop|put\s+on)\b.*\bmusic\b/i) || text.match(/^play\s+(?:some\s+)?(epic|calm|focus|sleep|workout|meditation)\b/i);
  if (musicMatch) {
    const stop = /\b(stop|turn\s+off|kill|silence)\b/i.test(text);
    const procedural = /\b(epic|hype|pump|workout|gym)\b/i.test(text) ? 'epic' : /\b(calm|meditat|relax|zen|yoga)\b/i.test(text) ? 'calm' : /\b(focus|study|work)\b/i.test(text) ? 'focus' : /\b(sleep|drift|night)\b/i.test(text) ? 'sleep' : undefined;
    const scope: MusicScope | undefined = /\b(meditation|yoga)\b/i.test(text) ? 'meditation' : /\b(focus|study)\b/i.test(text) ? 'focus' : /\b(sleep|bedtime)\b/i.test(text) ? 'sleep' : /\b(workout|gym|training)\b/i.test(text) ? 'workout' : undefined;
    return {
      kind: 'music',
      stop,
      scope,
      procedural,
      reply: stop ? 'Music stopped.' : `Playing ${procedural || scope || 'your'} music${procedural ? ' (procedural mix)' : ''}.`,
    };
  }

  // 2. Quick task ("add task ...", "todo ...")
  const taskMatch = text.match(/^(?:add\s+(?:a\s+)?task|todo|to-do)\s*[:,-]?\s+(.+)$/i);
  if (taskMatch && taskMatch[1].trim().length >= 2) {
    const title = taskMatch[1].trim();
    return {
      kind: 'task',
      title,
      reply: `Added task: "${title}".`,
    };
  }

  // 3. Water intake ("drank 500ml water", "log 250 ml", "drink 1 liter", "1 glass of water")
  if (/\b(water|drank|drink|hydrate|ml|liters?|litres?|glass(?:es)?)\b/i.test(text)) {
    const literMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:l|liters?|litres?)\b/i);
    const mlMatch = text.match(/(\d{2,4})\s*ml\b/i);
    const glassMatch = text.match(/(\d+)\s*glass(?:es)?\b/i);
    if (literMatch) {
      const amountMl = Math.min(6000, Math.max(100, Math.round(Number(literMatch[1]) * 1000)));
      return {
        kind: 'water',
        amountMl,
        reply: `Logged +${amountMl}ml water (daily total hard-locked at 6.0 L max for safety).`,
      };
    }
    if (mlMatch) {
      const amountMl = Math.min(6000, Math.max(50, Number(mlMatch[1])));
      return {
        kind: 'water',
        amountMl,
        reply: `Logged +${amountMl}ml water (6.0 L daily safety cap active).`,
      };
    }
    if (glassMatch) {
      const count = Math.min(24, Math.max(1, Number(glassMatch[1])));
      const amountMl = count * 250;
      return {
        kind: 'water',
        amountMl,
        reply: `Logged ${count} glass${count > 1 ? 'es' : ''} (+${amountMl}ml water, capped at 6.0 L/day).`,
      };
    }
  }

  // 3b. Natural Health Boosters ("took garlic", "had ginger", "lemon water", "turmeric")
  if (/\b(garlic|ginger|lemon\s+water|turmeric|almonds?|green\s+tea|honey\s+water)\b/i.test(text)) {
    const m = text.match(/\b(garlic|ginger|lemon|turmeric|almonds?|green\s+tea|honey)\b/i);
    if (m) {
      const term = m[1].toLowerCase();
      return {
        kind: 'booster',
        titleMatch: term,
        reply: `Logged your natural booster (${term}). Fueling real energy and recovery.`,
      };
    }
  }

  // 3c. Bed-Loop Breaker ("get out of bed", "i am in bed", "out of bed", "stuck in bed")
  if (/\b(stuck\s+in\s+bed|help\s+me\s+(?:get\s+)?out\s+of\s+bed|escape\s+bed|leave\s+bed)\b/i.test(text)) {
    return {
      kind: 'bed_escape',
      mode: 'escape',
      reply: 'Launching your 60-second Bed Escape Mission. Feet on the floor right now.',
    };
  }
  if (/\b(i(?:'m|\s+am)\s+out\s+of\s+bed|got\s+out\s+of\s+bed|left\s+bed)\b/i.test(text)) {
    return {
      kind: 'bed_escape',
      mode: 'out_bed',
      reply: 'Marked OUT of bed. Momentum locked — keep your phone away from the pillow.',
    };
  }
  if (/\b(i(?:'m|\s+am)\s+in\s+bed|going\s+(?:in)?to\s+bed|back\s+in\s+bed)\b/i.test(text)) {
    return {
      kind: 'bed_escape',
      mode: 'in_bed',
      reply: 'Marked IN bed. Bed is for sleep only — I will check in if you stay awake scrolling.',
    };
  }

  // 3d. Panic / Urge Reset & Addiction Cravings
  if (/\b(panic\s+reset|urge\s+hit|craving\s+hit|about\s+to\s+relapse)\b/i.test(text)) {
    return {
      kind: 'panic',
      reply: 'Opening 90-second Panic Reset. Breathe slow and ride the wave.',
    };
  }
  if (/\b(smoke|smoking|vape|cig|cigarette|nail\s+bit|biting\s+nails|doom\s*scroll|reels|bad\s+scroll|tv\s+urge)\b/i.test(text)) {
    if (/\b(beat|defeat|resist|didn'?t|avoided|skipped)\b/i.test(text)) {
      const m = text.match(/(smok|vape|cig|nail|scroll|reel|tv)/i);
      return {
        kind: 'quit_craving',
        habitMatch: m ? m[1].toLowerCase() : 'smok',
        reply: 'Huge discipline win! Craving defeated logged +1 on your clean tracker.',
      };
    }
  }

  // 4. Workout rep / hold log ("I gave 20 pushups", "did 50 chin ups", "20 squats", "plank 60 seconds")
  const matchedEx = matchExerciseByText(text);
  const numMatch = text.match(/\b(\d{1,4})\b/);
  if (
    matchedEx &&
    numMatch &&
    (/\b(gave|give|did|done|finished|completed|log|update|add|reps?|sec(?:onds?)?|min(?:utes?)?)\b/i.test(
      text
    ) ||
      /^\d{1,4}\s+[a-z]/i.test(text))
  ) {
    let count = Math.max(1, Math.min(1000, Number(numMatch[1])));
    if (matchedEx.unit === 'sec' && /\bmin(?:utes?)?\b/i.test(text)) {
      count = Math.min(3600, count * 60);
    }
    const estimatedMinutes =
      matchedEx.unit === 'sec'
        ? Math.max(1, Math.round(count / 60))
        : Math.max(1, Math.round(count / 12));
    return {
      kind: 'workout_reps',
      exercise: matchedEx,
      count,
      estimatedMinutes,
      reply: `Logged ${count} ${matchedEx.unit} of ${matchedEx.name}. Strong work — keep pushing!`,
    };
  }

  // 5. Simple navigation ("open breathing", "go to yoga", "show journal")
  const navMatch = text.match(/^(?:open|go\s+to|show|launch)\s+(?:the\s+)?(.+)$/i);
  if (navMatch) {
    const target = navMatch[1].toLowerCase().trim();
    const map: Array<{ re: RegExp; tab: NavTab; label: string }> = [
      { re: /\b(home|today|dashboard)\b/, tab: 'today', label: 'Home' },
      { re: /\b(water|hydration)\b/, tab: 'water', label: 'Water' },
      { re: /\b(breath|breathing)\b/, tab: 'breathing', label: 'Breathing' },
      { re: /\b(gym|workout|train|training|yoga|stretch|calisthenics|meditation)\b/, tab: 'gym', label: 'Training' },
      { re: /\b(journal|notes?|ideas?)\b/, tab: 'journal', label: 'Journal' },
      { re: /\b(meals?|food|skincare|care)\b/, tab: 'meals', label: 'Meals & Care' },
      { re: /\b(sleep|alarm)\b/, tab: 'sleep', label: 'Sleep & Alarm' },
      { re: /\b(tasks?|to-?do)\b/, tab: 'tasks', label: 'Tasks' },
      { re: /\b(goals?)\b/, tab: 'goals', label: 'Goals' },
      { re: /\b(habits?)\b/, tab: 'habits', label: 'Habits' },
      { re: /\b(counters?|streaks?)\b/, tab: 'counters', label: 'Counters' },
      { re: /\b(charts?|stats?|graphs?)\b/, tab: 'charts', label: 'Charts' },
      { re: /\b(timers?|hiit|stopwatch)\b/, tab: 'timers', label: 'Timers' },
      { re: /\b(reminders?)\b/, tab: 'reminders', label: 'Reminders' },
      { re: /\b(discipline|hq|contract|audit)\b/, tab: 'discipline', label: 'Discipline HQ' },
      { re: /\b(quit|addiction|smoking|nails?|boosters?|garlic|ginger|bed\s*loop|escape)\b/, tab: 'quit', label: 'Quit & Bed Escape' },
      { re: /\b(settings?|install|apk)\b/, tab: 'settings', label: 'Settings' },
    ];
    const hit = map.find((m) => m.re.test(target));
    if (hit) {
      return { kind: 'navigate', tab: hit.tab, reply: `Opening ${hit.label}.` };
    }
  }

  return null;
}

// Parse live workout voice commands during an active challenge set (zero tokens)
export type WorkoutVoiceCommand =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'finish_set' }
  | { type: 'next_exercise' }
  | { type: 'set_count'; value: number }
  | { type: 'rest_two_min' }
  | null;

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  twentyfive: 25,
  thirty: 30,
};

function extractSpokenNumber(text: string): number | null {
  const digit = text.match(/\b(\d{1,3})\b/);
  if (digit) return Number(digit[1]);
  const lowered = text.toLowerCase().replace(/-/g, ' ');
  for (const [word, num] of Object.entries(NUMBER_WORDS)) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(lowered)) return num;
  }
  return null;
}

export function parseWorkoutVoiceCommand(raw: string): WorkoutVoiceCommand {
  const t = raw.toLowerCase().trim();
  if (!t) return null;

  if (/\b(two\s*minutes?|2\s*min|wait\s*two|rest\s*two|lost?\s+power|lose\s+power|no\s+power|tired)\b/i.test(t)) {
    return { type: 'rest_two_min' };
  }
  if (/\b(stop|pause|wait|hold\s+on|no\s+no\s+stop)\b/i.test(t)) {
    return { type: 'pause' };
  }
  if (/\b(next\s+exercise|skip|switch)\b/i.test(t)) {
    return { type: 'next_exercise' };
  }
  if (/\b(finish|done|complete|save\s+set|next)\b/i.test(t)) {
    return { type: 'finish_set' };
  }
  if (/\b(only|just|start\s+from|set\s+to|i\s+gave|i\s+did|back\s+to|no\s+no)\b/i.test(t)) {
    const n = extractSpokenNumber(t);
    if (n !== null && n >= 0 && n <= 300) {
      return { type: 'set_count', value: n };
    }
  }
  if (/\b(resume|continue|go|start|ready|let'?s\s+go)\b/i.test(t)) {
    return { type: 'resume' };
  }
  return null;
}
