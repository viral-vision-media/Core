import React, { useEffect, useState } from 'react';
import { Columns2, PlayCircle } from 'lucide-react';
import { TrainingDiscipline } from '../types/core';

export type ExerciseCategory = TrainingDiscipline;

export type ExerciseId =
  | 'pushups'
  | 'chinups'
  | 'squats'
  | 'jumping_jacks'
  | 'lunges'
  | 'burpees'
  | 'dips'
  | 'bridges'
  | 'plank'
  | 'crunches'
  | 'climbers'
  | 'high_knees'
  | 'happy_baby'
  | 'fish_pose'
  | 'cobra'
  | 'childs_pose'
  | 'vajrasana'
  | 'forward_fold'
  | 'meditation';

export interface ExerciseSpec {
  id: ExerciseId;
  name: string;
  category: ExerciseCategory;
  subGroup: 'Cardio' | 'Upper' | 'Lower' | 'Core' | 'Yoga' | 'Stretch' | 'Mind';
  muscle: string;
  difficulty: 'Beginner' | 'Intermediate' | 'All levels';
  defaultSets: number;
  defaultReps: number;
  unit: 'reps' | 'sec';
  tempoLabel: string;
  cycleMs: number;
  caloriesPerSet: number;
  image: string;
  phaseALabel: string;
  phaseBLabel: string;
  cues: string[];
}

