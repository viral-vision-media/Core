import React, { useEffect, useMemo, useRef, useState } from 'react';
import { playSfx } from '../utils/sfx';
import { CandlestickChart } from 'lucide-react';
import type { CoreData } from '../types/core';
import type { Candle, CandleRange, CandleResolution, CandleSeries } from '../utils/candles';
import {
  SERIES_META,
  SERIES_ORDER,
  buildCandles,
  formatSeriesValue,
  movingAverage,
  periodChange,
  periodHighLow,
  suggestedResolution,
} from '../utils/candles';

export interface CandleChartProps {
  data: CoreData;
  /** YYYY-MM-DD — the right edge of every range and the day the LIVE dot checks against. */
  todayKey: string;
  className?: string;
  /** Home-page variant: ~220px tall, no SMA overlay and no series chips. */
  compact?: boolean;
}

// ---- palette & layout (trading-app conventions: y labels on the right, volume along the bottom) ----
const UP_COLOR = '#10B981';
const DOWN_COLOR = '#F43F5E';
const SMA_COLOR = '#FBBF24';
const SMA_PERIOD = 7;
const FALLBACK_WIDTH = 640;
const PAD_LEFT = 8;
const PAD_RIGHT = 44;
const PAD_BOTTOM = 22;
const PAD_TOP = 10;
const VOLUME_RATIO = 0.22;
const MAX_BODY = 32;
const SINGLE_BODY = 28;
const TOOLTIP_WIDTH = 160;
/** Minimum horizontal distance between two x labels, in px. */
const MIN_LABEL_GAP = 48;

const RANGES: CandleRange[] = ['1M', '3M', '6M', '1Y', 'ALL'];
const RESOLUTIONS: Array<{ id: CandleResolution; label: string }> = [
  { id: 'D', label: 'Day' },
  { id: 'W', label: 'Week' },
  { id: 'M', label: 'Month' },
];

const r2 = (v: number) => Math.round(v * 100) / 100;

interface Plotted {
  candle: Candle;
  x: number;
  up: boolean;
  yOpen: number;
  yClose: number;
  yHigh: number;
  yLow: number;
}

interface Geometry {
  plotL: number;
  plotR: number;
  plotT: number;
  plotB: number;
  /** Display-space domain (after the series divisor). */
  lo: number;
  hi: number;
  ticks: Array<{ v: number; y: number }>;
  plotted: Plotted[];
  slot: number;
  bodyW: number;
  wickUp: string;
  wickDown: string;
  bodyUp: string;
  bodyDown: string;
  volUp: string;
  volDown: string;
  sma: string;
  xLabels: Array<{ x: number; text: string; anchor: 'start' | 'middle' | 'end' }>;
}

/**
 * Gridline step (1 / 2 / 2.5 / 5 × 10^n) chosen so about four labelled lines fit between `lo` and `hi`.
 * Steps finer than the series' display precision are skipped so a 0.5 or 2.5 tick never prints as "1" / "3".
 */
function tickStep(lo: number, hi: number, decimals: number): number {
  const minStep = Math.pow(10, -decimals);
  const raw = (hi - lo) / 4;
  if (!Number.isFinite(raw) || raw <= 0) return Math.max(1, minStep);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  let best = Math.max(minStep, mag);
  let bestScore = Infinity;
  for (const m of decimals >= 1 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10]) {
    const step = m * mag;
    if (step < minStep) continue;
    const count = Math.floor(hi / step + 1e-9) - Math.ceil(lo / step - 1e-9) + 1;
    const score = Math.abs(count - 4) + (count > 4 ? 0.25 : 0); // ties go to the cleaner, sparser axis
    if (score < bestScore) {
      best = step;
      bestScore = score;
    }
  }
  return best;
}

