// Agent tool definitions shared by the Express server (server.ts) and the
// in-app direct Gemini client (src/services/ai.ts).
// Keep this list in sync with the action executor in App.tsx (executeAgentActions).

export const AGENT_TOOLS = [
  {
    type: 'function' as const,
    name: 'log_water',
    description: 'Add water intake in milliliters for today (e.g., 250 for 1 glass, 500 for a bottle).',
    parameters: {
      type: 'object',
      properties: {
        amountMl: { type: 'number', description: 'Amount of water in ml (positive number).' },
      },
      required: ['amountMl'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_habit',
    description: 'Create a new daily self-improvement habit.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short clear habit name.' },
        category: { type: 'string', enum: ['Health', 'Mind', 'Work', 'Growth'] },
        type: { type: 'string', enum: ['boolean', 'target'] },
        target: { type: 'number', description: 'Daily target (1 for boolean).' },
        unit: { type: 'string', description: 'Unit like min, pages, reps, or done.' },
      },
      required: ['title', 'category'],
    },
  },
  {
    type: 'function' as const,
    name: 'toggle_habit',
    description: 'Mark an existing habit completed or incomplete for today by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the habit title.' },
        completed: { type: 'boolean' },
      },
      required: ['titleMatch', 'completed'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_task',
    description: 'Create a new to-do task.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task description.' },
        priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
        category: { type: 'string', description: 'Category like Health, Work, Personal, Finance.' },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'complete_task',
    description: 'Mark a task as completed by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the task title.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_counter',
    description: 'Create a custom counter or clean-streak tracker.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        unit: { type: 'string' },
        step: { type: 'number' },
        goal: { type: 'number' },
        kind: { type: 'string', enum: ['count', 'streak'] },
      },
      required: ['title'],
    },
  },
  {
    type: 'function' as const,
    name: 'update_counter',
    description: 'Increment or decrement an existing counter by a delta amount.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string' },
        delta: { type: 'number', description: 'Amount to add (positive) or subtract (negative).' },
      },
      required: ['titleMatch', 'delta'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_mood_energy',
    description: 'Log today mood and/or energy on a 1 to 5 scale.',
    parameters: {
      type: 'object',
      properties: {
        mood: { type: 'number', description: '1 (Rough) to 5 (Great).' },
        energy: { type: 'number', description: '1 (Drained) to 5 (Peak).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'log_sleep',
    description: 'Log sleep hours and optional quality (1-5) for today.',
    parameters: {
      type: 'object',
      properties: {
        hours: { type: 'number' },
        quality: { type: 'number' },
      },
      required: ['hours'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_workout',
    description: 'Log workout/exercise minutes and activity type for today.',
    parameters: {
      type: 'object',
      properties: {
        minutes: { type: 'number' },
        workoutType: {
          type: 'string',
          description: 'e.g., Incline Push-Ups, Decline Push-Ups, Wall Sit, Bed Workout, Calisthenics, Yoga.',
        },
      },
      required: ['minutes'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_screen_time',
    description: 'Set or log today phone screen time in hours to monitor phone discipline.',
    parameters: {
      type: 'object',
      properties: {
        hours: { type: 'number', description: 'Total screen time hours today (e.g. 2.5).' },
      },
      required: ['hours'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_reminder',
    description:
      'Create a reminder for water, breathing, gym/exercise, room/bed making/cleaning, shower/care, focus, sleep, or posture/screen breaks.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        time: { type: 'string', description: '24-hour time HH:MM, e.g. 08:30 or 18:00.' },
        category: {
          type: 'string',
          enum: [
            'Water',
            'Breathing',
            'Gym',
            'Focus',
            'Sleep',
            'Stoic',
            'Meal',
            'Care',
            'Room',
            'Wake',
            'Posture',
            'General',
          ],
        },
        intervalMinutes: {
          type: 'number',
          description: 'Optional repeating interval in minutes (e.g. 60 for hourly). Use 0 for daily at exact time.',
        },
      },
      required: ['title', 'category'],
    },
  },
  {
    type: 'function' as const,
    name: 'remove_habit',
    description: 'Delete an existing daily habit by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the habit title to remove.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'remove_task',
    description: 'Delete an existing to-do task by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the task title to remove.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'remove_reminder',
    description: 'Delete an existing reminder by matching its title.',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keywords matching the reminder title to remove.' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_meal',
    description: 'Log a meal (Breakfast, Lunch, Dinner, or Snack) eaten today with calories and macros.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['Breakfast', 'Lunch', 'Dinner', 'Snack'] },
        description: { type: 'string', description: 'What was eaten.' },
        calories: { type: 'number', description: 'Optional approximate calories.' },
        proteinGrams: { type: 'number', description: 'Optional approximate protein in grams.' },
        carbsGrams: { type: 'number', description: 'Optional approximate carbs in grams.' },
        fatGrams: { type: 'number', description: 'Optional approximate fat in grams.' },
      },
      required: ['type', 'description'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_care',
    description:
      'Check off daily hygiene, oral/face care, & room environment (bath/shower, skincareAm, skincarePm, makeBed, openWindows, cleanRoom, brushAm, brushEve, brushNight, faceWashAm, faceWashEve, faceWashNight).',
    parameters: {
      type: 'object',
      properties: {
        item: {
          type: 'string',
          enum: [
            'bath',
            'skincareAm',
            'skincarePm',
            'makeBed',
            'openWindows',
            'cleanRoom',
            'brushAm',
            'brushEve',
            'brushNight',
            'faceWashAm',
            'faceWashEve',
            'faceWashNight',
          ],
        },
        done: { type: 'boolean' },
      },
      required: ['item'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_shampoo',
    description: 'Log a hair wash / shampoo session today and update the weekly shampoo cadence.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'log_book_pages',
    description: 'Log pages read today in a book (or create a new book if none exists).',
    parameters: {
      type: 'object',
      properties: {
        pages: { type: 'number' },
        bookTitle: { type: 'string' },
      },
      required: ['pages'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_custom_alarm',
    description: 'Create an additional custom alarm at a 24-hour HH:MM time with a clear label.',
    parameters: {
      type: 'object',
      properties: {
        time: { type: 'string', description: '24-hour HH:MM time, e.g. 05:45 or 14:30.' },
        label: { type: 'string' },
        hardUnlock: { type: 'boolean' },
      },
      required: ['time', 'label'],
    },
  },
  {
    type: 'function' as const,
    name: 'set_alarm',
    description: 'Update the morning wake-up hard alarm time, label, or enabled status.',
    parameters: {
      type: 'object',
      properties: {
        time: { type: 'string', description: '24-hour HH:MM time, e.g. 05:30 or 06:00.' },
        enabled: { type: 'boolean' },
        label: { type: 'string' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'add_routine_step',
    description: 'Add a new step to the Morning or Evening daily routine.',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: ['Morning', 'Evening'] },
        title: { type: 'string' },
        minutes: { type: 'number' },
      },
      required: ['period', 'title'],
    },
  },
  {
    type: 'function' as const,
    name: 'add_journal',
    description: 'Add a daily journal reflection entry.',
    parameters: {
      type: 'object',
      properties: {
        win: { type: 'string' },
        lesson: { type: 'string' },
        gratitude: { type: 'string' },
        note: { type: 'string' },
        mood: { type: 'number' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'navigate_tab',
    description: 'Open a specific standalone page in the Core app.',
    parameters: {
      type: 'object',
      properties: {
        tab: {
          type: 'string',
          enum: [
            'today',
            'habits',
            'counters',
            'tasks',
            'routines',
            'goals',
            'water',
            'breathing',
            'gym',
            'sleep',
            'meals',
            'timers',
            'reminders',
            'ai',
            'charts',
            'focus',
            'journal',
            'discipline',
            'quit',
            'settings',
          ],
        },
      },
      required: ['tab'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_quit_craving',
    description: 'Log either defeating a craving or resetting a quit addiction clock (Smoking, Nail Biting, TV, Bad Scroll, etc.).',
    parameters: {
      type: 'object',
      properties: {
        habitMatch: { type: 'string', description: 'Keyword like smoking, nail, tv, or scroll.' },
        outcome: { type: 'string', enum: ['defeated', 'reset'] },
      },
      required: ['habitMatch', 'outcome'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_booster',
    description: 'Mark a natural daily health booster as taken (Garlic cloves, Fresh ginger, Warm lemon water, Turmeric, Almonds, Green tea, Honey water, Sunlight).',
    parameters: {
      type: 'object',
      properties: {
        titleMatch: { type: 'string', description: 'Keyword such as garlic, ginger, lemon, turmeric, almonds, tea, or honey.' },
        done: { type: 'boolean' },
      },
      required: ['titleMatch'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_bed_escape',
    description: 'Control the Bed-Loop Breaker: launch the 60-second escape mission, mark user OUT of bed (+1 win), or mark IN bed (sleep only).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['open_mission', 'out_of_bed', 'in_bed'] },
      },
      required: ['action'],
    },
  },
  {
    type: 'function' as const,
    name: 'log_expense',
    description: 'Log a daily expense entry for spending discipline.',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number' },
        label: { type: 'string' },
        category: { type: 'string', enum: ['Food', 'Needs', 'Impulse', 'Bills', 'Other'] },
      },
      required: ['amount', 'label'],
    },
  },
  {
    type: 'function' as const,
    name: 'toggle_no_spend',
    description: 'Toggle today as a No-Spend discipline day.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'lock_morning_contract',
    description: 'Lock in the user 3 non-negotiable Must-Win goals for today.',
    parameters: {
      type: 'object',
      properties: {
        wins: {
          type: 'array',
          items: { type: 'string' },
          description: 'Up to 3 concrete wins for today.',
        },
      },
      required: ['wins'],
    },
  },
  {
    type: 'function' as const,
    name: 'open_panic_reset',
    description: 'Immediately open the 90-second emergency Panic Reset urge shield.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

export type AgentToolName =
  | 'log_water'
  | 'add_habit'
  | 'toggle_habit'
  | 'add_task'
  | 'complete_task'
  | 'add_counter'
  | 'update_counter'
  | 'log_mood_energy'
  | 'log_sleep'
  | 'log_workout'
  | 'log_screen_time'
  | 'add_reminder'
  | 'remove_habit'
  | 'remove_task'
  | 'remove_reminder'
  | 'log_meal'
  | 'log_care'
  | 'log_shampoo'
  | 'log_book_pages'
  | 'add_custom_alarm'
  | 'set_alarm'
  | 'add_routine_step'
  | 'add_journal'
  | 'navigate_tab'
  | 'log_quit_craving'
  | 'log_booster'
  | 'log_bed_escape'
  | 'log_expense'
  | 'toggle_no_spend'
  | 'lock_morning_contract'
  | 'open_panic_reset';

/** Every tool name the model is allowed to call — used to validate model output. */
export const AGENT_TOOL_NAMES = new Set<string>(AGENT_TOOLS.map((t) => t.name));
