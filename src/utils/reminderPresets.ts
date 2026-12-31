/**
 * Reminder & habit preset library — pure data plus tiny mappers.
 *
 * A fresh install is EMPTY on purpose. Nothing in this file is ever loaded automatically: the user
 * browses the groups in the preset picker and adds what they want in one tap. `presetToReminder` /
 * `presetToHabit` return the data objects; the caller assigns the id and timestamps and stores them.
 *
 * Times are stored as 24-hour HH:MM (the UI renders 12-hour). `repeatDays` is 0 = Sunday … 6 = Saturday.
 * Unit-tested in tests/presets.test.ts.
 */
import type { Habit, HabitCategory, HabitFrequency, Reminder, ReminderCategory, ReminderFrequency } from '../types/core';

export type PresetGroup = 'Morning' | 'Health' | 'Focus & Work' | 'Meals' | 'Evening' | 'Sleep' | 'Weekly' | 'Monthly' | 'Money' | 'Mind';

/** Display order of the groups in the preset picker. */
export const PRESET_GROUPS: PresetGroup[] = ['Morning', 'Health', 'Focus & Work', 'Meals', 'Evening', 'Sleep', 'Weekly', 'Monthly', 'Money', 'Mind'];

export interface ReminderPreset {
  /** kebab-case, unique, prefixed `rp-`. */
  id: string;
  /** Short imperative, e.g. "Drink a glass of water". Unique per library — `reminderMatchesPreset` compares titles. */
  title: string;
  category: ReminderCategory;
  /** 'HH:MM' 24h. For interval presets this is the first fire of the day. */
  time: string;
  frequency: ReminderFrequency;
  /** 0 = Sun … 6 = Sat. Only for 'weekly'. */
  repeatDays?: number[];
  /** 1..28. Only for 'monthly'. */
  dayOfMonth?: number;
  /** 0 unless it repeats through the day while the app is open. */
  intervalMinutes: number;
  /** True for the morning / sleep anchors, false for soft nudges. */
  strict: boolean;
  /** Speaks `aiNote` with the coach voice. Every spoken preset carries an `aiNote`. */
  speakAI: boolean;
  /** ≤120 chars. Coach-style line, shown with the reminder and spoken when `speakAI` is on. */
  aiNote?: string;
  group: PresetGroup;
  emoji: string;
}

export interface HabitPreset {
  /** kebab-case, unique, prefixed `hp-`. */
  id: string;
  title: string;
  category: HabitCategory;
  /** 'boolean' habits are done once (target 1); 'target' habits add up to `target` per period. */
  type: 'boolean' | 'target';
  target: number;
  unit: string;
  /** 'weekly' / 'monthly' mean "`target` times per week / month". */
  frequency: HabitFrequency;
  emoji: string;
  /** ≤80 chars — the benefit, shown on the preset card. */
  why: string;
}

