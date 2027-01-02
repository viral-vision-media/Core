import type { CoreData, ProofCategory } from '../types/core';
import type { WeatherState } from '../hooks/useWeather';
import { addDays, emptyDailyMetrics, formatHHMM12h, formatTime12h, getLastNDays, isHabitComplete, toDateKey } from '../utils/date';
import { hourlyLine, showerAdvice } from '../utils/weather';
import { hydrationInsight, hydrationPattern } from '../utils/hydration';
import { medicinesToText } from '../utils/medicines';
import { activityToText } from '../utils/activity';
import { v3ContextLines } from '../utils/aiSnapshot';
import { wall, wallMinutes, realNowMs } from '../utils/clock';
import { buildReminderTimeline, buildTimeContext, englishWeekday } from '../utils/timeAwareness';
import { activeRoutineStep, formatRange, nextRoutineStep, routineDueOn, stepTimes, stepStatus, nowMinutes } from '../utils/routineTimeline';
import { buildDayTimeline, eventsForDay, findConflicts, freeSlots, nowOrNext } from '../utils/schedule';
import { skincareTimelineLine } from '../utils/skincare';
import { counterLine } from '../utils/counterStats';
import { parseHHMMToMinutes } from '../utils/date';

export interface SnapshotBattery {
  level: number | null;
  charging: boolean;
}

/**
 * The coach's live snapshot of the user's day — shared by text chat (/api/agent `contextSummary`)
 * and the Live voice system instruction (v6: moved out of AgentView so both live in the coach provider).
 */
