import React from 'react';
import {
  Activity, Bed, BookOpen, Brain, Briefcase, Brush, Droplets, Dumbbell, Flower2, Footprints, GraduationCap, Music, NotebookPen, Pill, ShowerHead, Smile, Smartphone, Sparkles, Sun, Utensils, Moon, Wind, Check,
} from 'lucide-react';
import type { StepIcon } from '../../types/core';
import { STEP_ICON_TONES, type VisualTone } from '../../utils/routineIcons';

const ICONS: Record<StepIcon, React.FC<{ className?: string }>> = {
  bed: Bed, brush: Brush, water: Droplets, shower: ShowerHead, skincare: Sparkles, sunlight: Sun, walk: Footprints, run: Activity,
  gym: Dumbbell, yoga: Flower2, meditate: Brain, read: BookOpen, journal: NotebookPen, clean: Brush, food: Utensils, sleep: Moon,
  study: GraduationCap, work: Briefcase, music: Music, phone: Smartphone, vitamins: Pill, stretch: Activity, breathe: Wind, generic: Check,
};

/** Tailwind classes per tone: the tile background, the icon colour and the glow when the step is live. */
export const TONE_CLASSES: Record<VisualTone, { tile: string; icon: string; ring: string; bar: string; soft: string }> = {
  teal: { tile: 'bg-teal-500/15 dark:bg-teal-500/20', icon: 'text-teal-600 dark:text-teal-300', ring: 'ring-teal-400/60', bar: 'from-teal-500 to-emerald-400', soft: 'bg-teal-50 dark:bg-teal-500/10' },
  sky: { tile: 'bg-sky-500/15 dark:bg-sky-500/20', icon: 'text-sky-600 dark:text-sky-300', ring: 'ring-sky-400/60', bar: 'from-sky-500 to-cyan-400', soft: 'bg-sky-50 dark:bg-sky-500/10' },
  amber: { tile: 'bg-amber-500/15 dark:bg-amber-500/20', icon: 'text-amber-600 dark:text-amber-300', ring: 'ring-amber-400/60', bar: 'from-amber-500 to-orange-400', soft: 'bg-amber-50 dark:bg-amber-500/10' },
  violet: { tile: 'bg-violet-500/15 dark:bg-violet-500/20', icon: 'text-violet-600 dark:text-violet-300', ring: 'ring-violet-400/60', bar: 'from-violet-500 to-purple-400', soft: 'bg-violet-50 dark:bg-violet-500/10' },
  rose: { tile: 'bg-rose-500/15 dark:bg-rose-500/20', icon: 'text-rose-600 dark:text-rose-300', ring: 'ring-rose-400/60', bar: 'from-rose-500 to-pink-400', soft: 'bg-rose-50 dark:bg-rose-500/10' },
  emerald: { tile: 'bg-emerald-500/15 dark:bg-emerald-500/20', icon: 'text-emerald-600 dark:text-emerald-300', ring: 'ring-emerald-400/60', bar: 'from-emerald-500 to-lime-400', soft: 'bg-emerald-50 dark:bg-emerald-500/10' },
  indigo: { tile: 'bg-indigo-500/15 dark:bg-indigo-500/20', icon: 'text-indigo-600 dark:text-indigo-300', ring: 'ring-indigo-400/60', bar: 'from-indigo-500 to-blue-400', soft: 'bg-indigo-50 dark:bg-indigo-500/10' },
  fuchsia: { tile: 'bg-fuchsia-500/15 dark:bg-fuchsia-500/20', icon: 'text-fuchsia-600 dark:text-fuchsia-300', ring: 'ring-fuchsia-400/60', bar: 'from-fuchsia-500 to-pink-400', soft: 'bg-fuchsia-50 dark:bg-fuchsia-500/10' },
  slate: { tile: 'bg-slate-500/15 dark:bg-slate-500/20', icon: 'text-slate-600 dark:text-slate-300', ring: 'ring-slate-400/60', bar: 'from-slate-500 to-slate-400', soft: 'bg-slate-100 dark:bg-slate-500/10' },
};

export const StepGlyph: React.FC<{ icon?: StepIcon; title?: string; className?: string }> = ({ icon, title, className }) => {
  const key = icon || 'generic';
  const Glyph = ICONS[key] || Smile;
  return <Glyph className={className} />;
};

/** The rounded picture tile used on timeline cards, schedule blocks and skincare steps. */
export const StepTile: React.FC<{ icon?: StepIcon; size?: 'sm' | 'md' | 'lg'; live?: boolean; className?: string }> = ({ icon, size = 'md', live, className }) => {
  const tone = TONE_CLASSES[STEP_ICON_TONES[icon || 'generic']];
  const pad = size === 'sm' ? 'h-8 w-8 rounded-lg' : size === 'lg' ? 'h-14 w-14 rounded-2xl' : 'h-10 w-10 rounded-xl';
  const glyph = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-7 w-7' : 'h-5 w-5';
  return (
    <span className={`${pad} ${tone.tile} ${tone.icon} shrink-0 inline-flex items-center justify-center ${live ? `ring-2 ${tone.ring} animate-ripple` : ''} ${className || ''}`} aria-hidden="true">
      <StepGlyph icon={icon} className={glyph} />
    </span>
  );
};