export const REMINDER_PRESETS: ReminderPreset[] = [
  // ---- Morning --------------------------------------------------------------------------------------------
  {
    id: 'rp-wake-up', title: 'Wake up and get out of bed', category: 'Wake', time: '06:00',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'Feet on the floor. No snooze, no negotiation. The day starts now.',
    group: 'Morning', emoji: '⏰',
  },
  {
    id: 'rp-make-bed', title: 'Make your bed', category: 'Room', time: '06:05',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'First win of the day takes thirty seconds. Take it.',
    group: 'Morning', emoji: '🛏️',
  },
  {
    id: 'rp-no-phone-first-30', title: 'No phone for the first 30 minutes', category: 'Activity', time: '06:10',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: false,
    aiNote: 'The world can wait half an hour. Own your morning before you answer it.',
    group: 'Morning', emoji: '📵',
  },
  {
    id: 'rp-drink-water', title: 'Drink a glass of water', category: 'Water', time: '06:10',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Rehydrate before you caffeinate. Your body has been dry for eight hours.',
    group: 'Morning', emoji: '💧',
  },
  {
    id: 'rp-cold-shower', title: 'Take a cold shower', category: 'Care', time: '06:20',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'Cold water, steady breath. Do the hard thing first and the rest feels easy.',
    group: 'Morning', emoji: '🚿',
  },
  {
    id: 'rp-sunlight-10', title: 'Get 10 minutes of sunlight', category: 'Activity', time: '06:45',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Light sets your body clock. Ten minutes outside, no sunglasses.',
    group: 'Morning', emoji: '☀️',
  },
  {
    id: 'rp-stretch-5', title: 'Stretch for 5 minutes', category: 'Gym', time: '06:55',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Wake the body up before you ask it to work.',
    group: 'Morning', emoji: '🤸',
  },
  {
    id: 'rp-breakfast-protein', title: 'Eat a protein breakfast', category: 'Meal', time: '07:15',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Thirty grams of protein before ten keeps the cravings quiet all day.',
    group: 'Morning', emoji: '🍳',
  },
  {
    id: 'rp-take-vitamins', title: 'Take your morning vitamins', category: 'Medicine', time: '07:20',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'With food, every day. Small consistency, long payoff.',
    group: 'Morning', emoji: '💊',
  },
  {
    id: 'rp-journal-3-lines', title: 'Journal 3 lines', category: 'Stoic', time: '07:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'What matters today, what could derail it, what you will do about it.',
    group: 'Morning', emoji: '📝',
  },
  {
    id: 'rp-review-top-3', title: 'Review your top 3 tasks', category: 'Focus', time: '07:40',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Three tasks, not ten. If you only finish these, the day is a win.',
    group: 'Morning', emoji: '🎯',
  },

  // ---- Health ---------------------------------------------------------------------------------------------
  {
    id: 'rp-posture-reset', title: 'Reset your posture', category: 'Posture', time: '08:00',
    frequency: 'daily', intervalMinutes: 60, strict: false, speakAI: false,
    aiNote: 'Sit up, drop the shoulders, look at the horizon for ten seconds.',
    group: 'Health', emoji: '🪑',
  },
  {
    id: 'rp-hydration-check', title: 'Hydration check: drink some water', category: 'Water', time: '08:30',
    frequency: 'daily', intervalMinutes: 90, strict: false, speakAI: false,
    aiNote: 'Two sips now beats a litre at midnight.',
    group: 'Health', emoji: '💧',
  },
  {
    id: 'rp-dead-hang', title: 'Dead hang for 60 seconds', category: 'Gym', time: '08:45',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Grip the bar, feet off the floor, breathe. Shoulders and spine will thank you.',
    group: 'Health', emoji: '🏋️',
  },
  {
    id: 'rp-stand-and-walk', title: 'Stand up and walk for 5 minutes', category: 'Activity', time: '09:00',
    frequency: 'daily', intervalMinutes: 120, strict: false, speakAI: true,
    aiNote: 'Stand up. Five minutes of movement beats another hour of sitting.',
    group: 'Health', emoji: '🚶',
  },
  {
    id: 'rp-10k-steps', title: 'Check your step count', category: 'Activity', time: '20:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Short of ten thousand? A twenty-minute walk closes the gap.',
    group: 'Health', emoji: '👣',
  },
  {
    id: 'rp-evening-medicine', title: 'Take evening medicine', category: 'Medicine', time: '20:00',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'Medicine time. Take it now and tick it off, no leftovers for later.',
    group: 'Health', emoji: '💊',
  },
  {
    id: 'rp-brush-teeth-night', title: 'Brush your teeth', category: 'Care', time: '22:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Two minutes, every surface. Future you says thanks.',
    group: 'Health', emoji: '🪥',
  },
  {
    id: 'rp-floss', title: 'Floss your teeth', category: 'Care', time: '22:05',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'The habit your dentist can spot from across the room.',
    group: 'Health', emoji: '🦷',
  },
  {
    id: 'rp-skincare-pm', title: 'Do your evening skincare', category: 'Care', time: '22:15',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Clean face, moisturiser, done. Two minutes.',
    group: 'Health', emoji: '🧴',
  },

  // ---- Focus & Work ---------------------------------------------------------------------------------------
  {
    id: 'rp-pomodoro', title: 'Pomodoro: 25 minutes on, 5 off', category: 'Focus', time: '08:30',
    frequency: 'daily', intervalMinutes: 30, strict: false, speakAI: false,
    aiNote: 'Twenty-five minutes, one task. Then a real five-minute break.',
    group: 'Focus & Work', emoji: '🍅',
  },
  {
    id: 'rp-mute-notifications', title: 'Silence your phone until noon', category: 'Focus', time: '08:55',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Airplane mode is the cheapest productivity tool ever made.',
    group: 'Focus & Work', emoji: '✈️',
  },
  {
    id: 'rp-20-20-20', title: '20-20-20: rest your eyes', category: 'Focus', time: '09:00',
    frequency: 'daily', intervalMinutes: 20, strict: false, speakAI: false,
    aiNote: 'Every twenty minutes, look at something twenty feet away for twenty seconds.',
    group: 'Focus & Work', emoji: '👁️',
  },
  {
    id: 'rp-deep-work', title: 'Start your deep work block', category: 'Focus', time: '09:00',
    frequency: 'weekly', repeatDays: [1, 2, 3, 4, 5], intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'Phone away, notifications off, one task. Give it ninety minutes of full attention.',
    group: 'Focus & Work', emoji: '🛠️',
  },
  {
    id: 'rp-single-task-check', title: 'Single-task check: one tab, one task', category: 'Focus', time: '13:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'How many things are you doing right now? Pick one and close the rest.',
    group: 'Focus & Work', emoji: '🧩',
  },
  {
    id: 'rp-clear-small-task', title: 'Clear one small pending task', category: 'Focus', time: '15:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'If it takes under two minutes, do it now instead of carrying it in your head.',
    group: 'Focus & Work', emoji: '⚡',
  },
  {
    id: 'rp-inbox-zero', title: 'Clear your inbox to zero', category: 'Focus', time: '16:30',
    frequency: 'weekly', repeatDays: [1, 2, 3, 4, 5], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Reply, archive or delete. Nothing stays in the inbox overnight.',
    group: 'Focus & Work', emoji: '📥',
  },
  {
    id: 'rp-weekly-review', title: 'Weekly review', category: 'Stoic', time: '17:00',
    frequency: 'weekly', repeatDays: [6], intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Look at the week honestly. What worked, what did not, what changes.',
    group: 'Focus & Work', emoji: '📊',
  },
  {
    id: 'rp-plan-tomorrow', title: "Plan tomorrow's top 3", category: 'Focus', time: '17:15',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Decide tonight so tomorrow starts with action, not deliberation.',
    group: 'Focus & Work', emoji: '🗓️',
  },
  {
    id: 'rp-shutdown-ritual', title: 'Run your shutdown ritual', category: 'Focus', time: '17:30',
    frequency: 'weekly', repeatDays: [1, 2, 3, 4, 5], intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Close the laptop and say the day is done. Rest is part of the work.',
    group: 'Focus & Work', emoji: '🔌',
  },

  // ---- Meals ----------------------------------------------------------------------------------------------
  {
    id: 'rp-breakfast-no-screens', title: 'Eat breakfast without your phone', category: 'Meal', time: '07:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Food first, feed later. You eat less and taste more when the phone is away.',
    group: 'Meals', emoji: '🥣',
  },
  {
    id: 'rp-lunch-away-from-desk', title: 'Eat lunch away from your desk', category: 'Meal', time: '12:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Step away from the screen. A real break makes the afternoon sharper.',
    group: 'Meals', emoji: '🍱',
  },
  {
    id: 'rp-protein-check', title: 'Protein check at each meal', category: 'Meal', time: '12:45',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Was there a palm-sized portion of protein on that plate? Add it if not.',
    group: 'Meals', emoji: '🍗',
  },
  {
    id: 'rp-vegetables-dinner', title: 'Vegetable check at dinner', category: 'Meal', time: '19:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Half the plate should be plants. Five servings a day starts here.',
    group: 'Meals', emoji: '🥦',
  },
  {
    id: 'rp-prep-tomorrows-meals', title: "Prep tomorrow's meals", category: 'Meal', time: '19:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Ten minutes tonight saves a bad decision tomorrow at noon.',
    group: 'Meals', emoji: '🥡',
  },
  {
    id: 'rp-no-sugar-after-8pm', title: 'No sugar after 8 pm', category: 'Meal', time: '20:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'The kitchen is closed for sweets. Cravings pass in ten minutes if you let them.',
    group: 'Meals', emoji: '🍬',
  },
  {
    id: 'rp-groceries-list', title: 'Write the groceries list', category: 'Meal', time: '18:30',
    frequency: 'weekly', repeatDays: [5], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Check the fridge, write the list, shop once. Fewer trips, fewer impulse buys.',
    group: 'Meals', emoji: '🛒',
  },

  // ---- Evening --------------------------------------------------------------------------------------------
  {
    id: 'rp-tidy-desk', title: 'Tidy your desk for 10 minutes', category: 'Room', time: '17:45',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Ten minutes now means a clean start tomorrow.',
    group: 'Evening', emoji: '🗂️',
  },
  {
    id: 'rp-evening-walk', title: 'Take a 15-minute evening walk', category: 'Activity', time: '18:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Fifteen minutes after dinner helps digestion and deepens sleep.',
    group: 'Evening', emoji: '🌆',
  },
  {
    id: 'rp-time-with-people', title: 'Spend time with family or friends', category: 'General', time: '19:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Phone down. Be present with the people in front of you.',
    group: 'Evening', emoji: '🫂',
  },
  {
    id: 'rp-read-20-pages', title: 'Read 20 pages', category: 'Stoic', time: '20:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Twenty pages. A book, not a feed.',
    group: 'Evening', emoji: '📖',
  },
  {
    id: 'rp-tomorrows-outfit', title: "Lay out tomorrow's outfit", category: 'Room', time: '21:40',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'One less decision tomorrow morning.',
    group: 'Evening', emoji: '👔',
  },
  {
    id: 'rp-gratitude-note', title: 'Write a gratitude note', category: 'Stoic', time: '21:50',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'One thing that went well today and why. Write it down.',
    group: 'Evening', emoji: '✍️',
  },
  {
    id: 'rp-no-screens-after-22', title: 'No screens after 22:00', category: 'Sleep', time: '22:00',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'Screens off. Your brain needs darkness to make melatonin.',
    group: 'Evening', emoji: '📴',
  },

  // ---- Sleep ----------------------------------------------------------------------------------------------
  {
    id: 'rp-no-caffeine-after-14', title: 'No caffeine after 14:00', category: 'Sleep', time: '14:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Last coffee was before lunch. Caffeine lingers for six hours or more.',
    group: 'Sleep', emoji: '☕',
  },
  {
    id: 'rp-wind-down', title: 'Start your wind-down', category: 'Sleep', time: '21:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'The day is done. Slow everything down from here.',
    group: 'Sleep', emoji: '🌙',
  },
  {
    id: 'rp-dim-lights', title: 'Dim the lights', category: 'Sleep', time: '21:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Bright light at night tells your body it is morning. Dim it.',
    group: 'Sleep', emoji: '💡',
  },
  {
    id: 'rp-sleep-mask-cool-room', title: 'Cool the room and set out your sleep mask', category: 'Sleep', time: '22:15',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Eighteen degrees, dark, quiet. Set the stage before you are tired.',
    group: 'Sleep', emoji: '😴',
  },
  {
    id: 'rp-phone-outside-bedroom', title: 'Charge your phone outside the bedroom', category: 'Sleep', time: '22:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'The phone sleeps in another room tonight. You will not need it.',
    group: 'Sleep', emoji: '📱',
  },
  {
    id: 'rp-lights-out', title: 'Lights out', category: 'Sleep', time: '22:45',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'Lights out. Sleep is the edge nobody sees you training.',
    group: 'Sleep', emoji: '🌛',
  },
  {
    id: 'rp-in-bed-by-23', title: 'In bed by 23:00', category: 'Sleep', time: '22:55',
    frequency: 'daily', intervalMinutes: 0, strict: true, speakAI: true,
    aiNote: 'In bed. The same time every night is the cheapest sleep upgrade there is.',
    group: 'Sleep', emoji: '🛌',
  },

  // ---- Weekly ---------------------------------------------------------------------------------------------
  {
    id: 'rp-weigh-in', title: 'Weigh in', category: 'Activity', time: '07:30',
    frequency: 'weekly', repeatDays: [1], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Same time, same scale, once a week. Watch the trend, not the number.',
    group: 'Weekly', emoji: '⚖️',
  },
  {
    id: 'rp-rest-day-walk', title: 'Rest day: easy walk and stretch', category: 'Gym', time: '09:00',
    frequency: 'weekly', repeatDays: [6], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Recovery is training. Walk easy, stretch, breathe.',
    group: 'Weekly', emoji: '🌿',
  },
  {
    id: 'rp-clean-room', title: 'Clean your room', category: 'Room', time: '10:00',
    frequency: 'weekly', repeatDays: [0], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Fifteen focused minutes: floor, desk, laundry.',
    group: 'Weekly', emoji: '🧹',
  },
  {
    id: 'rp-digital-declutter', title: 'Clear screenshots and downloads from your phone', category: 'Activity', time: '10:00',
    frequency: 'weekly', repeatDays: [6], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Ten minutes of deleting. A tidy phone is a tidy mind.',
    group: 'Weekly', emoji: '🗑️',
  },
  {
    id: 'rp-change-bedsheets', title: 'Change the bedsheets', category: 'Room', time: '11:00',
    frequency: 'weekly', repeatDays: [0], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Fresh sheets are the cheapest upgrade to your sleep.',
    group: 'Weekly', emoji: '🧺',
  },
  {
    id: 'rp-meal-prep', title: 'Meal prep for the week', category: 'Meal', time: '16:00',
    frequency: 'weekly', repeatDays: [0], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Cook once, eat well five times. The week just got easier.',
    group: 'Weekly', emoji: '🥘',
  },
  {
    id: 'rp-call-family', title: 'Call your family', category: 'General', time: '18:00',
    frequency: 'weekly', repeatDays: [0], intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Ten minutes on the phone means more than you think.',
    group: 'Weekly', emoji: '📞',
  },
  {
    id: 'rp-plan-workouts', title: "Plan the week's workouts", category: 'Gym', time: '20:00',
    frequency: 'weekly', repeatDays: [0], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Decide the days and times now so the week cannot talk you out of it.',
    group: 'Weekly', emoji: '💪',
  },
  {
    id: 'rp-plan-the-week', title: 'Plan the week ahead', category: 'Focus', time: '20:30',
    frequency: 'weekly', repeatDays: [0], intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Three priorities for the week. Write them where you will see them on Monday.',
    group: 'Weekly', emoji: '📅',
  },

  // ---- Monthly --------------------------------------------------------------------------------------------
  {
    id: 'rp-change-toothbrush', title: 'Change your toothbrush', category: 'Care', time: '08:00',
    frequency: 'monthly', dayOfMonth: 1, intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Frayed bristles clean nothing. Swap it on the first of the month.',
    group: 'Monthly', emoji: '♻️',
  },
  {
    id: 'rp-pay-bills', title: 'Pay rent and bills', category: 'General', time: '09:00',
    frequency: 'monthly', dayOfMonth: 1, intervalMinutes: 0, strict: true, speakAI: false,
    aiNote: 'Rent, utilities, subscriptions. Clear everything due on the first in one sitting.',
    group: 'Monthly', emoji: '🧾',
  },
  {
    id: 'rp-test-smoke-alarms', title: 'Test the smoke alarms', category: 'Room', time: '10:00',
    frequency: 'monthly', dayOfMonth: 1, intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'One button, once a month. Press it while the coffee brews.',
    group: 'Monthly', emoji: '🔔',
  },
  {
    id: 'rp-deep-clean', title: 'Deep clean the whole place', category: 'Room', time: '10:00',
    frequency: 'monthly', dayOfMonth: 7, intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'One week in, the mess is back. Two hours, whole place, done.',
    group: 'Monthly', emoji: '🧽',
  },
  {
    id: 'rp-haircut-check', title: 'Check if you need a haircut', category: 'Care', time: '12:00',
    frequency: 'monthly', dayOfMonth: 14, intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Every two weeks is the honest answer. Book it now.',
    group: 'Monthly', emoji: '💇',
  },
  {
    id: 'rp-backup-photos', title: 'Back up your phone photos', category: 'General', time: '19:00',
    frequency: 'monthly', dayOfMonth: 15, intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Fifteen minutes now beats losing five years of photos.',
    group: 'Monthly', emoji: '🖼️',
  },
  {
    id: 'rp-review-subscriptions', title: 'Review your subscriptions', category: 'General', time: '09:00',
    frequency: 'monthly', dayOfMonth: 15, intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Cancel anything you have not used in a month. That is a raise.',
    group: 'Monthly', emoji: '🔁',
  },
  {
    id: 'rp-declutter-drawer', title: 'Declutter one drawer or shelf', category: 'Room', time: '15:00',
    frequency: 'monthly', dayOfMonth: 15, intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'One drawer a month. A year from now everything has a place.',
    group: 'Monthly', emoji: '📦',
  },
  {
    id: 'rp-review-monthly-goals', title: 'Review your monthly goals', category: 'Stoic', time: '20:00',
    frequency: 'monthly', dayOfMonth: 28, intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Three days left. Close what you can, carry what matters, drop what does not.',
    group: 'Monthly', emoji: '🧭',
  },

  // ---- Money ----------------------------------------------------------------------------------------------
  {
    id: 'rp-check-bank-balance', title: 'Check your bank balance', category: 'General', time: '09:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Know your number. Ignorance is expensive.',
    group: 'Money', emoji: '🏦',
  },
  {
    id: 'rp-weekly-spending-limit', title: 'Set your spending limit for the week', category: 'General', time: '08:00',
    frequency: 'weekly', repeatDays: [1], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Decide the number before the week decides for you.',
    group: 'Money', emoji: '📉',
  },
  {
    id: 'rp-weekly-budget-check', title: 'Weekly budget check', category: 'General', time: '20:00',
    frequency: 'weekly', repeatDays: [5], intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Look at the numbers while the week is still fresh. Adjust next week, not next month.',
    group: 'Money', emoji: '💵',
  },
  {
    id: 'rp-savings-transfer', title: 'Transfer to savings', category: 'General', time: '10:00',
    frequency: 'monthly', dayOfMonth: 1, intervalMinutes: 0, strict: true, speakAI: false,
    aiNote: 'Pay yourself before anyone else. Move it the moment the money lands.',
    group: 'Money', emoji: '💰',
  },
  {
    id: 'rp-no-spend-check', title: 'No-spend check', category: 'General', time: '21:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Did you buy anything today you had not planned to? Note it, no judgement.',
    group: 'Money', emoji: '🚫',
  },
  {
    id: 'rp-log-expenses', title: "Log today's expenses", category: 'General', time: '21:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Two minutes to record the day. You cannot manage what you do not measure.',
    group: 'Money', emoji: '🧮',
  },

  // ---- Mind -----------------------------------------------------------------------------------------------
  {
    id: 'rp-meditation-10', title: 'Meditate for 10 minutes', category: 'Breathing', time: '07:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Sit, breathe, let the thoughts pass. Ten minutes is enough.',
    group: 'Mind', emoji: '🧘',
  },
  {
    id: 'rp-box-breathing', title: 'Box breathing for 2 minutes', category: 'Breathing', time: '10:00',
    frequency: 'daily', intervalMinutes: 180, strict: false, speakAI: true,
    aiNote: 'In for four, hold four, out four, hold four. Two minutes of calm.',
    group: 'Mind', emoji: '🌬️',
  },
  {
    id: 'rp-nature-walk-lunch', title: 'Take a walk outside at lunch', category: 'Activity', time: '12:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: true,
    aiNote: 'Get outside. Daylight and movement reset the afternoon.',
    group: 'Mind', emoji: '🌳',
  },
  {
    id: 'rp-mindful-minute', title: 'Mindful minute: notice your breath', category: 'Breathing', time: '15:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'One minute. Notice the breath, drop the shoulders, soften the jaw.',
    group: 'Mind', emoji: '🍃',
  },
  {
    id: 'rp-input-free-break', title: 'Take a 10-minute break with no input', category: 'Breathing', time: '16:00',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'No screen, no podcast, no music. Just notice what you are thinking.',
    group: 'Mind', emoji: '🤫',
  },
  {
    id: 'rp-gratitude', title: 'Gratitude: name three good things', category: 'Stoic', time: '21:15',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Three things that went well today. Say them out loud.',
    group: 'Mind', emoji: '🙏',
  },
  {
    id: 'rp-one-thing-went-well', title: 'Name one thing you did well today', category: 'Stoic', time: '21:30',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Something you did well today, however small. The brain needs to hear it.',
    group: 'Mind', emoji: '✨',
  },
  {
    id: 'rp-worry-dump', title: 'Worry dump: write it all down', category: 'Stoic', time: '21:45',
    frequency: 'daily', intervalMinutes: 0, strict: false, speakAI: false,
    aiNote: 'Every worry on paper. Most of them look smaller there.',
    group: 'Mind', emoji: '🧠',
  },
];

