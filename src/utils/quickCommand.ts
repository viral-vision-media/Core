import { EXERCISES, ExerciseSpec } from '../components/ExerciseAnimation';
import { NavTab } from '../types/core';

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
      const amountMl = Math.min(3000, Math.max(100, Math.round(Number(literMatch[1]) * 1000)));
      return {
        kind: 'water',
        amountMl,
        reply: `Logged +${amountMl}ml water. Stay hydrated.`,
      };
    }
    if (mlMatch) {
      const amountMl = Math.min(3000, Math.max(50, Number(mlMatch[1])));
      return {
        kind: 'water',
        amountMl,
        reply: `Logged +${amountMl}ml water. Good discipline.`,
      };
    }
    if (glassMatch) {
      const count = Math.min(12, Math.max(1, Number(glassMatch[1])));
      const amountMl = count * 250;
      return {
        kind: 'water',
        amountMl,
        reply: `Logged ${count} glass${count > 1 ? 'es' : ''} (+${amountMl}ml water).`,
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
