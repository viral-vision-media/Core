/**
 * v4 journal prompt suggestions — zero-token: a fixed pool, rotated by the day of the year
 * so the same question never repeats all week. Tone: grounded, male-coach voice.
 */
import { wall } from './clock';

export type JournalField = 'win' | 'lesson' | 'gratitude' | 'note';

const POOL: Record<JournalField, string[]> = {
  win: [
    'The hardest thing I did today was…',
    'One promise I kept to myself today…',
    'Where I said no when it counted…',
    'The moment I almost quit and pushed anyway…',
    'A small win that most people would overlook…',
    'Something I finished that I had been avoiding…',
    'The habit that held even on a rough day…',
    'What would make tomorrow a 9/10 day?',
  ],
  lesson: [
    'The mistake I will not repeat tomorrow…',
    'What drained my discipline the most today…',
    'The trigger that nearly derailed me was…',
    'What I learned about my excuses today…',
    'One thing I did that my future self would object to…',
    'The hour I wasted and what it cost me…',
    'What I avoided thinking about today…',
    'A belief that got weaker today…',
  ],
  gratitude: [
    'One thing my body did for me today…',
    'A person who made today easier…',
    'Something ordinary I would miss if it were gone…',
    'A comfort I take for granted…',
    'Something difficult I am secretly grateful for…',
    'A tool, place or habit that carries me…',
    'One thing I have now that past me worked for…',
    'The quietest good moment of the day…',
  ],
  note: [
    'If today had a headline, it would be…',
    'The one sentence my coach would write about today…',
    'My energy went…',
    'Something I noticed about my habits today…',
    'What I want to remember about this day in a year…',
    'The story I am telling myself about today is…',
    'A decision I am circling…',
    'Advice I would give someone stuck where I am…',
  ],
};

/** Day of the year (1 = 1 January) of a wall-clock Date (see `wall()`), from its calendar fields only. */
function dayOfYear(now: Date = wall()): number {
  const startOfYear = Date.UTC(now.getFullYear() - 1, 11, 31);
  return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - startOfYear) / 86_400_000);
}

/** One prompt per journal field for today. */
export function promptsFor(now: Date = wall()): Record<JournalField, string> {
  const n = dayOfYear(now);
  const pick = (field: JournalField, offset: number) => POOL[field][(n + offset) % POOL[field].length];
  return { win: pick('win', 0), lesson: pick('lesson', 3), gratitude: pick('gratitude', 5), note: pick('note', 7) };
}

export function promptPoolSize(field: JournalField): number {
  return POOL[field].length;
}