export const HABIT_PRESETS: HabitPreset[] = [
  // ---- daily ----
  {
    id: 'hp-make-bed', title: 'Make the bed', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🛏️', why: 'The first win of the day; it sets the tone for every task after it.',
  },
  {
    id: 'hp-no-snooze', title: 'Get up on the first alarm', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '⏰', why: 'No-snooze mornings protect sleep quality and your trust in your own word.',
  },
  {
    id: 'hp-cold-shower', title: 'Take a cold shower', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🚿', why: 'Builds tolerance for discomfort, so hard things feel easier afterwards.',
  },
  {
    id: 'hp-morning-daylight', title: 'Get 20 minutes of morning daylight', category: 'Health', type: 'target', target: 20, unit: 'min',
    frequency: 'daily', emoji: '☀️', why: 'Morning light anchors your body clock for better sleep that night.',
  },
  {
    id: 'hp-stretch', title: 'Stretch for 10 minutes', category: 'Health', type: 'target', target: 10, unit: 'min',
    frequency: 'daily', emoji: '🤸', why: 'Loosens the hips and back that long hours of sitting tighten.',
  },
  {
    id: 'hp-steps', title: 'Walk 10,000 steps', category: 'Health', type: 'target', target: 10000, unit: 'steps',
    frequency: 'daily', emoji: '👣', why: 'The simplest daily movement baseline for heart, mood and longevity.',
  },
  {
    id: 'hp-no-added-sugar', title: 'No added sugar', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🍬', why: 'Steadier energy and fewer cravings within two weeks.',
  },
  {
    id: 'hp-protein', title: 'Hit your protein target', category: 'Health', type: 'target', target: 150, unit: 'g',
    frequency: 'daily', emoji: '🍗', why: 'Preserves muscle and keeps you full; adjust to 1.6 g per kg of body weight.',
  },
  {
    id: 'hp-eat-without-screens', title: 'Eat without screens', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🍽️', why: 'Distracted eating leads to overeating and enjoying food less.',
  },
  {
    id: 'hp-lunch-away-from-desk', title: 'Eat lunch away from your desk', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🍱', why: 'A real break restores afternoon focus more than working through it.',
  },
  {
    id: 'hp-floss', title: 'Floss', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🦷', why: 'Removes the plaque brushing misses and protects your gums.',
  },
  {
    id: 'hp-brush-before-bed', title: 'Brush your teeth before bed', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🪥', why: 'Overnight plaque does the most damage; never skip the evening brush.',
  },
  {
    id: 'hp-skincare', title: 'Morning and evening skincare', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🧴', why: 'Daily sunscreen and moisturiser slow visible ageing more than any serum.',
  },
  {
    id: 'hp-sleep-8h', title: 'Sleep 8 hours', category: 'Health', type: 'target', target: 8, unit: 'h',
    frequency: 'daily', emoji: '😴', why: 'Memory, mood, appetite and recovery all run on sleep.',
  },
  {
    id: 'hp-screens-off-22', title: 'No screens after 22:00', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '📴', why: 'Dark, quiet evenings let melatonin do its job and sleep come faster.',
  },
  {
    id: 'hp-no-phone-first-hour', title: 'No phone for the first hour', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🌄', why: "Start the day on your terms instead of on the feed's.",
  },
  {
    id: 'hp-deep-work-2h', title: 'Do 2 hours of deep work', category: 'Work', type: 'target', target: 120, unit: 'min',
    frequency: 'daily', emoji: '🛠️', why: 'Two focused hours outproduce a whole day of interrupted work.',
  },
  {
    id: 'hp-plan-top-3', title: 'Plan the top 3 tasks', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🗓️', why: 'Deciding what matters stops the day from being decided for you.',
  },
  {
    id: 'hp-single-task', title: 'Single-task all day', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🧩', why: 'Task switching can cost up to 40% of your attention; one thing at a time.',
  },
  {
    id: 'hp-inbox-zero', title: 'Clear the inbox to zero', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '📥', why: 'An empty inbox removes a constant source of low-grade stress.',
  },
  {
    id: 'hp-tidy-desk', title: 'Tidy the desk before finishing work', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🗂️', why: 'A clean desk makes starting tomorrow easier and quicker.',
  },
  {
    id: 'hp-shutdown-ritual', title: 'Run a shutdown ritual', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🔌', why: 'A clear end to the workday lets you actually rest in the evening.',
  },
  {
    id: 'hp-read-20-pages', title: 'Read 20 pages', category: 'Growth', type: 'target', target: 20, unit: 'pages',
    frequency: 'daily', emoji: '📖', why: 'Twenty pages a day adds up to about thirty books a year.',
  },
  {
    id: 'hp-write-500-words', title: 'Write 500 words', category: 'Growth', type: 'target', target: 500, unit: 'words',
    frequency: 'daily', emoji: '✍️', why: 'Writing daily sharpens thinking faster than almost any other practice.',
  },
  {
    id: 'hp-practice-skill', title: 'Practice a skill for 30 minutes', category: 'Growth', type: 'target', target: 30, unit: 'min',
    frequency: 'daily', emoji: '🎸', why: 'Thirty deliberate minutes a day compounds into real expertise within a year.',
  },
  {
    id: 'hp-language', title: 'Practice a language for 15 minutes', category: 'Growth', type: 'target', target: 15, unit: 'min',
    frequency: 'daily', emoji: '🗣️', why: 'Short daily exposure beats long weekly sessions for retention.',
  },
  {
    id: 'hp-meditate', title: 'Meditate for 10 minutes', category: 'Mind', type: 'target', target: 10, unit: 'min',
    frequency: 'daily', emoji: '🧘', why: 'Ten minutes a day measurably lowers stress and sharpens attention.',
  },
  {
    id: 'hp-box-breathing', title: 'Do 2 minutes of box breathing', category: 'Mind', type: 'target', target: 2, unit: 'min',
    frequency: 'daily', emoji: '🌬️', why: 'Slow breathing calms the nervous system in under two minutes.',
  },
  {
    id: 'hp-journal', title: 'Journal three lines', category: 'Mind', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '📝', why: 'Writing things down clears mental clutter and reveals patterns.',
  },
  {
    id: 'hp-gratitude', title: 'Write down three things you are grateful for', category: 'Mind', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🙏', why: 'One of the most reliable mood boosters in positive psychology research.',
  },
  {
    id: 'hp-worry-dump', title: 'Do a worry dump before bed', category: 'Mind', type: 'boolean', target: 1, unit: 'time',
    frequency: 'daily', emoji: '🧠', why: 'Naming worries on paper stops them from circling at night.',
  },

  // ---- weekly ----
  {
    id: 'hp-strength-3x', title: 'Strength training', category: 'Health', type: 'target', target: 3, unit: 'times',
    frequency: 'weekly', emoji: '🏋️', why: 'Three sessions a week is the sweet spot for strength and bone density.',
  },
  {
    id: 'hp-cardio-3x', title: 'Cardio', category: 'Health', type: 'target', target: 3, unit: 'times',
    frequency: 'weekly', emoji: '🏃', why: '150 minutes a week is the dose linked to a longer, healthier life.',
  },
  {
    id: 'hp-long-walk', title: 'Go for a long walk or hike', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '🥾', why: 'One long weekly outing builds endurance and clears the head.',
  },
  {
    id: 'hp-yoga-2x', title: 'Yoga or mobility', category: 'Health', type: 'target', target: 2, unit: 'times',
    frequency: 'weekly', emoji: '🧘', why: 'Two sessions a week keep joints healthy and lifters flexible.',
  },
  {
    id: 'hp-meal-prep', title: 'Meal prep for the week', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '🥘', why: 'Prepping once removes five weekday decisions about food.',
  },
  {
    id: 'hp-clean-room', title: 'Clean the room', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '🧹', why: 'An ordered space lowers background stress and helps focus.',
  },
  {
    id: 'hp-weekly-review', title: 'Do a weekly review', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '📊', why: 'Turns a week of experience into adjustments instead of repeats.',
  },
  {
    id: 'hp-plan-week', title: 'Plan the week', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '📅', why: 'A weekly plan keeps daily tasks pointed at what actually matters.',
  },
  {
    id: 'hp-digital-declutter', title: 'Digital declutter', category: 'Work', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '🗑️', why: 'Clearing files and desktop clutter keeps your tools fast and findable.',
  },
  {
    id: 'hp-call-family', title: 'Call family or a close friend', category: 'Mind', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '📞', why: 'Strong relationships are the best-known predictor of long-term happiness.',
  },
  {
    id: 'hp-learn-summary', title: 'Write down what you learned this week', category: 'Growth', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '📚', why: "Summarising the week's lessons moves knowledge from short to long term.",
  },
  {
    id: 'hp-no-spend-day', title: 'One no-spend day', category: 'Growth', type: 'boolean', target: 1, unit: 'time',
    frequency: 'weekly', emoji: '💰', why: 'One deliberate no-spend day a week exposes impulse spending fast.',
  },

  // ---- monthly ----
  {
    id: 'hp-deep-clean', title: 'Deep clean the whole place', category: 'Health', type: 'boolean', target: 1, unit: 'time',
    frequency: 'monthly', emoji: '🧽', why: 'A monthly reset stops grime building where daily cleaning never reaches.',
  },
  {
    id: 'hp-exercise-20-days', title: 'Exercise on 20 days', category: 'Health', type: 'target', target: 20, unit: 'days',
    frequency: 'monthly', emoji: '💪', why: 'Twenty active days a month makes fitness your default, not an event.',
  },
  {
    id: 'hp-review-goals', title: 'Review monthly goals', category: 'Growth', type: 'boolean', target: 1, unit: 'time',
    frequency: 'monthly', emoji: '🧭', why: 'Monthly reviews keep goals alive instead of forgotten by February.',
  },
  {
    id: 'hp-finish-2-books', title: 'Finish 2 books', category: 'Growth', type: 'target', target: 2, unit: 'books',
    frequency: 'monthly', emoji: '📖', why: 'Two books a month is twenty-four a year; most people never finish one.',
  },
  {
    id: 'hp-try-something-new', title: 'Try something completely new', category: 'Growth', type: 'boolean', target: 1, unit: 'time',
    frequency: 'monthly', emoji: '🌱', why: 'Novelty keeps the brain flexible and routine from going stale.',
  },
  {
    id: 'hp-declutter-drawer', title: 'Declutter one drawer or shelf', category: 'Growth', type: 'boolean', target: 1, unit: 'time',
    frequency: 'monthly', emoji: '📦', why: 'One small space a month adds up to an uncluttered home in a year.',
  },
  {
    id: 'hp-review-finances', title: "Review the month's finances", category: 'Growth', type: 'boolean', target: 1, unit: 'time',
    frequency: 'monthly', emoji: '🧾', why: 'A monthly money review catches leaks while they are still small.',
  },
  {
    id: 'hp-backup-data', title: 'Back up photos and files', category: 'Growth', type: 'boolean', target: 1, unit: 'time',
    frequency: 'monthly', emoji: '🖼️', why: 'Fifteen minutes a month protects years of photos and work.',
  },
  {
    id: 'hp-act-of-service', title: 'Do one act of service', category: 'Mind', type: 'boolean', target: 1, unit: 'time',
    frequency: 'monthly', emoji: '🤝', why: 'Helping others lifts mood more reliably than helping yourself.',
  },
];

