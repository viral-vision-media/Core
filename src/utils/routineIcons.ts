/**
 * v8: a picture for every routine / skincare / schedule step.
 * The key is guessed from the title ("Brush Teeth" → `brush`) so existing routines get images
 * without any migration. `STEP_VISUALS` (in routineIcons.tsx) maps a key to an icon and colours.
 */
import type { ScheduleCategory, StepIcon } from '../types/core';

const RULES: Array<[RegExp, StepIcon]> = [
  [/\b(make|made)\b.*\bbed\b|\bbed\b.*\b(make|made)\b|\bmake my bed\b/i, 'bed'],
  [/\bbrush|teeth|tooth|floss|mouth ?wash\b/i, 'brush'],
  [/\bhydrat|water|drink|sip\b/i, 'water'],
  // Skincare is tested before "shower / wash" so "Face wash" is skincare, not a shower.
  [/\bskin ?care|face ?wash|moisturi|serum|sunscreen|spf|toner|cleanser|cream|lotion|retinol|niacinamide|exfoliat|face\b/i, 'skincare'],
  [/\bshower|bath|wash(?!ed)\b/i, 'shower'],
  [/\bsunlight|sunshine|sun\b/i, 'sunlight'],
  [/\bwalk|steps|outside|outdoor|fresh air\b/i, 'walk'],
  [/\brun|jog|cardio\b/i, 'run'],
  [/\bgym|workout|push ?ups?|pull ?ups?|squats?|lift|weights?|train/i, 'gym'],
  [/\byoga|asana|flow\b/i, 'yoga'],
  [/\bmeditat|mindful|breath(e)?\b/i, 'meditate'],
  [/\bstudy|learn|course|revision|homework|school|class|lecture|exam\b/i, 'study'],
  [/\bread|book|pages\b/i, 'read'],
  [/\bjournal|gratitude|write|diary|plan\b/i, 'journal'],
  [/\bclean|tidy|dust|vacuum|organize|organise|room|dishes|laundry|windows?\b/i, 'clean'],
  [/\bcook|breakfast|lunch|dinner|meal|eat|food|snack|prep\b/i, 'food'],
  [/\bsleep|bedtime|wind ?down|lights out|night routine\b/i, 'sleep'],
  [/\bvitamins?|supplements?|pills?|medicine|meds\b/i, 'vitamins'],
  [/\bstretch|mobility|warm ?up\b/i, 'stretch'],
  [/\bphone|call|text|message|email|inbox\b/i, 'phone'],
  [/\bdeep work|focus|work|code|coding|design|write code|meeting\b/i, 'work'],
  [/\blisten|music|piano|guitar|practice\b/i, 'music'],
];

export function stepIconFor(title: string | undefined, fallback: StepIcon = 'generic'): StepIcon {
  if (!title) return fallback;
  for (const [re, icon] of RULES) if (re.test(title)) return icon;
  return fallback;
}

export const STEP_ICON_KEYS: StepIcon[] = [
  'bed', 'brush', 'water', 'shower', 'skincare', 'sunlight', 'walk', 'run', 'gym', 'yoga', 'meditate',
  'read', 'journal', 'clean', 'food', 'sleep', 'study', 'work', 'music', 'phone', 'vitamins', 'stretch', 'breathe', 'generic',
];

export const STEP_ICON_LABELS: Record<StepIcon, string> = {
  bed: 'Make bed', brush: 'Brush teeth', water: 'Drink water', shower: 'Shower', skincare: 'Skincare', sunlight: 'Sunlight',
  walk: 'Walk', run: 'Run', gym: 'Train', yoga: 'Yoga', meditate: 'Meditate', read: 'Read', journal: 'Journal', clean: 'Clean',
  food: 'Eat', sleep: 'Sleep', study: 'Study', work: 'Work', music: 'Music', phone: 'Phone', vitamins: 'Vitamins', stretch: 'Stretch', breathe: 'Breathe', generic: 'Step',
};

/** Colour bucket per picture — the timeline uses it for the icon tile and the status glow. */
export type VisualTone = 'teal' | 'sky' | 'amber' | 'violet' | 'rose' | 'emerald' | 'indigo' | 'slate' | 'fuchsia';

export const STEP_ICON_TONES: Record<StepIcon, VisualTone> = {
  bed: 'indigo', brush: 'sky', water: 'sky', shower: 'sky', skincare: 'rose', sunlight: 'amber',
  walk: 'emerald', run: 'emerald', gym: 'emerald', yoga: 'violet', meditate: 'violet', read: 'amber',
  journal: 'amber', clean: 'teal', food: 'amber', sleep: 'indigo', study: 'sky', work: 'violet', music: 'fuchsia',
  phone: 'slate', vitamins: 'rose', stretch: 'emerald', breathe: 'teal', generic: 'slate',
};

/** Short emoji used where an icon component is too heavy (notifications, share text). */
export const STEP_ICON_EMOJI: Record<StepIcon, string> = {
  bed: '🛏️', brush: '🪥', water: '💧', shower: '🚿', skincare: '🧴', sunlight: '☀️', walk: '🚶', run: '🏃', gym: '🏋️',
  yoga: '🧘', meditate: '🧘‍♂️', read: '📖', journal: '📓', clean: '🧹', food: '🍽️', sleep: '🌙', study: '📚', work: '💻', music: '🎵',
  phone: '📱', vitamins: '💊', stretch: '🤸', breathe: '🌬️', generic: '✅',
};

// ---- schedule categories ----

export type ScheduleVisual = { icon: StepIcon; tone: VisualTone; emoji: string };

export const SCHEDULE_VISUALS: Record<ScheduleCategory, ScheduleVisual> = {
  Wake: { icon: 'sleep', tone: 'indigo', emoji: '⏰' },
  Routine: { icon: 'generic', tone: 'teal', emoji: '✅' },
  Meal: { icon: 'food', tone: 'amber', emoji: '🍽️' },
  Work: { icon: 'work', tone: 'violet', emoji: '💼' },
  Meeting: { icon: 'phone', tone: 'rose', emoji: '🤝' },
  Study: { icon: 'read', tone: 'sky', emoji: '📚' },
  Training: { icon: 'gym', tone: 'emerald', emoji: '🏋️' },
  Care: { icon: 'skincare', tone: 'rose', emoji: '🧴' },
  Medicine: { icon: 'vitamins', tone: 'rose', emoji: '💊' },
  Errand: { icon: 'walk', tone: 'emerald', emoji: '🛒' },
  Personal: { icon: 'journal', tone: 'amber', emoji: '🌿' },
  Sleep: { icon: 'sleep', tone: 'indigo', emoji: '🌙' },
  Other: { icon: 'generic', tone: 'slate', emoji: '📌' },
};

/** Default length (minutes) of a schedule event by category when the user gives no end time. */
export const CATEGORY_DEFAULT_MINUTES: Record<ScheduleCategory, number> = {
  Wake: 5, Routine: 15, Meal: 30, Work: 60, Meeting: 45, Study: 60, Training: 60, Care: 10,
  Medicine: 5, Errand: 45, Personal: 30, Sleep: 480, Other: 30,
};