export const EXERCISES: ExerciseSpec[] = [
  // ---- CALISTHENICS (Strength, Cardio, Core) ----
  {
    id: 'pushups',
    name: 'Push-Ups',
    category: 'Calisthenics',
    subGroup: 'Upper',
    muscle: 'Chest · Triceps · Core',
    difficulty: 'All levels',
    defaultSets: 3,
    defaultReps: 15,
    unit: 'reps',
    tempoLabel: '2s down · 1s push',
    cycleMs: 2200,
    caloriesPerSet: 12,
    image: '/src/assets/images/ex_pushups_pro_1798645550886.jpg',
    phaseALabel: 'Start · Lock Plank',
    phaseBLabel: 'Peak · Chest Low',
    cues: [
      'Hands planted just wider than shoulders, core braced.',
      'Lower chest with control until elbows reach ~90°.',
      'Drive through palms to return without sagging hips.',
    ],
  },
  {
    id: 'chinups',
    name: 'Chin-Ups',
    category: 'Calisthenics',
    subGroup: 'Upper',
    muscle: 'Lats · Biceps · Upper Back',
    difficulty: 'Intermediate',
    defaultSets: 3,
    defaultReps: 10,
    unit: 'reps',
    tempoLabel: '2s pull · 2s lower',
    cycleMs: 2400,
    caloriesPerSet: 16,
    image: '/src/assets/images/core_brand_chinups_men_1798647620394.jpg',
    phaseALabel: 'Hang · Arms Straight',
    phaseBLabel: 'Top · Chin Over Bar',
    cues: [
      'Grip the bar shoulder-width with palms facing you.',
      'Pull elbows down toward ribs until chin clears the bar.',
      'Lower all the way with control — no swinging.',
    ],
  },
  {
    id: 'squats',
    name: 'Bodyweight Squats',
    category: 'Calisthenics',
    subGroup: 'Lower',
    muscle: 'Quads · Glutes · Legs',
    difficulty: 'Beginner',
    defaultSets: 3,
    defaultReps: 20,
    unit: 'reps',
    tempoLabel: '2s lower · 1s drive',
    cycleMs: 2100,
    caloriesPerSet: 14,
    image: '/src/assets/images/core_brand_squats_men_1798647619362.jpg',
    phaseALabel: 'Start · Stand Tall',
    phaseBLabel: 'Peak · Deep Squat',
    cues: [
      'Feet shoulder-width apart, toes pointed slightly out.',
      'Push hips back and keep knees tracking over toes.',
      'Chest proud throughout — drive up through mid-foot.',
    ],
  },
  {
    id: 'lunges',
    name: 'Forward Lunges',
    category: 'Calisthenics',
    subGroup: 'Lower',
    muscle: 'Legs · Glutes · Balance',
    difficulty: 'Intermediate',
    defaultSets: 3,
    defaultReps: 16,
    unit: 'reps',
    tempoLabel: 'Slow lower · Drive back',
    cycleMs: 2200,
    caloriesPerSet: 13,
    image: '/src/assets/images/ex_lunges_men_1798646585451.jpg',
    phaseALabel: 'Start · Tall Stance',
    phaseBLabel: 'Peak · 90° Lunge',
    cues: [
      'Step forward cleanly until both knees hit about 90°.',
      'Keep your torso upright and front heel planted.',
      'Push through your front heel to step back tall.',
    ],
  },
  {
    id: 'dips',
    name: 'Bench Tricep Dips',
    category: 'Calisthenics',
    subGroup: 'Upper',
    muscle: 'Triceps · Shoulders · Chest',
    difficulty: 'Intermediate',
    defaultSets: 3,
    defaultReps: 12,
    unit: 'reps',
    tempoLabel: '2s drop · 1s lock out',
    cycleMs: 2100,
    caloriesPerSet: 11,
    image: '/src/assets/images/ex_dips_men_1798646586334.jpg',
    phaseALabel: 'Top · Arms Extended',
    phaseBLabel: 'Bottom · 90° Elbow',
    cues: [
      'Grip the edge of a sturdy chair or bench behind you.',
      'Lower straight down until elbows hit 90 degrees.',
      'Keep shoulders packed back and drive up through palms.',
    ],
  },
  {
    id: 'bridges',
    name: 'Glute Bridges',
    category: 'Calisthenics',
    subGroup: 'Lower',
    muscle: 'Glutes · Hamstrings · Back',
    difficulty: 'Beginner',
    defaultSets: 3,
    defaultReps: 18,
    unit: 'reps',
    tempoLabel: '1s squeeze · 2s lower',
    cycleMs: 2100,
    caloriesPerSet: 10,
    image: '/src/assets/images/ex_bridges_men_1798646587294.jpg',
    phaseALabel: 'Start · Hips Grounded',
    phaseBLabel: 'Peak · Full Hip Drive',
    cues: [
      'Plant feet hip-width apart with knees bent comfortably.',
      'Drive through heels and squeeze glutes hard at the top.',
      'Hold one second without arching your lower back.',
    ],
  },
  {
    id: 'jumping_jacks',
    name: 'Jumping Jacks',
    category: 'Calisthenics',
    subGroup: 'Cardio',
    muscle: 'Full Body · Cardio',
    difficulty: 'Beginner',
    defaultSets: 3,
    defaultReps: 30,
    unit: 'reps',
    tempoLabel: 'Rhythmic steady hop',
    cycleMs: 1150,
    caloriesPerSet: 18,
    image: '/src/assets/images/ex_jacks_pro_1798645550871.jpg',
    phaseALabel: 'In · Feet Together',
    phaseBLabel: 'Out · Arms Overhead',
    cues: [
      'Land softly on the balls of your feet every rep.',
      'Sweep straight arms smoothly above your head.',
      'Keep breathing rhythmic and shoulders relaxed.',
    ],
  },
  {
    id: 'burpees',
    name: 'Bodyweight Burpees',
    category: 'Calisthenics',
    subGroup: 'Cardio',
    muscle: 'Full Body · Conditioning',
    difficulty: 'Intermediate',
    defaultSets: 3,
    defaultReps: 12,
    unit: 'reps',
    tempoLabel: 'Drop · Plank · Explode',
    cycleMs: 2600,
    caloriesPerSet: 22,
    image: '/src/assets/images/ex_burpees_men_1798646585142.jpg',
    phaseALabel: 'Down · Plank Base',
    phaseBLabel: 'Peak · Vertical Jump',
    cues: [
      'Plant hands flat and snap feet cleanly into a strong plank.',
      'Jump feet back beneath your hips in one crisp move.',
      'Explode upward with arms overhead and land softly.',
    ],
  },
  {
    id: 'climbers',
    name: 'Mountain Climbers',
    category: 'Calisthenics',
    subGroup: 'Cardio',
    muscle: 'Core · Cardio · Shoulders',
    difficulty: 'Intermediate',
    defaultSets: 3,
    defaultReps: 30,
    unit: 'reps',
    tempoLabel: 'Fast controlled drive',
    cycleMs: 1100,
    caloriesPerSet: 16,
    image: '/src/assets/images/core_brand_climbers_men_1798647620430.jpg',
    phaseALabel: 'Drive · Right Knee',
    phaseBLabel: 'Drive · Left Knee',
    cues: [
      'Keep wrists stacked under shoulders in a firm plank.',
      'Drive one knee rapidly toward your chest while exhaling.',
      'Keep hips low and steady without bouncing upward.',
    ],
  },
  {
    id: 'high_knees',
    name: 'High Knees',
    category: 'Calisthenics',
    subGroup: 'Cardio',
    muscle: 'Cardio · Quads · Calves',
    difficulty: 'All levels',
    defaultSets: 3,
    defaultReps: 40,
    unit: 'reps',
    tempoLabel: 'Brisk alternating pace',
    cycleMs: 950,
    caloriesPerSet: 19,
    image: '/src/assets/images/core_brand_highknees_men_1798647619674.jpg',
    phaseALabel: 'Left Drive',
    phaseBLabel: 'Right Drive',
    cues: [
      'Pump opposite arm with each lifted knee for rhythm.',
      'Bring knees cleanly up to hip height on every step.',
      'Stay light and springy on the balls of your feet.',
    ],
  },
  {
    id: 'plank',
    name: 'Forearm Plank Hold',
    category: 'Calisthenics',
    subGroup: 'Core',
    muscle: 'Core · Shoulders · Back',
    difficulty: 'All levels',
    defaultSets: 3,
    defaultReps: 45,
    unit: 'sec',
    tempoLabel: 'Hold steady & breathe',
    cycleMs: 2600,
    caloriesPerSet: 10,
    image: '/src/assets/images/ex_plank_1798645537375.jpg',
    phaseALabel: 'Align · Neutral Spine',
    phaseBLabel: 'Brace · Engage Core',
    cues: [
      'Elbows directly under shoulders, forearms flat.',
      'Squeeze glutes and brace abs like a straight board.',
      'Avoid lifting hips or dropping your lower back.',
    ],
  },
  {
    id: 'crunches',
    name: 'Core Crunches',
    category: 'Calisthenics',
    subGroup: 'Core',
    muscle: 'Upper Abs · Core',
    difficulty: 'Beginner',
    defaultSets: 3,
    defaultReps: 20,
    unit: 'reps',
    tempoLabel: '1s curl · 1s squeeze',
    cycleMs: 1900,
    caloriesPerSet: 9,
    image: '/src/assets/images/core_brand_crunches_men_1798647618967.jpg',
    phaseALabel: 'Start · Relaxed Spine',
    phaseBLabel: 'Peak · Ribs to Hips',
    cues: [
      'Rest fingertips lightly behind ears without pulling neck.',
      'Exhale as you curl shoulder blades off the mat.',
      'Pause one beat at peak contraction before lowering.',
    ],
  },

  // ---- YOGA ----
  {
    id: 'vajrasana',
    name: 'Vajrasana (Thunderbolt)',
    category: 'Yoga',
    subGroup: 'Yoga',
    muscle: 'Posture · Digestion · Calm',
    difficulty: 'Beginner',
    defaultSets: 1,
    defaultReps: 120,
    unit: 'sec',
    tempoLabel: 'Still upright nasal breath',
    cycleMs: 3200,
    caloriesPerSet: 4,
    image: '/src/assets/images/core_brand_vajrasana_men_1798647620911.jpg',
    phaseALabel: 'Kneel · Lower Hips',
    phaseBLabel: 'Hold · Tall Spine',
    cues: [
      'Sit calmly on your heels with big toes touching.',
      'Rest palms softly on thighs, crown lifting tall.',
      'Ideal evening practice after meals for digestion & focus.',
    ],
  },
  {
    id: 'happy_baby',
    name: 'Happy Baby Pose',
    category: 'Yoga',
    subGroup: 'Yoga',
    muscle: 'Hips · Lower Back · Groin',
    difficulty: 'Beginner',
    defaultSets: 2,
    defaultReps: 45,
    unit: 'sec',
    tempoLabel: 'Slow nasal breaths',
    cycleMs: 2800,
    caloriesPerSet: 5,
    image: '/src/assets/images/yoga_happy_baby_men_1798646621619.jpg',
    phaseALabel: 'Enter · Knees Bent',
    phaseBLabel: 'Hold · Open Hips',
    cues: [
      'Lie flat on your back and keep your tailbone heavy on the mat.',
      'Grab the outside of each foot or shin with knees wide.',
      'Breathe deeply into your lower back to release tension.',
    ],
  },
  {
    id: 'fish_pose',
    name: 'Fish Pose',
    category: 'Yoga',
    subGroup: 'Yoga',
    muscle: 'Chest · Throat · Upper Spine',
    difficulty: 'Beginner',
    defaultSets: 2,
    defaultReps: 40,
    unit: 'sec',
    tempoLabel: 'Deep chest expansion',
    cycleMs: 2800,
    caloriesPerSet: 5,
    image: '/src/assets/images/yoga_fish_pose_men_1798646621830.jpg',
    phaseALabel: 'Base · Flat Spine',
    phaseBLabel: 'Hold · Chest Arch',
    cues: [
      'Press forearms and elbows firmly down to lift your sternum.',
      'Gently rest the crown of your head without heavy neck load.',
      'Inhale slowly to open lungs and reverse desk posture.',
    ],
  },
  {
    id: 'cobra',
    name: 'Cobra Pose',
    category: 'Yoga',
    subGroup: 'Yoga',
    muscle: 'Spine · Chest · Abs',
    difficulty: 'All levels',
    defaultSets: 2,
    defaultReps: 35,
    unit: 'sec',
    tempoLabel: 'Lift softly & lengthen',
    cycleMs: 2600,
    caloriesPerSet: 6,
    image: '/src/assets/images/yoga_cobra_men_1798646620834.jpg',
    phaseALabel: 'Start · Palms Grounded',
    phaseBLabel: 'Hold · Spine Lift',
    cues: [
      'Keep hips and tops of feet grounded on the mat.',
      'Draw shoulders down and away from your ears.',
      'Lift using upper-back muscles rather than locking elbows.',
    ],
  },
  {
    id: 'childs_pose',
    name: "Child's Pose",
    category: 'Yoga',
    subGroup: 'Yoga',
    muscle: 'Shoulders · Back · Recovery',
    difficulty: 'Beginner',
    defaultSets: 2,
    defaultReps: 60,
    unit: 'sec',
    tempoLabel: 'Calm recovery hold',
    cycleMs: 3000,
    caloriesPerSet: 4,
    image: '/src/assets/images/yoga_childs_pose_match_1798646632651.jpg',
    phaseALabel: 'Kneel · Tall Spine',
    phaseBLabel: 'Hold · Deep Release',
    cues: [
      'Sink hips back toward heels and let chest melt toward floor.',
      'Walk fingertips forward to decompress lats and shoulders.',
      'Use slow exhales to calm your nervous system after training.',
    ],
  },

  // ---- STRETCHING ----
  {
    id: 'forward_fold',
    name: 'Seated Forward Fold',
    category: 'Stretching',
    subGroup: 'Stretch',
    muscle: 'Hamstrings · Lower Back',
    difficulty: 'Beginner',
    defaultSets: 2,
    defaultReps: 45,
    unit: 'sec',
    tempoLabel: 'Exhale deeper each hold',
    cycleMs: 3000,
    caloriesPerSet: 4,
    image: '/src/assets/images/core_brand_stretch_men_1798647621069.jpg',
    phaseALabel: 'Tall · Straight Legs',
    phaseBLabel: 'Fold · Reach Toes',
    cues: [
      'Sit tall with legs straight and toes gently pulled back.',
      'Hinge from hips with a long spine before reaching ankles.',
      'Hold steady without bouncing — relax on each exhale.',
    ],
  },

  // ---- MEDITATION ----
  {
    id: 'meditation',
    name: 'Still Mind Meditation',
    category: 'Meditation',
    subGroup: 'Mind',
    muscle: 'Focus · Calm · Awareness',
    difficulty: 'All levels',
    defaultSets: 1,
    defaultReps: 180,
    unit: 'sec',
    tempoLabel: 'Slow steady awareness',
    cycleMs: 4000,
    caloriesPerSet: 2,
    image: '/src/assets/images/core_brand_meditation_men_1798647621680.jpg',
    phaseALabel: 'Settle · Close Eyes',
    phaseBLabel: 'Breathe · Still Focus',
    cues: [
      'Sit cross-legged with a straight, effortless spine.',
      'Observe the cool inhale and warm exhale at your nostrils.',
      'When thoughts wander, calmly return focus to the breath.',
    ],
  },
];