/** Every reminder preset in one group, in library order. Unknown groups yield an empty list. */
export function presetsInGroup(group: PresetGroup): ReminderPreset[] {
  return REMINDER_PRESETS.filter((p) => p.group === group);
}

/**
 * The reminder a preset becomes, ready for the caller to give an id. Always enabled, never a one-off.
 * `group` / `emoji` are library-only and are dropped; `repeatDays` is copied so later edits to the
 * user's reminder can never change the shared preset.
 */
export function presetToReminder(p: ReminderPreset): Omit<Reminder, 'id'> {
  return {
    title: p.title,
    category: p.category,
    time: p.time,
    frequency: p.frequency,
    intervalMinutes: p.intervalMinutes,
    enabled: true,
    strict: p.strict,
    speakAI: p.speakAI,
    ...(p.repeatDays?.length ? { repeatDays: [...p.repeatDays] } : {}),
    ...(p.dayOfMonth !== undefined ? { dayOfMonth: p.dayOfMonth } : {}),
    ...(p.aiNote ? { aiNote: p.aiNote } : {}),
  };
}

/** The habit a preset becomes, ready for the caller to give an id and `createdAt`. */
export function presetToHabit(p: HabitPreset): Omit<Habit, 'id' | 'createdAt'> {
  return {
    title: p.title,
    category: p.category,
    type: p.type,
    target: p.target,
    unit: p.unit,
    frequency: p.frequency,
  };
}

/** True when a reminder is this preset — by title, ignoring case and surrounding whitespace. */
export function reminderMatchesPreset(r: { title: string }, p: ReminderPreset): boolean {
  return r.title.trim().toLowerCase() === p.title.trim().toLowerCase();
}

/**
 * v5 "Add a full starter day" — the twelve daily anchors (wake → lights out) a new user most
 * likely wants. Chosen by title from the library above so there is a single source of truth.
 */
const STARTER_DAY_TITLES = [
  'Wake up and get out of bed',
  'Make your bed',
  'Drink a glass of water',
  'Review your top 3 tasks',
  'Reset your posture',
  'Hydration check: drink some water',
  "Plan tomorrow's top 3",
  'Read 20 pages',
  'Start your wind-down',
  'Write a gratitude note',
  'No screens after 22:00',
  'Lights out',
];
export const STARTER_DAY_PRESETS: ReminderPreset[] = STARTER_DAY_TITLES.map((title) => REMINDER_PRESETS.find((p) => p.title === title)).filter((p): p is ReminderPreset => Boolean(p));