export function buildCoachSnapshot(data: CoreData, weather: WeatherState, battery?: SnapshotBattery | null): string {
  const today = toDateKey();
  const yesterday = addDays(today, -1);
  const metrics = data.dailyLogs[today] || emptyDailyMetrics();
  const yMetrics = data.dailyLogs[yesterday] || emptyDailyMetrics();
  const hLog = data.habitLogs[today] || {};
  const yLog = data.habitLogs[yesterday] || {};
  const doneHabits = data.habits.filter((h) => isHabitComplete(h, hLog[h.id])).length;
  const missedYesterday = data.habits.filter((h) => !isHabitComplete(h, yLog[h.id])).map((h) => h.title);
  const openTasks = data.tasks.filter((t) => !t.completed).slice(0, 6).map((t) => {
    const diff = t.dueDate ? Math.round((new Date(`${t.dueDate}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / 86400000) : 0;
    return `${t.title}${t.dueDate ? (diff < 0 ? ` (overdue ${-diff}d)` : diff === 0 ? ' (due today)' : ` (due in ${diff}d)`) : ''}`;
  });
  const yMissedTasks = data.tasks.filter((t) => !t.completed && t.dueDate === yesterday).map((t) => t.title);
  const todayMealEntries = (data.meals || []).filter((m) => m.date === today);
  const todayCalories = todayMealEntries.reduce((s, m) => s + (m.calories || 0), 0);
  const todayProtein = todayMealEntries.reduce((s, m) => s + (m.proteinGrams || 0), 0);
  const todayMeals = todayMealEntries.map(
    (m) => `${m.type}: ${m.description}${m.calories ? ` (${m.calories} kcal` : ''}${m.proteinGrams ? `, ${m.proteinGrams}g P)` : m.calories ? ')' : ''}`
  );
  const care = metrics.dailyChecklist || {};
  // v7: which care items still lack their photo proof today (the coach asks for the photo).
  const proofCatsToday = new Set((data.proofs || []).filter((p) => p.date === today).map((p) => p.category));
  const careMark = (done: boolean | undefined, category: ProofCategory) => (done ? (proofCatsToday.has(category) ? 'done+photo' : 'done, NO PHOTO') : 'pending');
  const missingPhoto = [
    care.makeBed && !proofCatsToday.has('Make Bed') ? 'Make Bed' : '',
    (care.faceWashAm || care.faceWashEve || care.faceWashNight) && !proofCatsToday.has('Face Wash') ? 'Face Wash' : '',
    (care.brushAm || care.brushEve || care.brushNight) && !proofCatsToday.has('Brush Teeth') ? 'Brush Teeth' : '',
    care.cleanRoom && !proofCatsToday.has('Clean Room') ? 'Clean Room' : '',
  ].filter(Boolean);
  const habitTitles = data.habits.map((h) => `${h.title} (${isHabitComplete(h, hLog[h.id]) ? 'done' : 'pending'})`);

  const last7 = getLastNDays(today, 7);
  const avg7Pct = data.habits.length
    ? Math.round(
        last7.reduce((sum, key) => {
          const l = data.habitLogs[key] || {};
          const d = data.habits.filter((h) => isHabitComplete(h, l[h.id])).length;
          return sum + (d / data.habits.length) * 100;
        }, 0) / last7.length
      )
    : 0;
  const last30 = getLastNDays(today, 30);
  const avg30Water = Math.round(last30.reduce((sum, key) => sum + (data.dailyLogs[key]?.waterMl || 0), 0) / last30.length);

  const liveMin = wallMinutes();
  const weatherLine =
    (weather.tempC !== null ? `${weather.tempC}°C / ${weather.tempF}°F, ${weather.condition}, Humidity ${weather.humidity}%` : 'unavailable') +
    (weather.hourly?.length ? ` | Rest of today: ${hourlyLine(weather.hourly, liveMin)}` : '');
  // v9: the coach reasons from drink TIMES and the forecast, not just totals.
  const hydration = hydrationPattern(data.waterLog, today, liveMin);
  const hydrationLine = hydrationInsight(hydration, data.settings.waterGoalMl || 2500, metrics.waterMl);
  // A "cold shower habit" = cold showers ticked on at least 5 of the last 14 days.
  const coldDays = getLastNDays(today, 14).filter((k) => data.dailyLogs[k]?.dailyChecklist?.coldShower).length;
  const shower = weather.hourly?.length
    ? showerAdvice(weather.hourly, weather.daily || [], liveMin, { workoutDoneToday: metrics.workoutMinutes > 0, coldShowerHabit: coldDays >= 5, nowTempC: weather.tempC ?? undefined })
    : null;

  const calGoal = data.settings.calorieGoal || 2200;
  const protGoal = data.settings.proteinGoalGrams || 140;
  const screenLimit = data.settings.screenTimeLimitHours || 3;
  const quitList = (data.quitHabits || []).map((q) => {
    const days = ((realNowMs() - new Date(q.startedAt).getTime()) / 86400000).toFixed(1);
    const saved = (Number(days) * (q.dailyCost || 0)).toFixed(2);
    return `${q.title}: ${days}d clean, ${q.cravingsDefeated} urges beaten, $${saved} saved`;
  });
  const boosterLogs = data.boosterLogs?.[today] || {};
  const boosterSummary = (data.healthBoosters || []).map((b) => `${b.title} (${boosterLogs[b.id] ? 'done' : 'pending'})`).join(', ');
  const bed = data.bedEscape;
  const bedLine = bed
    ? `Bed-Loop Breaker: ${bed.inBedNow ? 'CURRENTLY IN BED' : 'OUT of bed'} | Escapes today: ${bed.escapesToday?.[today] || 0} | Out-of-bed mins: ${bed.minutesOutToday?.[today] || 0}m | Streak: ${bed.bedEscapeStreak}d`
    : 'Bed-Loop Breaker: not initialized';

  const logs = data.workoutLogs || [];
  const tenDaysAgo = addDays(today, -10);
  const isPush = (id: string, nm: string) => id === 'pushups' || id === 'incline_pushups' || id === 'decline_pushups' || nm.toLowerCase().includes('push');
  const pushToday = logs.filter((w) => w.date === today && isPush(w.exerciseId, w.exerciseName)).reduce((s, w) => s + w.amount, 0);
  const pushYesterday = logs.filter((w) => w.date === yesterday && isPush(w.exerciseId, w.exerciseName)).reduce((s, w) => s + w.amount, 0);
  const push10Ago = logs.filter((w) => w.date === tenDaysAgo && isPush(w.exerciseId, w.exerciseName)).reduce((s, w) => s + w.amount, 0);

  const shampoo = data.shampoo || { washDates: [], targetEveryDays: 3 };
  const lastWash = shampoo.washDates[0] || '';
  const washesLast7d = shampoo.washDates.filter((d) => d >= addDays(today, -6)).length;
  const nextWashDue = lastWash ? addDays(lastWash, shampoo.targetEveryDays) : today;

  const books = data.books || [];
  const activeBook = books.find((b) => !b.completed) || books[0];
  const bookSummary = activeBook ? `${activeBook.title} (${activeBook.currentPage}/${activeBook.totalPages} pages), Today read: ${metrics.pagesRead || 0}p` : `Today read: ${metrics.pagesRead || 0}p`;

  const proofs = data.proofs || [];
  const verifiedProofs = proofs.filter((p) => p.aiVerified).length;

  const musicLine = (data.musicTracks || []).length
    ? `Music library: ${(data.musicTracks || []).map((t) => `"${t.name}" (${t.scope})`).join(', ')} | procedural mixes: epic (workout), calm (meditation), focus, sleep`
    : 'Music library: no uploads yet | procedural mixes available: epic, calm, focus, sleep';
  const scriptLine = (data.scripts || []).length ? `Scripts saved: ${(data.scripts || []).map((x) => `"${x.title}"`).join(', ')}` : 'Scripts saved: none yet (use save_script to write one)';

  // ---- v8: the routine clock, the smart schedule, skincare, battery, counters ----
  const now = wall();
  const nowMin = nowMinutes(now);
  const weekday = now.getDay();
  const routineLines = data.routines
    .filter((r) => r.timed !== false && r.steps.length && routineDueOn(r, weekday))
    .map((r) => {
      const times = stepTimes(r, data.settings);
      const marked = times.map((t) => `${t.step.title} ${formatRange(t.start, t.end)}${stepStatus(t, nowMin, t.step.done) === 'done' ? ' ✓' : stepStatus(t, nowMin, t.step.done) === 'now' ? ' ← NOW' : stepStatus(t, nowMin, t.step.done) === 'overdue' ? ' ← OVERDUE' : ''}`);
      return `${r.title} (${r.period}): ${marked.join('; ')}`;
    });
  const active = activeRoutineStep(data, now);
  const upcoming = nextRoutineStep(data, now);
  const dayItems = buildDayTimeline(data, today, now);
  const dayEvents = eventsForDay(data.schedule, today, weekday);
  const nn = nowOrNext(dayItems, nowMin);
  const gaps = freeSlots(dayItems, Math.max(nowMin, parseHHMMToMinutes(data.settings.wakeTime, 360)), parseHHMMToMinutes(data.settings.bedTime, 1350), 30);
  const clash = findConflicts(dayItems);
  const batteryLine = battery && battery.level !== null ? `Phone battery: ${battery.level}%${battery.charging ? ', CHARGING' : battery.level <= 20 ? ', LOW — suggest plugging in' : ''}` : '';
  const counterText = (data.counters || []).slice(0, 6).map((c) => counterLine(c, today)).join(' | ');

  const timeContext = buildTimeContext({ wallMinutes: wallMinutes(now), bedTime: data.settings.bedTime, wakeTime: data.settings.wakeTime, todayKey: today, weekday: englishWeekday(today) });
  const timeline = buildReminderTimeline(data, today, wallMinutes(now), data.settings.missedGraceMinutes ?? 15);
  return [
    `Time now: ${formatTime12h(now)} | Date: ${today} | User: ${data.settings.name}${data.settings.placeMode ? ` | Place: ${data.settings.placeMode}` : ''}`,
    ...timeContext.lines,
    ...(data.settings.trainingSchedule || []).filter((s) => s.enabled && s.time).length
      ? [`Training slots today: ${(data.settings.trainingSchedule || []).filter((s) => s.enabled && s.time).map((s) => `${formatHHMM12h(s.time)} ${s.label} (${s.discipline})`).join(' | ')}`]
      : [],
    ...timeline.lines,
    `Live weather: ${weatherLine}`,
    `Hydration pattern: ${hydrationLine}`,
    ...(shower ? [`Shower advice (use it when the user asks about showering or when the daily checklist bath is still open): ${shower.line}`] : []),
    `Alarms: Primary ${data.settings.alarmEnabled ? `ON at ${formatHHMM12h(data.settings.wakeTime)}` : 'OFF'} | Extra alarms: ${(data.customAlarms || []).filter((a) => a.enabled).length} active | Bedtime: ${formatHHMM12h(data.settings.bedTime)}`,
    `Today habits: ${doneHabits}/${data.habits.length} [${habitTitles.join(', ')}]`,
    `Today body: Water ${Math.min(6000, metrics.waterMl)}/${Math.min(6000, data.settings.waterGoalMl)}ml (HARD 6.0L SAFETY CAP), Sleep ${metrics.sleepHours}h, Mood ${metrics.mood}/5, Energy ${metrics.energy}/5, Workout ${metrics.workoutMinutes}m`,
    `10-Day Push-Ups & Workout Archive: Push-Ups today=${pushToday}, yesterday=${pushYesterday}, 10 days ago=${push10Ago} (delta ${pushToday - push10Ago >= 0 ? '+' : ''}${pushToday - push10Ago}) | Total saved sets: ${logs.length}`,
    `Nutrition today: ${todayCalories}/${calGoal} kcal, Protein ${todayProtein}g/${protGoal}g | Meals: [${todayMeals.length > 0 ? todayMeals.join('; ') : 'none logged yet'}]`,
    `Screen time today: ${metrics.screenTimeHours || 0}h logged vs ${screenLimit}h limit (${metrics.screenTimeHours >= screenLimit ? 'OVER LIMIT' : 'within target'})`,
    `Room & Hygiene today: MakeBed=${careMark(care.makeBed, 'Make Bed')}, OpenWindows=${care.openWindows ? 'done' : 'pending'}, CleanRoom=${careMark(care.cleanRoom, 'Clean Room')}, Shower=${care.bath ? 'done' : 'pending'} | Brush Teeth AM=${careMark(care.brushAm, 'Brush Teeth')}, Eve=${care.brushEve ? 'done' : 'pending'}, Night=${care.brushNight ? 'done' : 'pending'} | Face Wash AM=${careMark(care.faceWashAm, 'Face Wash')}, Eve=${care.faceWashEve ? 'done' : 'pending'}, Night=${care.faceWashNight ? 'done' : 'pending'}`,
    missingPhoto.length ? `PHOTO PROOFS MISSING today for: ${missingPhoto.join(', ')} — the user logged these without a photo. Ask them to take one now with open_capture (category = the item name) before they forget.` : `Photo proofs today: ${proofCatsToday.size ? [...proofCatsToday].join(', ') : 'none yet'} (open_capture takes one)`,
    `Weekly Shampoo: ${washesLast7d} washes in 7 days (every ${shampoo.targetEveryDays}d) | Last wash: ${lastWash || 'none'} | Next due: ${nextWashDue <= today ? 'TODAY' : nextWashDue}`,
    `Book & Reading: ${bookSummary}`,
    `100-Day Photo Proof Vault: ${proofs.length} stored (${verifiedProofs} AI-verified)`,
    `Quit Addictions: [${quitList.length > 0 ? quitList.join(' | ') : 'none yet'}]`,
    `Natural Boosters today: [${boosterSummary || 'none yet'}]`,
    bedLine,
    `Yesterday (${yesterday}) missed habits: [${missedYesterday.length > 0 ? missedYesterday.join(', ') : 'none!'}] | Yesterday water: ${yMetrics.waterMl}ml | Yesterday missed tasks: [${yMissedTasks.join(', ') || 'none'}]`,
    `7-day habit average: ${avg7Pct}% | 30-day average water: ${avg30Water}ml`,
    `Open tasks: [${openTasks.join('; ')}]`,
    ...(routineLines.length ? [`ROUTINE CLOCK (real clock times — anchored to the wake-up / bedtime): ${routineLines.join(' || ')}`] : []),
    active ? `ROUTINE STEP DUE NOW: ${active.step.title} (${formatRange(active.time.start, active.time.end)}${active.minutesLate > 1 ? `, ${active.minutesLate} min late` : ''}) — tell the user to do it now, nothing else.` : upcoming ? `NEXT ROUTINE STEP: ${upcoming.step.title} at ${formatRange(upcoming.time.start, upcoming.time.end)} (in ${upcoming.inMinutes} min)` : '',
    dayEvents.length ? `TODAY SCHEDULE EVENTS: ${dayEvents.map((e) => `${e.start}${e.end ? `–${e.end}` : ''} ${e.title} [${e.category}, ${e.place || 'anywhere'}${e.flexible === false ? ', fixed' : ''}${e.doneDates?.[today] ? ', done' : ''}]`).join('; ')}` : 'TODAY SCHEDULE EVENTS: none yet — use add_schedule_event when the user mentions anything with a time',
    `NOW / NEXT: ${nn.current ? `now: ${nn.current.title} (until ${formatRange(nn.current.start, nn.current.end)})` : 'now: free'}${nn.next ? ` | next: ${nn.next.title} at ${formatRange(nn.next.start, nn.next.end)}` : ' | nothing else today'}`,
    `FREE GAPS today (30+ min): ${gaps.length ? gaps.slice(0, 6).map((g) => `${formatRange(g.start, g.end)}`).join(', ') : 'none'}`,
    clash.length ? `SCHEDULE OVERLAPS: ${clash.slice(0, 4).map((c) => `${c.a.title} / ${c.b.title}`).join('; ')}` : '',
    ...(batteryLine ? [batteryLine] : []),
    data.skincare ? `${skincareTimelineLine(data.skincare, today)} (tools: log_skincare / list_skincare)` : '',
    counterText ? `Counters: ${counterText}` : '',
    medicinesToText(data.medicines || [], data.medicationLogs, now, today),
    activityToText(data.activitySamples, today),
    musicLine,
    scriptLine,
    ...v3ContextLines(data),
  ].join('\n');
}
