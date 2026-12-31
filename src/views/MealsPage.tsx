import React, { useMemo, useRef, useState } from 'react';
import {
  BedDouble,
  Camera,
  CheckCircle2,
  Circle,
  Droplets,
  Flame,
  ImagePlus,
  Loader2,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  Utensils,
  Wind,
  Zap,
} from 'lucide-react';
import { DailyChecklist, FastLogs, FastingState, MealEntry, MealType, ShampooTracker } from '../types/core';
const FastingCard = React.lazy(() => import('../components/v3/FastingCard').then((m) => ({ default: m.FastingCard })));
import { addDays, formatHHMM12h, toDateKey } from '../utils/date';
import { aiRequest } from '../services/ai';
import { wall } from '../utils/clock';

export type CareField =
  | 'bath'
  | 'skincareAm'
  | 'skincarePm'
  | 'makeBed'
  | 'openWindows'
  | 'cleanRoom'
  | 'brushAm'
  | 'brushEve'
  | 'brushNight'
  | 'faceWashAm'
  | 'faceWashEve'
  | 'faceWashNight';

interface MealsPageProps {
  meals: MealEntry[];
  checklist: DailyChecklist;
  calorieGoal?: number;
  proteinGoalGrams?: number;
  shampoo?: ShampooTracker;
  /** v3 */
  fasting?: FastingState;
  fastLogs?: FastLogs;
  onAddMeal: (meal: Omit<MealEntry, 'id'>) => void;
  onDeleteMeal: (id: string) => void;
  onToggleCare: (field: CareField) => void;
  onLogShampoo?: (dateKey?: string) => void;
  onRemoveShampoo?: (dateKey: string) => void;
  onSetShampooCadence?: (days: number) => void;
  onOpenProof?: () => void;
  /** v3: fasting window tracker */
  onFasting?: (patch: Partial<FastingState>) => void;
  onLogFast?: (hours: number) => void;
  onClearFast?: (dateKey: string) => void;
}

interface NutritionScanResult {
  dishName: string;
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  summary: string;
  coachTip: string;
}

const MEAL_TYPES: MealType[] = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];

const MEAL_PRESETS: Array<{
  label: string;
  type: MealType;
  description: string;
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
}> = [
  {
    label: 'Oats & Whey (34g P)',
    type: 'Breakfast',
    description: 'Rolled oats, banana & 1 scoop whey shake',
    calories: 460,
    proteinGrams: 34,
    carbsGrams: 58,
    fatGrams: 9,
  },
  {
    label: '4 Eggs & Toast (28g P)',
    type: 'Breakfast',
    description: '4 boiled eggs & wholegrain toast',
    calories: 420,
    proteinGrams: 28,
    carbsGrams: 28,
    fatGrams: 21,
  },
  {
    label: 'Chicken & Rice (46g P)',
    type: 'Lunch',
    description: 'Grilled chicken breast, rice & greens',
    calories: 620,
    proteinGrams: 46,
    carbsGrams: 66,
    fatGrams: 14,
  },
  {
    label: 'Greek Yogurt Bowl (24g P)',
    type: 'Snack',
    description: 'Greek yogurt with almonds & honey',
    calories: 290,
    proteinGrams: 24,
    carbsGrams: 22,
    fatGrams: 11,
  },
  {
    label: 'Beef & Rice Bowl (42g P)',
    type: 'Lunch',
    description: 'Lean beef strips, rice & mixed vegetables',
    calories: 640,
    proteinGrams: 42,
    carbsGrams: 62,
    fatGrams: 22,
  },
  {
    label: 'Tuna Wrap (35g P)',
    type: 'Lunch',
    description: 'Tuna, wholegrain wrap, salad & yogurt sauce',
    calories: 480,
    proteinGrams: 35,
    carbsGrams: 48,
    fatGrams: 14,
  },
  {
    label: 'Salmon & Potatoes (40g P)',
    type: 'Dinner',
    description: 'Baked salmon, potatoes & broccoli',
    calories: 580,
    proteinGrams: 40,
    carbsGrams: 46,
    fatGrams: 24,
  },
  {
    label: 'Chicken Curry & Rice (45g P)',
    type: 'Dinner',
    description: 'Chicken curry with rice',
    calories: 650,
    proteinGrams: 45,
    carbsGrams: 70,
    fatGrams: 18,
  },
  {
    label: 'Egg & Veggie Omelette (22g P)',
    type: 'Dinner',
    description: '3-egg omelette with vegetables & cheese',
    calories: 380,
    proteinGrams: 22,
    carbsGrams: 8,
    fatGrams: 28,
  },
  {
    label: 'Whey Shake (24g P)',
    type: 'Snack',
    description: '1 scoop whey protein in water',
    calories: 120,
    proteinGrams: 24,
    carbsGrams: 3,
    fatGrams: 1,
  },
  {
    label: 'Nuts & Fruit (8g P)',
    type: 'Snack',
    description: 'A handful of almonds and a banana',
    calories: 260,
    proteinGrams: 8,
    carbsGrams: 26,
    fatGrams: 15,
  },
  {
    label: 'Protein Pancakes (32g P)',
    type: 'Breakfast',
    description: 'Oat & egg protein pancakes with berries',
    calories: 430,
    proteinGrams: 32,
    carbsGrams: 50,
    fatGrams: 10,
  },
];

