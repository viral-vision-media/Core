/**
 * v3 shared AI context — the text the agent, planner, coach initiative and weekly review see.
 * Split out of AgentView so every v3 AI feature describes the same day in the same words.
 */
import type { CoreData } from '../types/core';
import { activeChallenges, evaluateChallenge } from './challengeEngine';
import { journeyDays } from './journey';
import { intentionSentence } from './habitIntent';
import { formatTime12h, isHabitComplete, toDateKey } from './date';
import { now as clockNow, wall } from './clock';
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
import { habitMissedPeriods, habitProgress, outcomeStats } from './recurrence';
import { weekStartKey } from './date';

/**
 * Lines describing everything v3 added (used by the chat agent and the background features).
 * `now` is the location wall clock (`wall()`): the day, the eating window, the audits and the
 * timeline are all read from its calendar fields.
 */
export function v3ContextLines(data: CoreData, now: Date = wall()): string[] {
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
    // topRiskWindow works on real instants (it returns one); the wall clock is "now" too, so the real one is used.
    const risk = topRiskWindow(data.triggers, clockNow());
    if (risk) lines.push(`Urge-risk forecast: next risky window ${risk.label} (${formatMinutesAway(risk.minutesUntil ?? 0)}, ${risk.count} logged slips).`);
  } catch {
    // rank is an extra — never block the snapshot
  }
  // v5: missed tracking + recurrence-aware habits (zero tokens)
  try {
    lines.push(...v5ContextLines(data, today));
  } catch {
    // never block the snapshot
  }
  // v5.5: challenges, day review, habit intentions
  try {
    lines.push(...v55ContextLines(data, today));
    lines.push(...v56ContextLines(data, today));
  } catch {
    // never block the snapshot
  }
  return lines;
}

/** v5.5: active challenges (with what the coach should say about them), the day review, habit anchors. */
export function v55ContextLines(data: CoreData, today: string): string[] {
  const lines: string[] = [];
  for (const ch of activeChallenges(data.challenges)) {
    const p = evaluateChallenge(ch, today);
    const rest = ch.mode === 'flexible' ? `, ${p.freeLeft} free day${p.freeLeft === 1 ? '' : 's'} left` : ', strict: one miss restarts';
    lines.push(
      `Challenge "${ch.title}": day ${p.daysDone} of ${ch.days} (${p.progressPct}%), started ${ch.startDate}, ${p.calendarDay} calendar days in${rest}; today ${p.todayIsRest ? 'is a rest day' : p.todayKept ? 'checked in' : 'NOT checked in yet'}${p.failed ? ', FAILED (too many missed days)' : ''}${p.completed ? ', COMPLETE' : ''}. Rules: ${ch.rules.join('; ')}.`
    );
  }
  const done = (data.challenges || []).filter((c) => c.status === 'completed').length;
  if (done) lines.push(`Challenges completed so far: ${done}.`);
  const review = data.dayReviews?.[today];
  lines.push(review ? `Day review today: ${review.rating}/10, win: ${review.win || '—'}` : 'Day review for today: not written yet (rate the day, one win, one photo).');
  const anchored = (data.habits || []).filter((h) => h.cue || h.backup).slice(0, 6);
  if (anchored.length) lines.push(`Habit anchors: ${anchored.map((h) => `${h.title} — ${intentionSentence(h) || ''}`).join(' | ')}.`);
  return lines;
}

/** v5: what was missed, reminder adherence and weekly / monthly habit progress. */
export function v5ContextLines(data: CoreData, today: string): string[] {
  const lines: string[] = [];
  const logs = data.reminderLogs || {};
  const todayOutcomes = logs[today] || {};
  const missedToday = Object.entries(todayOutcomes)
    .filter(([, o]) => o.status === 'missed')
    .map(([id]) => data.reminders.find((r) => r.id === id)?.title)
    .filter(Boolean);
  const doneToday = Object.values(todayOutcomes).filter((o) => o.status === 'done').length;
  if (missedToday.length || doneToday) {
    lines.push(`Reminders today: ${doneToday} done${missedToday.length ? `, MISSED: ${missedToday.join(', ')}` : ', nothing missed'}.`);
  }
  const week = outcomeStats(logs, weekStartKey(today), today);
  const month = outcomeStats(logs, `${today.slice(0, 7)}-01`, today);
  if (week.adherence !== null) lines.push(`Reminder adherence: this week ${Math.round(week.adherence * 100)}% (${week.done} done, ${week.missed} missed), this month ${month.adherence === null ? '—' : `${Math.round(month.adherence * 100)}%`}.`);
  const periodic = (data.habits || []).filter((h) => h.frequency && h.frequency !== 'daily');
  if (periodic.length) {
    lines.push(
      `Weekly / monthly habits: ${periodic
        .map((h) => {
          const p = habitProgress(h, data.habitLogs, today);
          const missed = habitMissedPeriods(h, data.habitLogs, today, 60).length;
          return `${h.title} ${p.current}/${p.target} ${h.frequency}${missed ? ` (${missed} ${h.frequency}${missed === 1 ? '' : 's'} missed)` : ''}`;
        })
        .join('; ')}.`
    );
  }
  return lines;
}

/** Compact day description for background AI features (initiative, day planner, weekly review). `now` is the location wall clock. */
export function buildContextSnapshot(data: CoreData, weatherText: string, now: Date = wall()): string {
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

/** What the day planner must not duplicate: today's reminders and the existing plan. `now` is the location wall clock. */
export function plannerExistingText(data: CoreData, now: Date = wall()): string {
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

/** v5.6: what the user kept of the last few days — so the coach can answer "what did I do yesterday" by voice. */
export function v56ContextLines(data: CoreData, today: string, nowDays = 5): string[] {
  const days = journeyDays(data, 14).filter((d) => d.date < today).slice(0, Math.max(1, nowDays)).reverse();
  if (!days.length) return [];
  const weekday = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
  const clipText = (t: string, n: number) => {
    const clean = t.trim().replace(/\s+/g, ' ');
    return clean.length > n ? `${clean.slice(0, n - 1).trimEnd()}…` : clean;
  };
  const lines = days.map((d) => {
    const parts: string[] = [];
    if (d.photos.length) {
      parts.push(`${d.photos.length} photo${d.photos.length === 1 ? '' : 's'} (${d.photos.slice(0, 4).map((p) => `${p.category}${p.caption ? `: ${clipText(p.caption, 70)}` : p.note ? `: ${clipText(p.note, 50)}` : ''}`).join('; ')})`);
    }
    if (d.review?.rating) parts.push(`rated ${d.review.rating}/10${d.review.win ? `, win: ${clipText(d.review.win, 80)}` : ''}`);
    if (d.challengeDays.length) parts.push(d.challengeDays.map((c) => `${c.title}: ${c.status === 'done' ? 'kept' : 'rest day'}`).join(', '));
    if (d.habitNotes.length) parts.push(d.habitNotes.map((h) => `${h.title}${h.detail.rating ? ` felt ${h.detail.rating}/5` : ''}${h.detail.note ? `: ${clipText(h.detail.note, 60)}` : ''}`).join('; '));
    const j = d.journals[0];
    if (j?.win) parts.push(`journal win: ${clipText(j.win, 80)}`);
    return `${weekday(d.date)} ${d.date}: ${parts.join(' · ')}`;
  });
  return [`Recent days kept (oldest first):\n${lines.join('\n')}`];
};
