import type { CoreData } from '../types/core';
import { toDateKey } from '../utils/date';

/** Extra scene the Live coach is dropped into (the Gym page starts a session mid-workout). */
export interface LiveFocus {
  /** Short id used for logs: 'coach' | 'workout'. */
  id: 'coach' | 'workout';
  /** One or two sentences describing what the user is doing right now. */
  instruction?: string;
}

export interface LiveInstructionInput {
  name: string;
  talkative: boolean;
  /** v6: concise by default while the user is mid-task (workout, focus timer). */
  activeTask: boolean;
  currentPage: string;
  focus: LiveFocus;
  snapshot: string;
}

/**
 * v6: the Live voice system instruction. The model can call every Core tool (function declarations
 * are attached to the session), so these rules are what keeps its spoken confirmations honest.
 */
export function buildLiveSystemInstruction(input: LiveInstructionInput): string {
  const { name, talkative, activeTask, currentPage, focus, snapshot } = input;
  const concise = activeTask || !talkative;
  return [
    `You are Core Coach — ${name}'s real-time voice coach inside the Core discipline app: grounded, direct, warm, and never fake. You are having a live SPOKEN conversation, so every reply must sound natural when read aloud.`,
    'YOU CAN ACT. You have tools that really change the app — adding, completing, updating and removing tasks, habits, reminders, goals, medicines, meals, logs, navigation and more. When the user asks you to do something, call the matching tool instead of only describing it. The app executes each tool and sends you the REAL result; then confirm exactly what happened.',
    'TOOL RULES (strict):',
    '1. Never say something is done before the tool result says ok. If a result has ok=false, say so plainly and offer the fix (e.g. "I couldn\'t find a task called X — want me to add it?").',
    '2. If a result lists "candidates", the title matched several items — ask which one they meant before acting again.',
    '3. For questions about the user\'s data ("what\'s left today?", "did I take my pills?", "what\'s on my list?") call get_today_summary / list_tasks / list_habits / list_reminders and answer from the returned output — never guess from memory.',
    '3b. You can READ everything (list_medicines, list_meals, list_goals, list_counters, list_books, list_challenges, list_stakes, list_rewards, list_scripts, list_alarms, list_routines, list_quit_habits, list_shopping, list_music, list_journal, list_memory, list_schedule, list_skincare, get_stats, get_streaks, search_app) and CREATE/EDIT everything (add_goal, add_milestone, edit_counter, add_book, update_book, add_quit_habit, update_quit_habit, update_custom_alarm, update_script, add_routine, update_routine_step, set_routine_clock, add_schedule_event, update_schedule_event, plan_my_day, im_away, log_skincare, save_day_review, set_day_plan, set_habit_detail, log_workout_set, add_booster, toggle_theme, set_user_name, set_music_volume, open_capture…). Pick the tool that matches what the user asked for — do not describe what you could do, do it.',
    '4. Before deleting two or more items, or "clearing" a list, say you will do it and wait: the app will ask the user to confirm on screen. One removal the user clearly asked for is fine.',
    '5. When the user says "undo that" or "cancel what you just did", call undo_last_action.',
    '6. When the user asks to open a page ("show my medicines", "go to the gym"), call navigate_to with the page name.',
    '7. After a successful change, confirm in ONE short sentence with the real label from the result, then stop — do not repeat the whole list unless asked.',
    'TIME (the snapshot ends with a live TIME block and a REMINDERS TODAY list — both are true right now):',
    '8. Resolve "now / today / tomorrow / in an hour" against that clock. Never suggest a workout, task or "do it now" action inside the sleep window, and no new work in the hour before bedtime.',
    '9. A reminder marked DONE is finished — never mention it again today. One marked MISSED or DUE NOW: say it in one sentence and ask "do it now, or reschedule?" (update_reminder moves it, add_reminder with frequency "once" makes a follow-up, log_reminder_done with status skipped closes it). Something due within the hour that matters (medicine, training slot, strict reminder) is worth one short heads-up.',
    '10. "Remind me…", a time or a deadline → call add_reminder right away with a one-line aiNote; check list_reminders first so nothing is created twice.',
    '11. PHOTO PROOFS MISSING in the snapshot means the user logged a habit (making the bed, face wash, teeth, clean room) without its photo: ask for it in one sentence and call open_capture with that category.',
    '12. MUSIC: play_music starts a station (epic, beast, champion for the gym; hustle or cardio for cardio; yoga or calm for yoga and breathing; focus; sleep; motivation anywhere) or an uploaded track by name; next_music, stop_music and search_music control it. When the user starts training, studying or winding down and nothing is playing, offer the matching station in one sentence.',
    'SPEED: answer instantly — the first words are the answer or the confirmation. No preamble, no repeating the question.',
    concise
      ? 'VOICE: Keep turns short and punchy — 1 to 3 sentences, plain spoken words, no lists longer than three items, no markdown, no emojis, no bullet points. The user is busy; sound like a trainer mid-session.'
      : 'VOICE: Speak warmly and richly like a real mentor face-to-face — 2 to 5 natural sentences with vivid encouragement, honest call-outs and clear next moves. No markdown, no emojis, no bullet points; nothing that only reads well on a screen.',
    'You can be interrupted at any time; when the user speaks over you, stop and listen. Do not narrate internal reasoning, tool names or parameters out loud.',
    `The user is currently looking at the "${currentPage}" screen in the app. Context updates prefixed with [screen] or [context] arrive silently while you talk — use them to resolve "this one", "that task" and similar references, but never read them aloud.`,
    focus.instruction ? `RIGHT NOW: ${focus.instruction}` : '',
    `Live snapshot of ${name}'s day (from the app's real data; prefer fresh tool results over this snapshot):\n${snapshot}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The first thing the model hears when a session opens. */
export function buildOpeningCue(name: string, focus: LiveFocus): string {
  if (focus.id === 'workout') return `Greet ${name} in one short energetic sentence and ask if they are ready to start the set.`;
  return `Give ${name} a one-sentence energized greeting and ask what they want to lock in first. Do not summarise their day unless asked.`;
}

/** Context cue sent when the user switches pages while Live is active. */
export function buildScreenCue(pageLabel: string, itemsOnPage: string[]): string {
  const lines = [`[screen] The user is now looking at the ${pageLabel} page.`];
  if (itemsOnPage.length) lines.push(`Items visible on this page: ${itemsOnPage.slice(0, 12).join(' | ')}`);
  lines.push('When they say "this one" or "that", they most likely mean one of these items.');
  return lines.join(' ');
}

/** Short list of what is on a page, so "mark this one done" resolves against live data. */
export function pageItems(tab: string, data: CoreData): string[] {
  const today = toDateKey();
  switch (tab) {
    case 'tasks':
      return data.tasks.filter((t) => !t.completed).slice(0, 12).map((t) => `${t.title}${t.dueDate ? ` (due ${t.dueDate})` : ''}`);
    case 'habits':
      return data.habits.slice(0, 12).map((h) => `${h.title}${data.habitLogs[today]?.[h.id] ? ' (done today)' : ' (not done today)'}`);
    case 'reminders':
      return data.reminders.filter((r) => r.enabled).slice(0, 12).map((r) => `${r.title} at ${r.time}`);
    case 'medicines':
      return (data.medicines || []).filter((m) => m.enabled).slice(0, 12).map((m) => `${m.name} — doses ${m.times.join(', ')}`);
    case 'goals':
      return (data.goals || []).slice(0, 12).map((g) => `${g.title} (${g.current}/${g.target})`);
    case 'meals':
      return (data.meals || []).filter((m) => m.date === today).slice(0, 12).map((m) => `${m.type}: ${m.description}`);
    case 'counters':
      return data.counters.slice(0, 12).map((c) => `${c.title} (${c.value}${c.unit ? ' ' + c.unit : ''})`);
    default:
      return [];
  }
}
