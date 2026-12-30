import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Droplets,
  Flame,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  Utensils,
  Moon,
} from 'lucide-react';
import { DailyChecklist, MealEntry, MealType } from '../types/core';
import { formatHHMM12h, toDateKey } from '../utils/date';

interface MealsPageProps {
  meals: MealEntry[];
  checklist: DailyChecklist;
  onAddMeal: (meal: Omit<MealEntry, 'id'>) => void;
  onDeleteMeal: (id: string) => void;
  onToggleCare: (field: 'bath' | 'skincareAm' | 'skincarePm') => void;
}

const MEAL_TYPES: MealType[] = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];

export const MealsPage: React.FC<MealsPageProps> = ({
  meals,
  checklist,
  onAddMeal,
  onDeleteMeal,
  onToggleCare,
}) => {
  const today = toDateKey();
  const [type, setType] = useState<MealType>(() => {
    const h = new Date().getHours();
    if (h < 11) return 'Breakfast';
    if (h < 16) return 'Lunch';
    if (h < 22) return 'Dinner';
    return 'Snack';
  });
  const [description, setDescription] = useState('');
  const [calories, setCalories] = useState('');

  const todayMeals = useMemo(
    () => meals.filter((m) => m.date === today),
    [meals, today]
  );

  const totalCalories = todayMeals.reduce((acc, m) => acc + (m.calories || 0), 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = description.trim();
    if (!clean) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const calNum = Number(calories);
    onAddMeal({
      date: today,
      type,
      description: clean,
      calories: !Number.isNaN(calNum) && calNum > 0 ? Math.round(calNum) : undefined,
      time: `${hh}:${mm}`,
    });
    setDescription('');
    setCalories('');
  };

  const careItems: Array<{
    key: 'bath' | 'skincareAm' | 'skincarePm';
    title: string;
    subtitle: string;
    timeHint: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'bath',
      title: 'Shower / Bath',
      subtitle: 'Fresh cold or clean morning shower to wake the body',
      timeHint: '6:30 AM',
      icon: <Droplets className="w-4 h-4 text-sky-500" />,
    },
    {
      key: 'skincareAm',
      title: 'Morning Skincare',
      subtitle: 'Cleanser, moisturizer & sunscreen before leaving',
      timeHint: '6:45 AM',
      icon: <Sun className="w-4 h-4 text-amber-500" />,
    },
    {
      key: 'skincarePm',
      title: 'Night Skincare',
      subtitle: 'Cleanse off sweat/dirt & hydrate before bed',
      timeHint: '10:00 PM',
      icon: <Moon className="w-4 h-4 text-indigo-400" />,
    },
  ];

  const eatenSet = new Set(todayMeals.map((m) => m.type));

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-teal-600 dark:text-teal-400">
            Nutrition & Care
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-1">
            Meals & Daily Care
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Track breakfast, lunch, dinner, bath & skincare in one focused hub.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 shadow-xs">
          <Flame className="w-4 h-4 text-amber-500" />
          <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
            {totalCalories} kcal
          </span>
          <span className="text-xs text-slate-400">logged today</span>
        </div>
      </div>

      {/* Meal Slot Overview */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {MEAL_TYPES.map((slot) => {
          const done = eatenSet.has(slot);
          return (
            <button
              key={slot}
              type="button"
              onClick={() => setType(slot)}
              className={`p-4 rounded-2xl border text-left transition-all ${
                type === slot
                  ? 'border-teal-500 bg-teal-50/70 dark:bg-teal-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121820] hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">{slot}</span>
                {done ? (
                  <CheckCircle2 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600" />
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {done ? 'Logged today' : 'Tap to log'}
              </p>
            </button>
          );
        })}
      </div>

      {/* Daily Hygiene & Skincare */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Shower & Skincare Routine
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {[checklist.bath, checklist.skincareAm, checklist.skincarePm].filter(Boolean).length}/3 done
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {careItems.map((item) => {
            const checked = Boolean(checklist[item.key]);
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onToggleCare(item.key)}
                className={`p-4 rounded-2xl border text-left transition-all flex items-start gap-3 ${
                  checked
                    ? 'border-teal-500/50 bg-teal-50/70 dark:bg-teal-950/25'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 hover:border-teal-400/50'
                }`}
              >
                <div className="mt-0.5 shrink-0">
                  {checked ? (
                    <CheckCircle2 className="w-5 h-5 text-teal-600 dark:text-teal-400" />
                  ) : (
                    <Circle className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {item.icon}
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.subtitle}</p>
                  <p className="text-[11px] font-mono text-teal-700 dark:text-teal-400 mt-1.5">
                    Target · {item.timeHint}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Log a Meal Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div className="flex items-center gap-2">
          <Utensils className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Log {type}
          </h2>
        </div>

        <div className="flex flex-wrap gap-2">
          {MEAL_TYPES.map((mt) => (
            <button
              key={mt}
              type="button"
              onClick={() => setType(mt)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                type === mt
                  ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {mt}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px_auto] gap-3">
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Grilled chicken, rice & veggies"
            className="px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <input
            type="number"
            min={0}
            value={calories}
            onChange={(e) => setCalories(e.target.value)}
            placeholder="kcal (opt)"
            className="px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500 tabular-nums"
          />
          <button
            type="submit"
            className="px-5 py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Save
          </button>
        </div>
      </form>

      {/* Today's Meals List */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Today’s Meals ({todayMeals.length})
        </h2>
        {todayMeals.length === 0 ? (
          <div className="p-8 text-center rounded-3xl bg-white dark:bg-[#121820] border border-dashed border-slate-200 dark:border-slate-800 text-sm text-slate-400">
            No meals logged yet today. Add your breakfast, lunch, or dinner above.
          </div>
        ) : (
          <div className="space-y-2.5">
            {todayMeals.map((meal) => (
              <div
                key={meal.id}
                className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400">
                      {meal.type}
                    </span>
                    <span className="text-xs font-mono text-slate-400">
                      {formatHHMM12h(meal.time)}
                    </span>
                    {meal.calories ? (
                      <span className="text-xs font-mono text-amber-600 dark:text-amber-400">
                        · {meal.calories} kcal
                      </span>
                    ) : null}
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white mt-0.5 truncate">
                    {meal.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteMeal(meal.id)}
                  className="p-2 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors shrink-0"
                  aria-label="Delete meal"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
