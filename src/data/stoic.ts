export interface StoicQuote {
  text: string;
  author: string;
  theme: 'Discipline' | 'Focus' | 'Calm' | 'Strength' | 'Time' | 'Sleep';
}

export const STOIC_QUOTES: StoicQuote[] = [
  {
    text: 'Waste no more time arguing what a good man should be. Be one.',
    author: 'Marcus Aurelius',
    theme: 'Discipline',
  },
  {
    text: 'We suffer more often in imagination than in reality.',
    author: 'Seneca',
    theme: 'Calm',
  },
  {
    text: 'First say to yourself what you would be; and then do what you have to do.',
    author: 'Epictetus',
    theme: 'Discipline',
  },
  {
    text: 'You have power over your mind — not outside events. Realize this, and you will find strength.',
    author: 'Marcus Aurelius',
    theme: 'Strength',
  },
  {
    text: 'How long are you going to wait before you demand the best for yourself?',
    author: 'Epictetus',
    theme: 'Time',
  },
  {
    text: 'Begin at once to live, and count each separate day as a separate life.',
    author: 'Seneca',
    theme: 'Time',
  },
  {
    text: 'At dawn, when you have trouble getting out of bed, tell yourself: I have to go to work as a human being.',
    author: 'Marcus Aurelius',
    theme: 'Discipline',
  },
  {
    text: 'No man is free who is not master of himself.',
    author: 'Epictetus',
    theme: 'Discipline',
  },
  {
    text: 'Concentrate every minute like a Roman on doing what is in front of you with precise seriousness.',
    author: 'Marcus Aurelius',
    theme: 'Focus',
  },
  {
    text: 'It is not that we have a short time to live, but that we waste a lot of it.',
    author: 'Seneca',
    theme: 'Time',
  },
  {
    text: 'Difficulties strengthen the mind, as labor does the body.',
    author: 'Seneca',
    theme: 'Strength',
  },
  {
    text: 'If you accomplish something good with hard work, the labor passes quickly, but the good endures.',
    author: 'Musonius Rufus',
    theme: 'Strength',
  },
  {
    text: 'Quiet the mind before sleep. Review what you did well, where you slipped, and rest with a clear conscience.',
    author: 'Seneca',
    theme: 'Sleep',
  },
  {
    text: 'Well-being is realized by small steps, but is truly no small thing.',
    author: 'Zeno of Citium',
    theme: 'Discipline',
  },
  {
    text: 'The obstacle is the way. What stands in the path becomes the path.',
    author: 'Marcus Aurelius',
    theme: 'Strength',
  },
  {
    text: 'Make the best use of what is in your power, and take the rest as it happens.',
    author: 'Epictetus',
    theme: 'Calm',
  },
  {
    text: 'Protect your attention as carefully as you protect your time.',
    author: 'Seneca',
    theme: 'Focus',
  },
  {
    text: 'Self-control is the chief element in self-respect, and self-respect is the chief element in courage.',
    author: 'Thucydides',
    theme: 'Discipline',
  },
];

export function getDailyStoicQuote(date = new Date()): StoicQuote {
  const dayOfYear = Math.floor(
    (date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / 86400000
  );
  return STOIC_QUOTES[dayOfYear % STOIC_QUOTES.length];
}

export function getRandomStoicQuote(excludeText?: string): StoicQuote {
  const pool = excludeText ? STOIC_QUOTES.filter((q) => q.text !== excludeText) : STOIC_QUOTES;
  return pool[Math.floor(Math.random() * pool.length)] || STOIC_QUOTES[0];
}