function computeGeometry(candles: Candle[], series: CandleSeries, width: number, height: number, compact: boolean): Geometry | null {
  const n = candles.length;
  if (n === 0) return null;
  const meta = SERIES_META[series];
  const div = meta.divisor;
  const plotL = PAD_LEFT;
  const plotR = Math.max(plotL + 10, width - PAD_RIGHT);
  const plotT = PAD_TOP;
  const plotB = Math.max(plotT + 10, height - PAD_BOTTOM);
  const plotW = plotR - plotL;
  const plotH = plotB - plotT;

  // Y domain in display units: [min low, max high], ≥ 1 unit wide, 6 % padding, never below zero,
  // and never above the series ceiling (percent series stay inside 0..100).
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of candles) {
    lo = Math.min(lo, c.low / div);
    hi = Math.max(hi, c.high / div);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0;
    hi = 1;
  }
  if (hi - lo < 1) {
    const mid = (hi + lo) / 2;
    lo = mid - 0.5;
    hi = mid + 0.5;
  }
  const padding = (hi - lo) * 0.06;
  lo = Math.max(0, lo - padding);
  hi += padding;
  if (meta.max !== undefined) hi = Math.min(meta.max, hi);
  if (hi - lo < 1e-9) hi = lo + 1;
  const y = (v: number) => plotB - ((v - lo) / (hi - lo)) * plotH;

  const ticks: Geometry['ticks'] = [];
  const step = tickStep(lo, hi, meta.decimals);
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) ticks.push({ v: r2(v), y: r2(y(v)) });

  // Slots: one per candle, bodies at 62 % of the slot (2px … 32px). A lone candle sits centred.
  const slot = plotW / n;
  const bodyW = n === 1 ? SINGLE_BODY : Math.min(MAX_BODY, Math.max(2, slot * 0.62));
  const half = bodyW / 2;

  let maxVol = 0;
  for (const c of candles) maxVol = Math.max(maxVol, Number.isFinite(c.volume) ? c.volume : 0);
  const volBase = plotB;
  const volMax = plotH * VOLUME_RATIO;

  let wickUp = '';
  let wickDown = '';
  let bodyUp = '';
  let bodyDown = '';
  let volUp = '';
  let volDown = '';
  const plotted: Plotted[] = [];
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const x = r2(plotL + (i + 0.5) * slot);
    const up = c.close >= c.open;
    const yOpen = r2(y(c.open / div));
    const yClose = r2(y(c.close / div));
    const yHigh = r2(y(c.high / div));
    const yLow = r2(y(c.low / div));
    const top = Math.min(yOpen, yClose);
    const bodyH = Math.max(1, Math.abs(yClose - yOpen));
    const volH = maxVol > 0 ? Math.max(1, ((Number.isFinite(c.volume) ? c.volume : 0) / maxVol) * volMax) : 0;
    plotted.push({ candle: c, x, up, yOpen, yClose, yHigh, yLow });
    const wick = `M${x} ${yHigh}L${x} ${yLow}`;
    const body = `M${r2(x - half)} ${r2(top)}h${r2(bodyW)}v${r2(bodyH)}h${r2(-bodyW)}Z`;
    const vol = volH > 0 ? `M${r2(x - half)} ${r2(volBase - volH)}h${r2(bodyW)}v${r2(volH)}h${r2(-bodyW)}Z` : '';
    if (up) {
      wickUp += wick;
      bodyUp += body;
      volUp += vol;
    } else {
      wickDown += wick;
      bodyDown += body;
      volDown += vol;
    }
  }

  // 7-period SMA over closes, broken wherever the average is not defined yet.
  let sma = '';
  if (!compact) {
    const ma = movingAverage(candles.map((c) => c.close / div), SMA_PERIOD);
    let pen = false;
    for (let i = 0; i < ma.length; i++) {
      const m = ma[i];
      if (m === null || !Number.isFinite(m)) {
        pen = false;
        continue;
      }
      sma += `${pen ? 'L' : 'M'}${plotted[i].x} ${r2(y(m))}`;
      pen = true;
    }
  }

  // At most ~7 x labels (every ceil(n/6)-th candle), thinned further when the slots are too narrow for
  // the text — newest first so the latest date is always readable.
  const labelStep = Math.max(1, Math.ceil(n / 6), Math.ceil(MIN_LABEL_GAP / slot));
  const xLabels: Geometry['xLabels'] = [];
  for (let i = n - 1; i >= 0; i -= labelStep) {
    const x = plotted[i].x;
    const anchor = x < plotL + 26 ? 'start' : x > plotR - 26 ? 'end' : 'middle';
    xLabels.push({ x, text: candles[i].label, anchor });
  }

  return { plotL, plotR, plotT, plotB, lo, hi, ticks, plotted, slot, bodyW, wickUp, wickDown, bodyUp, bodyDown, volUp, volDown, sma, xLabels };
}