interface ExerciseAnimationProps {
  spec: ExerciseSpec;
  paused?: boolean;
  speed?: 'slow' | 'normal' | 'fast';
}

export const ExerciseAnimation: React.FC<ExerciseAnimationProps> = ({
  spec,
  paused = false,
  speed = 'normal',
}) => {
  const [phase, setPhase] = useState<0 | 1>(0);
  const [viewMode, setViewMode] = useState<'animate' | 'split'>('animate');

  const multiplier = speed === 'slow' ? 1.55 : speed === 'fast' ? 0.68 : 1;
  const intervalMs = Math.max(380, Math.round(spec.cycleMs * multiplier * 0.5));

  useEffect(() => {
    setPhase(0);
  }, [spec.id]);

  useEffect(() => {
    if (paused || viewMode === 'split') return;
    const id = window.setInterval(() => {
      setPhase((p) => (p === 0 ? 1 : 0));
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [paused, viewMode, intervalMs]);

  return (
    <div className="space-y-3">
      {/* Studio Viewport */}
      <div className="relative w-full aspect-[16/10] rounded-3xl overflow-hidden bg-[#0f172a] border border-slate-800 shadow-lg select-none">
        {viewMode === 'animate' ? (
          <>
            {/* Frame A (Left half of studio split asset) */}
            <div
              className="absolute inset-0 overflow-hidden transition-opacity ease-out"
              style={{
                opacity: phase === 0 ? 1 : 0,
                transitionDuration: spec.id === 'plank' ? '520ms' : '180ms',
              }}
            >
              <img
                src={spec.image}
                alt={`${spec.name} starting position`}
                className="w-[206%] max-w-none h-full object-cover object-left"
                style={{ transform: 'translateX(-0.5%)' }}
                draggable={false}
              />
            </div>

            {/* Frame B (Right half of studio split asset, cropped cleanly past center seam) */}
            <div
              className="absolute inset-0 overflow-hidden transition-opacity ease-out"
              style={{
                opacity: phase === 1 ? 1 : 0,
                transitionDuration: spec.id === 'plank' ? '520ms' : '180ms',
              }}
            >
              <img
                src={spec.image}
                alt={`${spec.name} peak position`}
                className="w-[206%] max-w-none h-full object-cover object-left"
                style={{ transform: 'translateX(-51.8%)' }}
                draggable={false}
              />
            </div>

            {/* Top Phase Indicator */}
            <div className="absolute top-3.5 left-3.5 right-3.5 flex items-center justify-between pointer-events-none">
              <span className="px-3 py-1 rounded-full bg-slate-950/75 backdrop-blur-md text-[11px] font-mono text-teal-300 border border-teal-500/30">
                {phase === 0 ? spec.phaseALabel : spec.phaseBLabel}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-slate-950/70 backdrop-blur-md text-[10px] font-mono text-slate-300">
                {paused ? 'Paused' : `${(intervalMs * 2 / 1000).toFixed(1)}s / rep`}
              </span>
            </div>

            {/* Bottom Tempo Progress Bar */}
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-slate-800/80">
              <div
                className="h-full bg-gradient-to-r from-teal-400 to-emerald-400 transition-all"
                style={{
                  width: phase === 0 ? '28%' : '100%',
                  transitionDuration: `${intervalMs}ms`,
                  transitionTimingFunction: 'linear',
                }}
              />
            </div>
          </>
        ) : (
          <div className="w-full h-full relative">
            <img
              src={spec.image}
              alt={`${spec.name} start and peak form guide`}
              className="w-full h-full object-cover"
              draggable={false}
            />
            <div className="absolute bottom-3 left-3 right-3 flex justify-between pointer-events-none">
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 text-[10px] font-mono text-teal-300">
                1. {spec.phaseALabel}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-950/80 text-[10px] font-mono text-teal-300">
                2. {spec.phaseBLabel}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Mode Switcher Bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => setViewMode('animate')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'animate'
                ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <PlayCircle className="w-3.5 h-3.5" />
            Animated Loop
          </button>
          <button
            type="button"
            onClick={() => setViewMode('split')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'split'
                ? 'bg-white dark:bg-[#121820] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            Form Guide
          </button>
        </div>

        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hidden sm:block">
          3D studio form · Active muscle highlight
        </p>
      </div>
    </div>
  );
};
