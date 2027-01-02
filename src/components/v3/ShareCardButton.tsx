/**
 * v3 share progress card — today's score as a 1080×1350 PNG.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import type { CoreData } from '../../types/core';
import { getHabitStreak, formatWeekdayBangla, formatFullDate, toDateKey } from '../../utils/date';
import { wall } from '../../utils/clock';
import { calculateDisciplineScore } from '../../utils/discipline';
import { cleanDays } from '../../utils/quitEngine';
import { renderShareCard, shareOrSaveCard } from '../../utils/shareCard';
import { on as busOn, takePending } from '../../utils/appBus';
import { Btn } from './v3ui';

export interface ShareCardButtonProps {
  data: CoreData;
  onToast: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

export const ShareCardButton: React.FC<ShareCardButtonProps> = ({ data, onToast }) => {
  const [busy, setBusy] = useState(false);
  const shareRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    shareRef.current = share;
  });
  useEffect(() => {
    const pending = takePending('shareCard');
    if (pending) window.setTimeout(() => void shareRef.current(), 400);
    return busOn('shareCard', () => void shareRef.current());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const share = async () => {
    setBusy(true);
    try {
      const today = toDateKey();
      const score = calculateDisciplineScore(data, today);
      const metrics = data.dailyLogs[today];
      const streak = data.habits.reduce((max, h) => Math.max(max, getHabitStreak(h, data.habitLogs, today).current), 0);
      const clean = (data.quitHabits || []).reduce((max, q) => Math.max(max, cleanDays(q.startedAt)), 0);
      const blob = await renderShareCard({
        name: data.settings.name,
        dateLabel: formatFullDate(today),
        weekdayBangla: formatWeekdayBangla(wall()),
        score: score.score,
        rank: score.label,
        habitStreak: streak,
        waterMl: metrics?.waterMl || 0,
        waterGoalMl: data.settings.waterGoalMl,
        workoutMinutes: metrics?.workoutMinutes || 0,
        focusMinutes: metrics?.focusMinutes || 0,
        habitsDone: data.habits.filter((h) => (data.habitLogs[today]?.[h.id] || 0) >= (h.type === 'boolean' ? 1 : h.target)).length,
        habitsTotal: data.habits.length,
        cleanDays: clean,
      });
      if (!blob) throw new Error('Could not draw the card.');
      const result = await shareOrSaveCard(blob);
      onToast(result === 'shared' ? 'Progress card shared' : result === 'downloaded' ? 'Progress card saved as PNG' : 'Sharing is not available here', result === 'failed' ? 'warn' : 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not make the card.', 'warn');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Btn tone="ghost" onClick={() => void share()} disabled={busy} title="Share today's score as an image">
      <Share2 className="w-3.5 h-3.5" /> {busy ? 'Drawing…' : 'Share progress'}
    </Btn>
  );
};