/** Follows the element's real width so the SVG stays 1:1 with CSS pixels (crisp text at any size). */
function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.max(0, Math.round(el.clientWidth)));
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(() => update());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

const gridTextCls = 'fill-slate-400 dark:fill-slate-500';
const gridLineCls = 'stroke-slate-200 dark:stroke-slate-800';

/** Everything static in the plot. Memoised so crosshair moves never re-render the candles. */
const ChartLayer = React.memo(function ChartLayer({ g, decimals }: { g: Geometry; decimals: number }) {
  return (
    <g>
      {g.ticks.map((t, i) => (
        <g key={`t${i}`}>
          <line x1={g.plotL} x2={g.plotR} y1={t.y} y2={t.y} strokeWidth={1} shapeRendering="crispEdges" className={gridLineCls} />
          <text x={g.plotR + 8} y={t.y} dy="0.35em" fontSize={10} textAnchor="start" className={gridTextCls} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {t.v.toFixed(decimals)}
          </text>
        </g>
      ))}
      {g.xLabels.map((l, i) => (
        <text key={`x${i}`} x={l.x} y={g.plotB + 15} fontSize={10} textAnchor={l.anchor} className={gridTextCls}>
          {l.text}
        </text>
      ))}
      <path d={g.volUp} fill={UP_COLOR} fillOpacity={0.35} />
      <path d={g.volDown} fill={DOWN_COLOR} fillOpacity={0.35} />
      {g.sma && <path d={g.sma} fill="none" stroke={SMA_COLOR} strokeWidth={1.5} strokeDasharray="4 3" strokeLinecap="round" />}
      <path d={g.wickUp} stroke={UP_COLOR} strokeWidth={1.5} strokeLinecap="round" />
      <path d={g.wickDown} stroke={DOWN_COLOR} strokeWidth={1.5} strokeLinecap="round" />
      <path d={g.bodyUp} fill={UP_COLOR} />
      <path d={g.bodyDown} fill={DOWN_COLOR} />
    </g>
  );
});

const segBtn = (active: boolean) =>
  `rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
    active ? 'bg-teal-600 text-white dark:bg-teal-500' : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
  }`;

