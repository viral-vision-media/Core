/**
 * v3 shared AI context — the text the agent, planner, coach initiative and weekly review see.
 * Split out of AgentView so every v3 AI feature describes the same day in the same words.
 */
import type { CoreData } from '../types/core';
import { formatTime12h, isHabitComplete, toDateKey } from './date';
import { memoryToText } from './agentMemory';
import { rewardsToText } from './rewards';
import { fastingToText } from './fasting';
import { auditsToText } from './audits';
import { buildDayTimeline, focusHoursToText, focusHourStats, timelineToText } from './timeline';
import { sleepDebt, sleepDebtToText } from './sleepDebt';
import { auditsPerDay } from './strictness';
import { todaySession } from './workoutPlan';
import { assessmentToText, weeklyAssessment } from './weekly';
import { rankLine, rankState } from './xp';
import { formatMinutesAway, topRiskWindow } from './urgeRisk';

/** Lines describing everything v3 added (used by the chat agent and the background features). */
export function v3ContextLines(data: CoreData, now: Date = new Date()): string[] {
  const today = toDateKey(now);
  const lines: string[] = [];
  const memory = memoryToText(data.agentMemory, 10);
  if (memory) lines.push(`Coach memory (true facts about the user):\n${memory}`);
  const stakes = (data.stakes || []).filter((s) => s.active);
  if (stakes.length) {
    const verdicts = data.stakeLogs?.[today] || {};
    lines.push(
      `Commitment stakes: ${stakes
        .map((s) => `"${s.rule}" → ${s.penalty} (today: ${verdicts[s.id] || 'unmarked'}, ${s.misses} misses)`)
        .join('; ')}`
    );
  }
  lines.push(rewardsToText(data.rewards, data));
  if (data.fasting?.enabled) lines.push(fastingToText(data.fasting, data.fastLogs, now));
  lines.push(auditsToText(now, auditsPerDay(data.settings), data.audits?.[today] || 0));
  const plan = data.dayPlans?.[today] || [];
  if (plan.length) lines.push(`Today's plan: ${plan.map((p) => `${p.time} ${p.title}${p.aiNote ? ` (${p.aiNote})` : ''}`).join('; ')}`);
  const session = todaySession(data.workoutPlan, now);
  if (data.workoutPlan) {
    lines.push(
      `Workout plan (${data.workoutPlan.goal}, ${data.workoutPlan.level}): today = ${
        session ? `${session.title}: ${session.exerciseIds.map((id) => id.replace(/_/g, ' ')).join(', ')} ${session.sets}x${session.reps}` : 'rest day'
      }`
    );
  }
  lines.push(timelineToText(buildDayTimeline({ samples: data.activitySamples, focusSessions: data.focusSessions, sleepHours: data.dailyLogs[today]?.sleepHours, wakeTime: data.settings.wakeTime, now }), data.appUsage?.[today]));
  lines.push(focusHoursToText(focusHourStats(data.focusSessions, today, 30)));
  lines.push(sleepDebtToText(sleepDebt(data.dailyLogs, data.settings.sleepGoalHours, today, 14)));
  lines.push(`Last 7 days: ${assessmentToText(weeklyAssessment(data, today))}`);
  // v4: rank / badges + urge-risk forecast (zero tokens, shared by agent, planner, initiative, review)
  try {
    lines.push(rankLine(rankState(data)));
    const risk = topRiskWindow(data.triggers, now);
    if (risk) lines.push(`Urge-risk forecast: next risky window ${risk.label} (${formatMinutesAway(risk.minutesUntil ?? 0)}, ${risk.count} logged slips).`);
  } catch {
    // rank is an extra — never block the snapshot
  }
  return lines;
}

/** Compact day description for background AI features (initiative, day planner, weekly review). */
export function buildContextSnapshot(data: CoreData, weatherText: string, now: Date = new Date()): string {
  const today = toDateKey(now);
  const m = data.dailyLogs[today] || { waterMl: 0, sleepHours: 0, workoutMinutes: 0, focusMinutes: 0, screenTimeHours: 0, pagesRead: 0, mood: 0, energy: 0 };
  const log = data.habitLogs[today] || {};
  const habits = data.habits.map((h) => `${h.title}${isHabitComplete(h, log[h.id]) ? '✓' : '…'}`).join(', ');
  const openTasks = data.tasks.filter((t) => !t.completed).slice(0, 6).map((t) => t.title).join('; ');
  return [
    `Time: ${formatTime12h(now)} (${today}), wake ${data.settings.wakeTime}, bedtime ${data.settings.bedTime}${weatherText ? `, weather ${weatherText}` : ''}.`,
    `Habits today (${data.habits.filter((h) => isHabitComplete(h, log[h.id])).length}/${data.habits.length}): ${habits || 'none'}`,
    `Water ${m.waterMl}/${data.settings.waterGoalMl}ml, workout ${m.workoutMinutes || 0}m, focus ${m.focusMinutes || 0}m, screen ${Number(m.screenTimeHours || 0).toFixed(1)}h, sleep last night ${m.sleepHours || 0}h, pages ${m.pagesRead || 0}.`,
    openTasks ? `Open tasks: ${openTasks}` : '',
    ...v3ContextLines(data, now),
  ]
    .filter(Boolean)
    .join('\n');
}

/** What the day planner must not duplicate: today's reminders and the existing plan. */
export function plannerExistingText(data: CoreData, now: Date = new Date()): string {
  const today = toDateKey(now);
  const day = now.getDay();
  const reminders = data.reminders
    .filter((r) => r.enabled && !r.intervalMinutes && !r.oneOffDate && (!r.repeatDays || r.repeatDays.length === 0 || r.repeatDays.length === 7 || r.repeatDays.includes(day)))
    .slice(0, 30)
    .map((r) => `${r.time} ${r.title}`);
  const plan = (data.dayPlans?.[today] || []).map((p) => `${p.time} ${p.title}`);
  const doses = (data.medicines || []).flatMap((med) => med.times.map((t) => `${t} ${med.name} dose`));
  return [...plan, ...reminders, ...doses].join('; ') || 'nothing';
}
