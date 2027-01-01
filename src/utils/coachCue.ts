/**
 * v5.6 — short spoken coach lines at the moments that matter (a challenge day held, the evening
 * review, a streak milestone, a comeback). Components ask for a cue; App decides whether to
 * speak it (auto-voice setting, and never on top of a reply that is still playing).
 */
export type CoachCueListener = (line: string) => void;

const listeners = new Set<CoachCueListener>();

/** Ask the coach to say a line. Empty lines are ignored; no listener — nothing happens. */
export function requestCoachCue(line: string | null | undefined): void {
  const text = (line || '').trim();
  if (!text) return;
  for (const listener of [...listeners]) {
    try {
      listener(text);
    } catch {
      // a listener must never break the caller's flow
    }
  }
}

export function onCoachCue(listener: CoachCueListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Streak lengths that earn a spoken line (66 days = the measured median for a habit to become automatic). */
export const STREAK_MILESTONES = [3, 7, 14, 21, 30, 50, 66, 100, 365];

/** The line for a kept habit today: a streak milestone, or the comeback after a missed day. */
export function habitCueLine(opts: { title: string; streak: number; yesterdayMissed: boolean; total?: number }): string | null {
  const { title, streak, yesterdayMissed } = opts;
  if (STREAK_MILESTONES.includes(streak)) {
    return `${streak} days of ${title.toLowerCase()} in a row. That is ${streak >= 66 ? 'a habit now — it runs itself' : 'who you are becoming'}.`;
  }
  if (yesterdayMissed && streak === 1) {
    return `Yesterday slipped on ${title.toLowerCase()}. Today you came back — that is the whole game. Never miss twice.`;
  }
  if (opts.total && opts.total % 25 === 0) return `${opts.total} votes for the person who keeps ${title.toLowerCase()}. Keep casting them.`;
  return null;
}
