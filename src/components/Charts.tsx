import React, { useMemo, useState } from 'react';
import { formatShortDate } from '../utils/date';

interface MiniRingProps {
  value: number;
  max: number;
  size?: number;
  strokeWidth?: number;
  colorClass?: string;
}

export const MiniRing: React.FC<MiniRingProps> = ({
  value,
  max,
  size = 40,
  strokeWidth = 3.5,
  colorClass = 'stroke-teal-600 dark:stroke-teal-400',
}) => {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - ratio);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="-rotate-90 shrink-0"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={strokeWidth}
        className="stroke-slate-200 dark:stroke-slate-800"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className={`${colorClass} transition-[stroke-dashoffset] duration-300`}
      />
    </svg>
  );
};

export interface SeriesPoint {
  label: string;
  dateKey?: string;
  value: number;
}

interface AreaLineChartProps {
  points: SeriesPoint[];
  max?: number;
  unit?: string;
  color?: string;
  gradientId: string;
  height?: number;
}

export const AreaLineChart: React.FC<AreaLineChartProps> = ({
  points,
  max = 100,
  unit = '%',
  color = '#0D9488',
  gradientId,
  height = 180,
}) => {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const w = 520;
  const h = height;
  const padL = 34;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const { linePath, areaPath, coords } = useMemo(() => {
    if (points.length === 0) return { linePath: '', areaPath: '', coords: [] as Array<{ x: number; y: number }> };
    const safeMax = Math.max(max, ...points.map((p) => p.value), 1);
    const pts = points.map((p, i) => {
      const x = points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
      const y = padT + innerH - (Math.max(0, p.value) / safeMax) * innerH;
      return { x, y };
    });

    // Smooth quadratic bezier curve
    let lp = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = (prev.x + curr.x) / 2;
      lp += ` Q ${prev.x} ${prev.y}, ${midX} ${(prev.y + curr.y) / 2}`;
    }
    if (pts.length > 1) {
      const last = pts[pts.length - 1];
      lp += ` L ${last.x} ${last.y}`;
    }

    const ap = `${lp} L ${pts[pts.length - 1].x} ${padT + innerH} L ${pts[0].x} ${padT + innerH} Z`;
    return { linePath: lp, areaPath: ap, coords: pts };
  }, [points, max, innerW, innerH]);

  const yTicks = [0, Math.round(max / 2), max];
  const labelStep = Math.max(1, Math.ceil(points.length / 6));
  const active = activeIdx !== null ? points[activeIdx] : null;
  const activeCoord = activeIdx !== null ? coords[activeIdx] : null;

  return (
    <div className="relative w-full">
      {active && activeCoord && (
        <div className="mb-2 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
          <span>{active.label}</span>
          <span className="font-semibold text-teal-700 dark:text-teal-300">
            {active.value}
            {unit}
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto overflow-visible touch-pan-y"
        onMouseLeave={() => setActiveIdx(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((t) => {
          const y = padT + innerH - (t / Math.max(max, 1)) * innerH;
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                className="stroke-slate-200/80 dark:stroke-slate-800"
                strokeDasharray={t === 0 ? undefined : '3 3'}
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
              >
                {t}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
        {linePath && (
          <path d={linePath} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
        )}

        {activeCoord && (
          <>
            <line
              x1={activeCoord.x}
              x2={activeCoord.x}
              y1={padT}
              y2={padT + innerH}
              className="stroke-teal-500/40"
              strokeDasharray="3 3"
            />
            <circle cx={activeCoord.x} cy={activeCoord.y} r="5" fill={color} />
            <circle cx={activeCoord.x} cy={activeCoord.y} r="2.2" className="fill-white dark:fill-slate-950" />
          </>
        )}

        {points.map((p, i) => {
          const coord = coords[i];
          if (!coord) return null;
          const showLabel = i === 0 || i === points.length - 1 || i % labelStep === 0;
          const hitW = points.length > 1 ? innerW / points.length : innerW;
          return (
            <g key={`${p.label}-${i}`}>
              {showLabel && (
                <text
                  x={coord.x}
                  y={h - 6}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                >
                  {p.label}
                </text>
              )}
              <rect
                x={coord.x - hitW / 2}
                y={padT}
                width={hitW}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => setActiveIdx(activeIdx === i ? null : i)}
                className="cursor-pointer"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

interface DualLineChartProps {
  labels: string[];
  seriesA: { name: string; color: string; values: number[] };
  seriesB: { name: string; color: string; values: number[] };
  max?: number;
  height?: number;
}

export const DualLineChart: React.FC<DualLineChartProps> = ({
  labels,
  seriesA,
  seriesB,
  max = 5,
  height = 180,
}) => {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const w = 520;
  const h = height;
  const padL = 28;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const toPoints = (vals: number[]) =>
    vals.map((v, i) => ({
      x: vals.length === 1 ? padL + innerW / 2 : padL + (i / (vals.length - 1)) * innerW,
      y: padT + innerH - (Math.max(0, v) / Math.max(max, 1)) * innerH,
      v,
    }));

  const buildPath = (vals: number[]) => {
    const pts = toPoints(vals).filter((p) => p.v > 0);
    if (pts.length === 0) return '';
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  };

  const ptsA = toPoints(seriesA.values);
  const ptsB = toPoints(seriesB.values);
  const labelStep = Math.max(1, Math.ceil(labels.length / 6));

  return (
    <div className="w-full">
      <div className="mb-2 flex items-center justify-between gap-4 text-xs">
        <div className="flex items-center gap-4 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: seriesA.color }} />
            {seriesA.name}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: seriesB.color }} />
            {seriesB.name}
          </span>
        </div>
        {activeIdx !== null && (
          <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {labels[activeIdx]} · {seriesA.values[activeIdx] || '—'}/{seriesB.values[activeIdx] || '—'}
          </div>
        )}
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto touch-pan-y"
        onMouseLeave={() => setActiveIdx(null)}
      >
        {[1, 2, 3, 4, 5].map((tick) => {
          const y = padT + innerH - (tick / max) * innerH;
          return (
            <g key={tick}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                className="stroke-slate-200/80 dark:stroke-slate-800"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
              >
                {tick}
              </text>
            </g>
          );
        })}

        <path d={buildPath(seriesA.values)} fill="none" stroke={seriesA.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d={buildPath(seriesB.values)} fill="none" stroke={seriesB.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="4 3" />

        {labels.map((lbl, i) => {
          const x = labels.length === 1 ? padL + innerW / 2 : padL + (i / (labels.length - 1)) * innerW;
          const showLabel = i === 0 || i === labels.length - 1 || i % labelStep === 0;
          const hitW = labels.length > 1 ? innerW / labels.length : innerW;
          return (
            <g key={`${lbl}-${i}`}>
              {ptsA[i]?.v > 0 && activeIdx === i && (
                <circle cx={ptsA[i].x} cy={ptsA[i].y} r="4.2" fill={seriesA.color} />
              )}
              {ptsB[i]?.v > 0 && activeIdx === i && (
                <circle cx={ptsB[i].x} cy={ptsB[i].y} r="4.2" fill={seriesB.color} />
              )}
              {showLabel && (
                <text
                  x={x}
                  y={h - 6}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                >
                  {lbl}
                </text>
              )}
              <rect
                x={x - hitW / 2}
                y={padT}
                width={hitW}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => setActiveIdx(activeIdx === i ? null : i)}
                className="cursor-pointer"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

interface BarChartProps {
  points: SeriesPoint[];
  goal?: number;
  unit?: string;
  colorClass?: string;
  height?: number;
}

export const BarChart: React.FC<BarChartProps> = ({
  points,
  goal,
  unit = '',
  colorClass = 'fill-teal-600 dark:fill-teal-400',
  height = 170,
}) => {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const w = 520;
  const h = height;
  const padL = 32;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const maxVal = Math.max(goal || 0, ...points.map((p) => p.value), 1) * 1.1;
  const slotW = points.length > 0 ? innerW / points.length : innerW;
  const barW = Math.min(26, Math.max(4, slotW * 0.6));
  const labelStep = Math.max(1, Math.ceil(points.length / 7));
  const active = activeIdx !== null ? points[activeIdx] : null;

  return (
    <div className="w-full">
      <div className="mb-1 h-4 flex items-center justify-end text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
        {active ? (
          <span className="text-slate-800 dark:text-slate-200 font-medium">
            {active.label}: {active.value}
            {unit}
          </span>
        ) : goal ? (
          <span>
            Target: {goal}
            {unit}
          </span>
        ) : null}
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto touch-pan-y"
        onMouseLeave={() => setActiveIdx(null)}
      >
        <line
          x1={padL}
          x2={w - padR}
          y1={padT + innerH}
          y2={padT + innerH}
          className="stroke-slate-200 dark:stroke-slate-800"
        />
        {goal !== undefined && goal > 0 && (
          <line
            x1={padL}
            x2={w - padR}
            y1={padT + innerH - (goal / maxVal) * innerH}
            y2={padT + innerH - (goal / maxVal) * innerH}
            className="stroke-amber-500/80"
            strokeDasharray="4 4"
            strokeWidth="1.4"
          />
        )}
        <text
          x={padL - 6}
          y={padT + 8}
          textAnchor="end"
          className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
        >
          {Math.round(maxVal)}
        </text>
        <text
          x={padL - 6}
          y={padT + innerH + 2}
          textAnchor="end"
          className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
        >
          0
        </text>

        {points.map((p, i) => {
          const cx = padL + i * slotW + slotW / 2;
          const bh = Math.max(p.value > 0 ? 3 : 0, (p.value / maxVal) * innerH);
          const y = padT + innerH - bh;
          const showLabel = i === 0 || i === points.length - 1 || i % labelStep === 0;
          const isSelected = activeIdx === i;
          return (
            <g
              key={`${p.label}-${i}`}
              onMouseEnter={() => setActiveIdx(i)}
              onClick={() => setActiveIdx(activeIdx === i ? null : i)}
              className="cursor-pointer"
            >
              <rect
                x={cx - slotW / 2}
                y={padT}
                width={slotW}
                height={innerH}
                fill="transparent"
              />
              <rect
                x={cx - barW / 2}
                y={y}
                width={barW}
                height={bh}
                rx={Math.min(4, barW / 2)}
                className={`${colorClass} transition-opacity ${activeIdx !== null && !isSelected ? 'opacity-45' : 'opacity-100'}`}
              />
              {showLabel && (
                <text
                  x={cx}
                  y={h - 6}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                >
                  {p.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

interface HeatmapProps {
  days: Array<{ dateKey: string; ratio: number; completed: number; total: number }>;
}

export const ActivityHeatmap: React.FC<HeatmapProps> = ({ days }) => {
  const [selected, setSelected] = useState<{ dateKey: string; ratio: number; completed: number; total: number } | null>(null);

  const cellColor = (ratio: number) => {
    if (ratio <= 0) return 'bg-slate-100 dark:bg-slate-800/80';
    if (ratio < 0.35) return 'bg-teal-100 dark:bg-teal-950';
    if (ratio < 0.65) return 'bg-teal-300 dark:bg-teal-800';
    if (ratio < 0.9) return 'bg-teal-500 dark:bg-teal-600';
    return 'bg-teal-700 dark:bg-teal-400';
  };

  // Group into columns of 7 days (12 weeks)
  const weeks: Array<typeof days> = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }

  return (
    <div className="w-full">
      <div className="overflow-x-auto no-scrollbar pb-1">
        <div className="inline-flex gap-1.5 min-w-full justify-between">
          {weeks.map((week, wi) => (
            <div key={wi} className="flex flex-col gap-1.5">
              {week.map((day) => (
                <button
                  key={day.dateKey}
                  type="button"
                  onClick={() => setSelected(day)}
                  title={`${formatShortDate(day.dateKey)}: ${day.completed}/${day.total}`}
                  className={`h-6 w-6 sm:h-7 sm:w-7 rounded-[5px] transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-teal-500 ${cellColor(day.ratio)} ${
                    selected?.dateKey === day.dateKey ? 'ring-2 ring-slate-900 dark:ring-white ring-offset-1 ring-offset-white dark:ring-offset-slate-900' : ''
                  }`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
        <span className="font-mono tabular-nums">
          {selected
            ? `${formatShortDate(selected.dateKey)} · ${selected.completed}/${selected.total} habits (${Math.round(selected.ratio * 100)}%)`
            : 'Tap any square to inspect'}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <span>Less</span>
          <span className="h-2.5 w-2.5 rounded-[2px] bg-slate-100 dark:bg-slate-800" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-teal-200 dark:bg-teal-900" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-teal-500 dark:bg-teal-600" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-teal-700 dark:bg-teal-400" />
          <span>More</span>
        </div>
      </div>
    </div>
  );
};

interface RadarChartProps {
  metrics: Array<{ label: string; value: number }>; // value 0..100
}

export const RadarChart: React.FC<RadarChartProps> = ({ metrics }) => {
  const size = 240;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 82;
  const levels = [0.25, 0.5, 0.75, 1];
  const n = metrics.length;

  const angleFor = (i: number) => (Math.PI * 2 * i) / n - Math.PI / 2;

  const polygonPoints = (factor: number) =>
    metrics
      .map((_, i) => {
        const a = angleFor(i);
        return `${cx + Math.cos(a) * maxR * factor},${cy + Math.sin(a) * maxR * factor}`;
      })
      .join(' ');

  const dataPoints = metrics
    .map((m, i) => {
      const a = angleFor(i);
      const f = Math.min(1, Math.max(0.06, m.value / 100));
      return `${cx + Math.cos(a) * maxR * f},${cy + Math.sin(a) * maxR * f}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[260px] mx-auto h-auto">
      {levels.map((lv) => (
        <polygon
          key={lv}
          points={polygonPoints(lv)}
          fill="none"
          className="stroke-slate-200 dark:stroke-slate-800"
          strokeWidth="1"
        />
      ))}

      {metrics.map((m, i) => {
        const a = angleFor(i);
        const x2 = cx + Math.cos(a) * maxR;
        const y2 = cy + Math.sin(a) * maxR;
        const lx = cx + Math.cos(a) * (maxR + 22);
        const ly = cy + Math.sin(a) * (maxR + 22);
        return (
          <g key={m.label}>
            <line
              x1={cx}
              y1={cy}
              x2={x2}
              y2={y2}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeWidth="1"
            />
            <text
              x={lx}
              y={ly + 3}
              textAnchor="middle"
              className="fill-slate-600 dark:fill-slate-400 text-[10px] font-medium"
            >
              {m.label}
            </text>
          </g>
        );
      })}

      <polygon
        points={dataPoints}
        className="fill-teal-500/20 stroke-teal-600 dark:stroke-teal-400"
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {metrics.map((m, i) => {
        const a = angleFor(i);
        const f = Math.min(1, Math.max(0.06, m.value / 100));
        return (
          <circle
            key={m.label}
            cx={cx + Math.cos(a) * maxR * f}
            cy={cy + Math.sin(a) * maxR * f}
            r="3.2"
            className="fill-teal-600 dark:fill-teal-400"
          />
        );
      })}
    </svg>
  );
};

export const HorizontalBars: React.FC<{
  items: Array<{ label: string; value: number; subtitle?: string }>;
}> = ({ items }) => (
  <div className="space-y-3.5">
    {items.map((item) => (
      <div key={item.label}>
        <div className="flex items-baseline justify-between text-sm mb-1.5">
          <span className="font-medium text-slate-800 dark:text-slate-200">{item.label}</span>
          <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
            {item.subtitle ? `${item.subtitle} · ` : ''}
            {Math.round(item.value)}%
          </span>
        </div>
        <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, item.value))}%` }}
          />
        </div>
      </div>
    ))}
  </div>
);