async function resizeImageToJpegBase64(
  file: File,
  maxDim = 1024
): Promise<{ base64: string; previewUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected image.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted food image.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const base64 = dataUrl.split(',')[1] || '';
          resolve({ base64, previewUrl: dataUrl, mimeType: file.type || 'image/jpeg' });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressedUrl = canvas.toDataURL('image/jpeg', 0.84);
        const base64 = compressedUrl.split(',')[1] || '';
        resolve({ base64, previewUrl: compressedUrl, mimeType: 'image/jpeg' });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export const MealsPage: React.FC<MealsPageProps> = ({
  meals,
  checklist,
  calorieGoal = 2200,
  proteinGoalGrams = 140,
  shampoo,
  onAddMeal,
  onDeleteMeal,
  onToggleCare,
  onLogShampoo,
  onRemoveShampoo,
  onSetShampooCadence,
  onOpenProof,
  fasting,
  fastLogs,
  onFasting,
  onLogFast,
  onClearFast,
}) => {
  const today = toDateKey();
  const [type, setType] = useState<MealType>(() => {
    const h = wall().getHours();
    if (h < 11) return 'Breakfast';
    if (h < 16) return 'Lunch';
    if (h < 22) return 'Dinner';
    return 'Snack';
  });
  const [description, setDescription] = useState('');
  const [calories, setCalories] = useState('');
  const [proteinGrams, setProteinGrams] = useState('');
  const [carbsGrams, setCarbsGrams] = useState('');
  const [fatGrams, setFatGrams] = useState('');

  // AI Photo Calorie & Protein Scanner state
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [scanPreview, setScanPreview] = useState('');
  const [scanNote, setScanNote] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanResult, setScanResult] = useState<NutritionScanResult | null>(null);
  const [lastImagePayload, setLastImagePayload] = useState<{
    base64: string;
    mimeType: string;
  } | null>(null);

  const todayMeals = useMemo(
    () => meals.filter((m) => m.date === today),
    [meals, today]
  );

  const totals = useMemo(() => {
    return todayMeals.reduce(
      (acc, m) => ({
        calories: acc.calories + (m.calories || 0),
        protein: acc.protein + (m.proteinGrams || 0),
        carbs: acc.carbs + (m.carbsGrams || 0),
        fat: acc.fat + (m.fatGrams || 0),
      }),
      { calories: 0, protein: 0, carbs: 0, fat: 0 }
    );
  }, [todayMeals]);

  // v5.3: today's counts + the meal streak for the push cards
  const mealsToday = todayMeals.length;
  const mealStreak = (() => {
    const days = new Set(meals.map((m2) => m2.date));
    let streak = 0;
    let cursor = toDateKey();
    if (!days.has(cursor)) cursor = new Date(new Date(cursor).getTime() - 86400000).toISOString().slice(0, 10);
    while (days.has(cursor)) {
      streak++;
      cursor = new Date(new Date(cursor).getTime() - 86400000).toISOString().slice(0, 10);
    }
    return streak;
  })();
  const calPct = Math.min(100, Math.round((totals.calories / Math.max(1, calorieGoal)) * 100));
  const proteinPct = Math.min(
    100,
    Math.round((totals.protein / Math.max(1, proteinGoalGrams)) * 100)
  );

  const runPhotoAnalysis = async (base64: string, mimeType: string) => {
    setScanning(true);
    setScanError('');
    try {
      const json = await aiRequest<NutritionScanResult>('/api/nutrition/analyze', {
        imageBase64: base64,
        mimeType,
        mealType: type,
        note: scanNote.trim(),
      });
      setScanResult({
        dishName: json.dishName || 'Analyzed Meal',
        calories: Number(json.calories) || 0,
        proteinGrams: Number(json.proteinGrams) || 0,
        carbsGrams: Number(json.carbsGrams) || 0,
        fatGrams: Number(json.fatGrams) || 0,
        summary: json.summary || '',
        coachTip: json.coachTip || '',
      });
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Photo scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError('');
    setScanResult(null);
    try {
      const { base64, previewUrl, mimeType } = await resizeImageToJpegBase64(file);
      setScanPreview(previewUrl);
      setLastImagePayload({ base64, mimeType });
      await runPhotoAnalysis(base64, mimeType);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Could not process image.');
    }
  };

  const saveScannedMeal = () => {
    if (!scanResult) return;
    const now = wall();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    onAddMeal({
      date: today,
      type,
      description: scanResult.dishName.trim() || 'Scanned meal',
      calories: Math.max(0, Math.round(scanResult.calories)),
      proteinGrams: Math.max(0, Math.round(scanResult.proteinGrams)),
      carbsGrams: Math.max(0, Math.round(scanResult.carbsGrams)),
      fatGrams: Math.max(0, Math.round(scanResult.fatGrams)),
      aiSummary: scanResult.summary || undefined,
      time: `${hh}:${mm}`,
    });
    setScanPreview('');
    setScanResult(null);
    setLastImagePayload(null);
    setScanNote('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = description.trim();
    if (!clean) return;
    const now = wall();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const parseOpt = (val: string) => {
      const n = Number(val);
      return !Number.isNaN(n) && n > 0 ? Math.round(n) : undefined;
    };
    onAddMeal({
      date: today,
      type,
      description: clean,
      calories: parseOpt(calories),
      proteinGrams: parseOpt(proteinGrams),
      carbsGrams: parseOpt(carbsGrams),
      fatGrams: parseOpt(fatGrams),
      time: `${hh}:${mm}`,
    });
    setDescription('');
    setCalories('');
    setProteinGrams('');
    setCarbsGrams('');
    setFatGrams('');
  };

  const careItems: Array<{
    key: CareField;
    title: string;
    subtitle: string;
    timeHint: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'makeBed',
      title: 'Make Bed Tight',
      subtitle: 'First morning win — tuck sheets & set pillows',
      timeHint: '6:05 AM',
      icon: <BedDouble className="w-4 h-4 text-emerald-500" />,
    },
    {
      key: 'openWindows',
      title: 'Open Windows',
      subtitle: 'Let morning sunlight & fresh air clear the room',
      timeHint: '6:20 AM',
      icon: <Wind className="w-4 h-4 text-cyan-500" />,
    },
    {
      key: 'cleanRoom',
      title: 'Clean Room & Desk',
      subtitle: 'Clear desk clutter, clothes off floor before sleep',
      timeHint: '7:30 PM',
      icon: <Sparkles className="w-4 h-4 text-teal-500" />,
    },
    {
      key: 'bath',
      title: 'Shower / Bath',
      subtitle: 'Fresh cold or clean shower to wake the body',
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
      subtitle: 'Cleanse off sweat & hydrate before bed prep',
      timeHint: '10:00 PM',
      icon: <Moon className="w-4 h-4 text-indigo-400" />,
    },
  ];

  const careDoneCount = careItems.filter((item) => Boolean(checklist[item.key])).length;
  const eatenSet = new Set(todayMeals.map((m) => m.type));

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">
            Nutrition, Protein & Room Care
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            Meals, Macros & Care
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Snap any meal photo for instant AI calorie & protein breakdown, plus room & hygiene habits.
          </p>
        </div>
        <div className="inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 shadow-xs self-start">
          <div className="flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-amber-500" />
            <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
              {totals.calories} kcal
            </span>
          </div>
          <span className="text-slate-300 dark:text-slate-700">|</span>
          <div className="flex items-center gap-1.5">
            <Zap className="w-4 h-4 text-teal-500" />
            <span className="text-sm font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
              {totals.protein}g protein
            </span>
          </div>
        </div>
      </div>

      {/* v5.3: what is left today + the meal streak */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3">
          <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">Calories left today</p>
          <p className={`text-2xl font-bold font-mono tabular-nums ${totals.calories > calorieGoal ? 'text-rose-600 dark:text-rose-300' : 'text-amber-600 dark:text-amber-300'}`}>
            {Math.max(0, calorieGoal - totals.calories)}
            <span className="text-xs font-normal text-slate-400 ml-1">kcal</span>
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{totals.calories > calorieGoal ? `${totals.calories - calorieGoal} over the goal` : 'of the daily goal left'}</p>
        </div>
        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3">
          <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">Protein left today</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-300">
            {Math.max(0, (proteinGoalGrams || 130) - totals.protein)}
            <span className="text-xs font-normal text-slate-400 ml-1">g</span>
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{proteinGoalGrams || 130}g daily goal</p>
        </div>
        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3">
          <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">Meal streak</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-300">
            {mealStreak}
            <span className="text-xs font-normal text-slate-400 ml-1">{mealStreak === 1 ? 'day' : 'days'}</span>
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{mealsToday ? `${mealsToday} logged today — snap a photo of the next one` : 'nothing logged yet — eat & snap it'}</p>
        </div>
      </div>

      {/* v3: fasting window */}
      {onFasting && onLogFast && onClearFast && (
        <React.Suspense fallback={null}>
          <FastingCard fasting={fasting} fastLogs={fastLogs} onUpdate={onFasting} onLogFast={onLogFast} onClearFast={onClearFast} />
        </React.Suspense>
      )}

      {/* Daily Calories & Protein Dashboard */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 space-y-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-mono uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Daily Calories
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {totals.calories} / {calorieGoal} kcal ({calPct}%)
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-500 transition-all duration-500"
              style={{ width: `${calPct}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Carbs: <strong className="text-slate-800 dark:text-slate-200">{totals.carbs}g</strong> ·
            Fat: <strong className="text-slate-800 dark:text-slate-200">{totals.fat}g</strong>
          </p>
        </div>

        <div className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 space-y-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-mono uppercase tracking-wider text-teal-600 dark:text-teal-400">
              Daily Protein Target
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {totals.protein}g / {proteinGoalGrams}g ({proteinPct}%)
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-500 transition-all duration-500"
              style={{ width: `${proteinPct}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {totals.protein >= proteinGoalGrams
              ? 'Protein goal crushed today.'
              : `${proteinGoalGrams - totals.protein}g protein remaining to hit target.`}
          </p>
        </div>
      </div>

      {/* AI Photo Calorie & Protein Scanner */}
      <section className="bg-white dark:bg-[#121820] border border-teal-500/35 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                AI Photo Calorie & Protein Counter
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Snap a plate photo or choose from gallery — Gemini calculates calories, protein, carbs & fat.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoSelected}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoSelected}
              className="hidden"
            />
            <button
              type="button"
              disabled={scanning}
              onClick={() => cameraInputRef.current?.click()}
              className="h-11 px-4 rounded-2xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2 transition"
            >
              <Camera className="w-4 h-4" />
              Snap Food
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => galleryInputRef.current?.click()}
              className="h-11 px-4 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-2 transition"
            >
              <ImagePlus className="w-4 h-4" />
              Pick Photo
            </button>
          </div>
        </div>

        <input
          type="text"
          value={scanNote}
          onChange={(e) => setScanNote(e.target.value)}
          placeholder="Optional note before scanning (e.g. '2 scoops whey in milk', 'double chicken')"
          className="w-full px-4 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
        />

        {scanError && (
          <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            {scanError}
          </div>
        )}

        {(scanPreview || scanning) && (
          <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4 items-start pt-1">
            {scanPreview && (
              <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 aspect-square bg-slate-100 dark:bg-slate-900">
                <img
                  src={scanPreview}
                  alt="Meal preview"
                  className="w-full h-full object-cover"
                />
                {scanning && (
                  <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] flex flex-col items-center justify-center text-white gap-2">
                    <Loader2 className="w-6 h-6 animate-spin text-teal-400" />
                    <span className="text-xs font-mono">Calculating macros...</span>
                  </div>
                )}
              </div>
            )}

            {scanResult && !scanning && (
              <div className="space-y-3 bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    value={scanResult.dishName}
                    onChange={(e) =>
                      setScanResult({ ...scanResult, dishName: e.target.value })
                    }
                    className="flex-1 min-w-[180px] px-3 py-1.5 rounded-xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white"
                  />
                  {lastImagePayload && (
                    <button
                      type="button"
                      onClick={() =>
                        runPhotoAnalysis(lastImagePayload.base64, lastImagePayload.mimeType)
                      }
                      className="text-xs font-mono text-teal-600 dark:text-teal-400 hover:underline"
                    >
                      Re-scan
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      ['Calories (kcal)', 'calories'],
                      ['Protein (g)', 'proteinGrams'],
                      ['Carbs (g)', 'carbsGrams'],
                      ['Fat (g)', 'fatGrams'],
                    ] as const
                  ).map(([label, field]) => (
                    <label
                      key={field}
                      className="p-2.5 rounded-xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 block"
                    >
                      <span className="block text-[10px] font-mono text-slate-400">
                        {label}
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={scanResult[field]}
                        onChange={(e) =>
                          setScanResult({
                            ...scanResult,
                            [field]: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="mt-0.5 w-full bg-transparent text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none"
                      />
                    </label>
                  ))}
                </div>

                {scanResult.summary && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {scanResult.summary}
                  </p>
                )}
                {scanResult.coachTip && (
                  <p className="text-xs font-medium text-teal-700 dark:text-teal-300 bg-teal-500/10 rounded-xl px-3 py-2">
                    Coach: {scanResult.coachTip}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap gap-1.5">
                    {MEAL_TYPES.map((mt) => (
                      <button
                        key={mt}
                        type="button"
                        onClick={() => setType(mt)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                          type === mt
                            ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {mt}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={saveScannedMeal}
                    className="h-10 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    Save {type}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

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

      {/* Room Environment & Personal Care */}
      <section className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Room, Bed & Hygiene Routine
              </h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {careDoneCount}/{careItems.length} done
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-teal-500 transition-all duration-300"
              style={{
                width: `${Math.round((careDoneCount / careItems.length) * 100)}%`,
              }}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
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

      {/* Morning · Evening · Night Brush Teeth & Face Wash + Shampoo Cadence */}
      {(() => {
        const washDates = shampoo?.washDates || [];
        const everyDays = Math.max(1, shampoo?.targetEveryDays || 3);
        const lastWash = washDates[0] || '';
        const nextWashDate = lastWash ? addDays(lastWash, everyDays) : today;
        const washesLast7 = washDates.filter((d) => d >= addDays(today, -6)).length;
        const washedToday = washDates.includes(today);
        const isShampooDue = !lastWash || nextWashDate <= today;
        const hygieneSlots: Array<{
          slot: string;
          time: string;
          brushKey: CareField;
          faceKey: CareField;
        }> = [
          { slot: 'Morning', time: '6:08 AM', brushKey: 'brushAm', faceKey: 'faceWashAm' },
          { slot: 'Evening', time: '5:45 PM', brushKey: 'brushEve', faceKey: 'faceWashEve' },
          { slot: 'Night', time: '10:05 PM', brushKey: 'brushNight', faceKey: 'faceWashNight' },
        ];
        const oralFaceDone = hygieneSlots.reduce(
          (acc, s) => acc + (checklist[s.brushKey] ? 1 : 0) + (checklist[s.faceKey] ? 1 : 0),
          0
        );

        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Brush Teeth + Face Wash 3x Daily */}
            <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Brush Teeth & Face Wash (Morning · Evening · Night)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Never miss morning, evening, or pre-sleep cleanups · {oralFaceDone}/6 done
                  </p>
                </div>
                {onOpenProof && (
                  <button
                    type="button"
                    onClick={onOpenProof}
                    className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-teal-600 dark:text-teal-400 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-3.5 h-3.5" /> Snap Proof
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {hygieneSlots.map((item) => {
                  const brushOk = Boolean(checklist[item.brushKey]);
                  const faceOk = Boolean(checklist[item.faceKey]);
                  return (
                    <div
                      key={item.slot}
                      className="rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {item.slot}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">{item.time}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => onToggleCare(item.brushKey)}
                        className={`w-full h-11 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition ${
                          brushOk
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span>Brush Teeth</span>
                        {brushOk ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4 opacity-40" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleCare(item.faceKey)}
                        className={`w-full h-11 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition ${
                          faceOk
                            ? 'bg-sky-600 border-sky-600 text-white'
                            : 'bg-white dark:bg-[#121820] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <span>Face Wash</span>
                        {faceOk ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4 opacity-40" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Shampoo Weekly Tracker + Next Wash Day */}
            <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Droplets className="w-4 h-4 text-sky-500" />
                    Weekly Shampoo Planner
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-sky-600 dark:text-sky-400 font-semibold">
                    {washesLast7}× this week
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Last wash: <strong className="text-slate-800 dark:text-slate-200 font-mono">{lastWash || 'Not logged'}</strong>
                  {' · '}
                  Next due:{' '}
                  <strong className={isShampooDue ? 'text-amber-600 dark:text-amber-400 font-mono' : 'text-emerald-600 dark:text-emerald-400 font-mono'}>
                    {isShampooDue ? 'TODAY' : nextWashDate}
                  </strong>
                </p>

                <div className="flex items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Cadence:</span>
                  {[2, 3, 4, 7].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => onSetShampooCadence?.(days)}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-mono font-semibold border transition ${
                        everyDays === days
                          ? 'bg-slate-900 dark:bg-teal-500 text-white dark:text-slate-950 border-slate-900 dark:border-teal-500'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Every {days}d
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() =>
                    washedToday ? onRemoveShampoo?.(today) : onLogShampoo?.(today)
                  }
                  className={`w-full h-11 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${
                    washedToday
                      ? 'bg-emerald-600 text-white'
                      : 'bg-sky-600 hover:bg-sky-700 text-white'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {washedToday ? 'Shampoo Logged Today ✓ (Tap to Undo)' : 'Log Shampoo Wash Today'}
                </button>

                {washDates.length > 0 && (
                  <p className="text-[11px] font-mono text-slate-400 truncate">
                    History: {washDates.slice(0, 5).join(' · ')}
                  </p>
                )}
              </div>
            </section>
          </div>
        );
      })()}

      {/* Log a Meal Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4"
      >
        <div className="flex items-center gap-2">
          <Utensils className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Manual Log · {type}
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

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-400 mr-1">Quick fill:</span>
          {MEAL_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setType(preset.type);
                setDescription(preset.description);
                setCalories(String(preset.calories));
                setProteinGrams(String(preset.proteinGrams));
                setCarbsGrams(String(preset.carbsGrams));
                setFatGrams(String(preset.fatGrams));
              }}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-500/60 transition-colors"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Grilled chicken, rice & veggies"
            className="sm:col-span-5 px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <input
            type="number"
            min={0}
            value={calories}
            onChange={(e) => setCalories(e.target.value)}
            placeholder="kcal"
            className="sm:col-span-2 px-3 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500 tabular-nums"
          />
          <input
            type="number"
            min={0}
            value={proteinGrams}
            onChange={(e) => setProteinGrams(e.target.value)}
            placeholder="Protein g"
            className="sm:col-span-2 px-3 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500 tabular-nums"
          />
          <input
            type="number"
            min={0}
            value={carbsGrams}
            onChange={(e) => setCarbsGrams(e.target.value)}
            placeholder="Carbs g"
            className="sm:col-span-1 px-2.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500 tabular-nums"
          />
          <button
            type="submit"
            className="sm:col-span-2 px-4 py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-1.5 transition-colors"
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
            No meals logged yet today. Snap a photo or add your meal above.
          </div>
        ) : (
          <div className="space-y-2.5">
            {todayMeals.map((meal) => (
              <div
                key={meal.id}
                className="flex items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400">
                      {meal.type}
                    </span>
                    <span className="text-xs font-mono text-slate-400">
                      {formatHHMM12h(meal.time)}
                    </span>
                    {meal.calories ? (
                      <span className="text-xs font-mono text-amber-600 dark:text-amber-400 tabular-nums">
                        · {meal.calories} kcal
                      </span>
                    ) : null}
                    {meal.proteinGrams ? (
                      <span className="text-xs font-mono text-teal-600 dark:text-teal-400 tabular-nums">
                        · {meal.proteinGrams}g P
                      </span>
                    ) : null}
                    {meal.carbsGrams ? (
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        · {meal.carbsGrams}g C
                      </span>
                    ) : null}
                    {meal.fatGrams ? (
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        · {meal.fatGrams}g F
                      </span>
                    ) : null}
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white mt-0.5 truncate">
                    {meal.description}
                  </p>
                  {meal.aiSummary && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      {meal.aiSummary}
                    </p>
                  )}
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