export const CandleChart: React.FC<CandleChartProps> = ({ data, todayKey, className = '', compact = false }) => {
  const [series, setSeries] = useState<CandleSeries>('score');
  const [range, setRange] = useState<CandleRange>('3M');
  const [resolution, setResolution] = useState<CandleResolution>(() => suggestedResolution('3M'));
  const [hover, setHover] = useState<number | null>(null);
  // v5.1 zoom & pan: `zoom` 1 = whole range, up to 12 = a few candles; `offset` = candles scrolled back in time.
  const [view, setView] = useState<{ zoom: number; offset: number }>({ zoom: 1, offset: 0 });
  const gesture = useRef<{ pinchDist: number | null; lastX: number | null; dragging: boolean }>({ pinchDist: null, lastX: null, dragging: false });
  const [wrapRef, measuredWidth] = useElementWidth<HTMLDivElement>();
  const svgRef = useRef<SVGSVGElement | null>(null);

  const height = compact ? 220 : 360;
  const width = measuredWidth || FALLBACK_WIDTH;
  const meta = SERIES_META[series];

  const allCandles = useMemo(() => buildCandles(data, series, resolution, range, todayKey), [data, series, resolution, range, todayKey]);
  const visibleCount = Math.max(1, Math.ceil(allCandles.length / Math.max(1, Math.min(12, view.zoom))));
  const maxOffset = Math.max(0, allCandles.length - visibleCount);
  const offset = Math.min(view.offset, maxOffset);
  const candles = useMemo(
    () => allCandles.slice(Math.max(0, allCandles.length - visibleCount - offset), allCandles.length - offset),
    [allCandles, visibleCount, offset]
  );
  const geometry = useMemo(() => computeGeometry(candles, series, width, height, compact), [candles, series, width, height, compact]);
  const change = useMemo(() => periodChange(candles), [candles]);
  const highLow = useMemo(() => periodHighLow(candles), [candles]);

  // Only computed while the visible range is empty: tells "nothing yet" apart from "nothing in this range".
  const hasOlderData = useMemo(
    () => (candles.length === 0 ? buildCandles(data, series, suggestedResolution('ALL'), 'ALL', todayKey).length > 0 : false),
    [candles.length, data, series, todayKey]
  );

  const pickRange = (r: CandleRange) => {
    setRange(r);
    setResolution(suggestedResolution(r));
    setHover(null);
    setView({ zoom: 1, offset: 0 });
  };
  const pickSeries = (s: CandleSeries) => {
    setSeries(s);
    setHover(null);
    setView({ zoom: 1, offset: 0 });
  };
  const pickResolution = (r: CandleResolution) => {
    setResolution(r);
    setHover(null);
    setView({ zoom: 1, offset: 0 });
  };
  const clampView = (zoom: number, off: number) => {
    const z = Math.max(1, Math.min(12, zoom));
    const count = Math.max(1, Math.ceil(allCandles.length / z));
    return { zoom: z, offset: Math.max(0, Math.min(allCandles.length - count, Math.round(off))) };
  };
  const zoomBy = (factor: number) => {
    playSfx('pop');
    setView((v) => clampView(v.zoom * factor, v.offset));
  };
  const panBy = (dxPixels: number) => {
    if (view.zoom <= 1 || !geometry) return;
    setView((v) => clampView(v.zoom, v.offset + dxPixels / geometry.slot));
  };
  // Mouse wheel zoom (needs a non-passive listener so the page does not scroll while zooming the chart).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || compact) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 40) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.18 : 1 / 1.18);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allCandles.length, compact]);

  const locate = (clientX: number): number | null => {
    const svg = svgRef.current;
    if (!svg || !geometry || geometry.plotted.length === 0) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const x = ((clientX - rect.left) / rect.width) * width;
    return Math.min(geometry.plotted.length - 1, Math.max(0, Math.floor((x - geometry.plotL) / geometry.slot)));
  };
  const onTouchStart = (e: React.TouchEvent<SVGSVGElement>) => {
    if (e.touches.length >= 2) {
      gesture.current.pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      setHover(null);
      return;
    }
    gesture.current.lastX = e.touches[0]?.clientX ?? null;
    if (view.zoom <= 1) setHover(locate(e.touches[0].clientX));
  };
  const onTouchMove = (e: React.TouchEvent<SVGSVGElement>) => {
    if (e.touches.length >= 2 && gesture.current.pinchDist) {
      const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      const ratio = dist / gesture.current.pinchDist;
      if (ratio > 1.06 || ratio < 0.94) {
        zoomBy(ratio);
        gesture.current.pinchDist = dist;
      }
      if (e.cancelable) e.preventDefault();
      return;
    }
    const x = e.touches[0]?.clientX;
    if (x !== undefined && gesture.current.lastX !== null && view.zoom > 1) {
      panBy(gesture.current.lastX - x);
      gesture.current.lastX = x;
    } else if (x !== undefined) {
      setHover(locate(x));
    }
  };
  const onTouchEnd = () => {
    gesture.current.pinchDist = null;
    gesture.current.lastX = null;
    setHover(null);
  };
  // Mouse: drag sideways to pan when zoomed, otherwise hover for the crosshair.
  const onMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (view.zoom > 1) {
      gesture.current.dragging = true;
      gesture.current.lastX = e.clientX;
    }
  };
  const onMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (gesture.current.dragging && gesture.current.lastX !== null) {
      panBy(gesture.current.lastX - e.clientX);
      gesture.current.lastX = e.clientX;
      return;
    }
    setHover(locate(e.clientX));
  };
  const onMouseUp = () => {
    gesture.current.dragging = false;
    gesture.current.lastX = null;
  };
  const clearHover = () => setHover(null);

  const active = hover !== null && geometry && hover < geometry.plotted.length ? geometry.plotted[hover] : null;
  const last = candles.length > 0 ? candles[candles.length - 1] : null;
  const live = Boolean(last && last.sampled && last.endKey === todayKey);
  const tooltipLeft = active ? Math.min(Math.max(active.x, TOOLTIP_WIDTH / 2 + 4), Math.max(TOOLTIP_WIDTH / 2 + 4, width - TOOLTIP_WIDTH / 2 - 4)) : 0;
  const activeIsMultiDay = Boolean(active && active.candle.startKey !== active.candle.endKey);

  return (
    <div className={`w-full rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#121820] ${className}`}>
      {/* header strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-500/15 dark:text-teal-300">
            <CandlestickChart className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{meta.label}</div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {last ? formatSeriesValue(last.close, series) : '—'}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">{meta.unit}</span>
            </div>
          </div>
        </div>

        {change && (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
              change.abs === 0
                ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                : change.up
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
            }`}
          >
            {change.abs === 0 ? '' : change.up ? '▲' : '▼'} {change.up ? '+' : '-'}
            {formatSeriesValue(Math.abs(change.abs), series)} {meta.unit} ({change.pct.toFixed(1)}%)
          </span>
        )}

        <div className="ml-auto flex items-center gap-3 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
          {highLow && (
            <>
              <span>
                H <span className="font-semibold text-slate-900 dark:text-white">{formatSeriesValue(highLow.high, series)}</span>
              </span>
              <span>
                L <span className="font-semibold text-slate-900 dark:text-white">{formatSeriesValue(highLow.low, series)}</span>
              </span>
            </>
          )}
          {live && (
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-500/10 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-teal-600 dark:text-teal-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-teal-500" />
              LIVE
            </span>
          )}
        </div>
      </div>

      {candles.length === 0 ? (
        /* empty state */
        <div
          className="mt-3 flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-200 px-4 text-center dark:border-slate-800"
          style={{ height }}
        >
          <svg viewBox="0 0 200 48" className="h-12 w-44" aria-hidden="true">
            <line x1="4" y1="34" x2="196" y2="34" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 5" className="stroke-slate-300 dark:stroke-slate-700" />
            <rect x="146" y="22" width="9" height="12" rx="2" className="fill-slate-200 dark:fill-slate-800" />
            <rect x="162" y="16" width="9" height="18" rx="2" className="fill-slate-200 dark:fill-slate-800" />
            <rect x="178" y="10" width="9" height="24" rx="2" className="fill-teal-500/40" />
          </svg>
          {!compact && candles.length > 0 && (
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-slate-700 dark:text-slate-200">How to read it:</span> each candle is one {resolution === 'D' ? 'day' : resolution === 'W' ? 'week' : 'month'}.
              <span className="font-semibold text-emerald-600 dark:text-emerald-400"> Green</span> means it ended better than it started;
              <span className="font-semibold text-rose-600 dark:text-rose-400"> red</span> means it ended lower. The thin line is your best and worst moment; the bar below is how much you logged.
              Tap a candle for exact numbers · pinch, scroll or use + / − to zoom · drag to move back in time.
            </p>
          )}
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              {hasOlderData ? 'Nothing logged in this range' : 'Your first candle appears after you log something today'}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {hasOlderData ? 'Widen the range to see your earlier candles.' : 'Log a habit, water, a focus session or a workout — the chart starts with your first entry.'}
            </p>
          </div>
          {hasOlderData && (
            <button type="button" onClick={() => pickRange('ALL')} className={segBtn(true)}>
              Show all history
            </button>
          )}
        </div>
      ) : (
        <>
          {/* controls */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Range" className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900/60">
              {RANGES.map((r) => (
                <button key={r} type="button" onClick={() => pickRange(r)} aria-pressed={range === r} className={segBtn(range === r)}>
                  {r}
                </button>
              ))}
            </div>
            <div role="group" aria-label="Resolution" className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-900/60">
              {RESOLUTIONS.map((r) => (
                <button key={r.id} type="button" onClick={() => pickResolution(r.id)} aria-pressed={resolution === r.id} className={segBtn(resolution === r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            {!compact && (
              <div className="no-scrollbar -mx-1 flex w-full gap-1.5 overflow-x-auto px-1 py-0.5">
                {SERIES_ORDER.map((s) => {
                  const activeSeries = s === series;
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => pickSeries(s)}
                      aria-pressed={activeSeries}
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        activeSeries
                          ? 'border-teal-500 bg-teal-50 text-teal-700 dark:border-teal-400 dark:bg-teal-500/15 dark:text-teal-300'
                          : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-white'
                      }`}
                    >
                      {SERIES_META[s].short}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* chart */}
          <div ref={wrapRef} className="relative mt-2 w-full">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${width} ${height}`}
              style={{ height }}
              className="block w-full cursor-crosshair select-none touch-pan-y"
              role="img"
              aria-label={`${meta.label} candlestick chart, ${candles.length} ${resolution === 'D' ? 'days' : resolution === 'W' ? 'weeks' : 'months'}`}
              onMouseMove={onMouseMove}
              onMouseDown={onMouseDown}
              onMouseUp={onMouseUp}
              onMouseLeave={() => {
                onMouseUp();
                clearHover();
              }}
              onTouchStart={onTouchStart}
              onTouchMove={onTouchMove}
              onTouchEnd={onTouchEnd}
              onTouchCancel={onTouchEnd}
            >
              {geometry && <ChartLayer g={geometry} decimals={meta.decimals} />}
              {active && geometry && (
                <g pointerEvents="none">
                  <rect x={r2(active.x - geometry.slot / 2)} y={geometry.plotT} width={r2(geometry.slot)} height={r2(geometry.plotB - geometry.plotT)} className="fill-slate-500/5" />
                  <line x1={active.x} x2={active.x} y1={geometry.plotT} y2={geometry.plotB} strokeDasharray="3 3" className="stroke-slate-400 dark:stroke-slate-500" />
                  <line x1={geometry.plotL} x2={geometry.plotR} y1={active.yClose} y2={active.yClose} strokeDasharray="3 3" className="stroke-slate-400/70 dark:stroke-slate-500/70" />
                  <rect x={geometry.plotR + 2} y={r2(active.yClose - 8)} width={40} height={16} rx={4} className="fill-slate-800 dark:fill-slate-600" />
                  <text x={geometry.plotR + 22} y={active.yClose} dy="0.35em" fontSize={10} fontWeight={600} textAnchor="middle" className="fill-white" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {formatSeriesValue(active.candle.close, series)}
                  </text>
                </g>
              )}
            </svg>
            {active && (
              <div
                className="pointer-events-none absolute top-1 z-10 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[11px] shadow-md backdrop-blur dark:border-slate-700 dark:bg-[#1a222c]/95"
                style={{ left: tooltipLeft, width: TOOLTIP_WIDTH, transform: 'translateX(-50%)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">{active.candle.label}</span>
                  <span className={`font-semibold ${active.up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {active.up ? '▲' : '▼'}
                  </span>
                </div>
                {activeIsMultiDay && <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{active.candle.startKey} → {active.candle.endKey}</div>}
                <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
                  {(['open', 'high', 'low', 'close'] as const).map((k) => (
                    <React.Fragment key={k}>
                      <dt className="text-slate-500 dark:text-slate-400">{k === 'open' ? 'O' : k === 'high' ? 'H' : k === 'low' ? 'L' : 'C'}</dt>
                      <dd className="text-right font-semibold text-slate-900 dark:text-white">
                        {formatSeriesValue(active.candle[k], series)} {meta.unit}
                      </dd>
                    </React.Fragment>
                  ))}
                  <dt className="text-slate-500 dark:text-slate-400">Vol</dt>
                  <dd className="text-right font-semibold text-slate-900 dark:text-white">{Math.round(active.candle.volume)}</dd>
                </dl>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default CandleChart;
