import React, { useMemo, useState } from 'react';
import { AlertTriangle, CalendarCheck2, Edit3, Pill, Play, Plus, Sparkles, Stethoscope, Trash2, X } from 'lucide-react';
import type { CoreData, FoodTiming, Medicine } from '../types/core';
import { aiRequest } from '../services/ai';
import { adherence, adherenceLabel, dueWindow, foodRuleLabel, medicineStreak, medicinesToText, normalizeHhmmList, stockDaysLeft } from '../utils/medicines';
import { formatHHMM12h, formatTime12h, toDateKey } from '../utils/date';
import { wall } from '../utils/clock';
import { speakCoachSpeech } from '../utils/audio';
const ShoppingCard = React.lazy(() => import('../components/v3/ShoppingCard').then((m) => ({ default: m.ShoppingCard })));

const WEEKDAY_OPTIONS = [
  { d: 0, l: 'রবি' },
  { d: 1, l: 'সোম' },
  { d: 2, l: 'মঙ্গল' },
  { d: 3, l: 'বুধ' },
  { d: 4, l: 'বৃহস্পতি' },
  { d: 5, l: 'শুক্র' },
  { d: 6, l: 'শনি' },
];

const FOOD_OPTIONS: Array<{ id: FoodTiming; label: string }> = [
  { id: 'before', label: 'Before food' },
  { id: 'after', label: 'After food' },
  { id: 'with', label: 'With food' },
  { id: 'any', label: 'Any time' },
];

interface MedicinesPageProps {
  data: CoreData;
  onAdd: (med: Omit<Medicine, 'id' | 'createdAt'>) => string;
  onUpdate: (id: string, patch: Partial<Medicine>) => void;
  onDelete: (id: string) => void;
  onLogDose: (dateKey: string, medicineId: string, time: string, status: 'taken' | 'skipped') => void;
  onNavigate: (tab: string) => void;
  /** v3: shopping list (refills land here automatically) */
  onAddShopping?: (item: string) => void;
  onRemoveShopping?: (item: string) => void;
  onClearShopping?: () => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

interface FormState {
  name: string;
  dose: string;
  purpose: string;
  timesText: string;
  foodTiming: FoodTiming;
  foodOffset: string;
  weekdays: number[];
  stock: string;
  notes: string;
}

const emptyForm: FormState = { name: '', dose: '1 tablet', purpose: '', timesText: '08:00, 20:00', foodTiming: 'after', foodOffset: '30', weekdays: [], stock: '', notes: '' };

interface Analysis {
  summary: string;
  insights: string[];
  warnings: string[];
  scheduleTips: string[];
  disclaimer: string;
}

export const MedicinesPage: React.FC<MedicinesPageProps> = ({ data, onAdd, onUpdate, onDelete, onLogDose, onNavigate, onAddShopping, onRemoveShopping, onClearShopping, onToast }) => {
  const now = wall();
  const today = toDateKey(now);
  const medicines = data.medicines || [];
  const logs = data.medicationLogs || {};
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Medicine | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');

  const todayDoses = useMemo(() => {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    return medicines
      .flatMap((m) => normalizeHhmmList(m.times).map((t) => ({ med: m, time: t, key: `${m.id}@${t}`, status: logs[today]?.[`${m.id}@${t}`], passed: t < `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` })))
      .filter((d) => {
        const m = d.med;
        if (!m.enabled) return false;
        if (m.startDate && today < m.startDate) return false;
        if (m.endDate && today > m.endDate) return false;
        if (m.weekdays && m.weekdays.length && m.weekdays.length < 7 && !m.weekdays.includes(now.getDay())) return false;
        return true;
      })
      .sort((a, b) => a.time.localeCompare(b.time));
  }, [medicines, logs, today, now]);

  const adh = useMemo(() => adherence(medicines, logs, today, 7, now), [medicines, logs, today, now]);
  const takenCount = todayDoses.filter((d) => d.status === 'taken').length;
  const { next } = dueWindow(
    todayDoses.map((d) => ({ medicine: d.med, time: d.time, key: d.key, status: d.status, minutesUntil: 0, foodLabel: foodRuleLabel(d.med), passed: d.passed })),
    0
  );
  void next;

  const openNew = () => {
    setEditing(null);
    setForm(emptyForm);
    setShowForm(true);
  };
  const openEdit = (m: Medicine) => {
    setEditing(m);
    setForm({
      name: m.name,
      dose: m.dose,
      purpose: m.purpose || '',
      timesText: m.times.join(', '),
      foodTiming: m.foodTiming || 'any',
      foodOffset: String(m.foodOffsetMinutes ?? 30),
      weekdays: m.weekdays || [],
      stock: m.stock !== undefined ? String(m.stock) : '',
      notes: m.notes || '',
    });
    setShowForm(true);
  };

  const save = () => {
    const times = normalizeHhmmList(form.timesText.split(/[,\s]+/));
    if (!form.name.trim() || !times.length) return;
    const payload = {
      name: form.name.trim(),
      dose: form.dose.trim() || '1 dose',
      purpose: form.purpose.trim() || undefined,
      times,
      foodTiming: form.foodTiming,
      foodOffsetMinutes: Math.max(0, Math.round(Number(form.foodOffset) || 0)),
      weekdays: form.weekdays.length && form.weekdays.length < 7 ? [...form.weekdays] : undefined,
      stock: form.stock.trim() ? Math.max(0, Number(form.stock) || 0) : undefined,
      stockPerDose: editing?.stockPerDose || 1,
      notes: form.notes.trim() || undefined,
      startDate: editing?.startDate || today,
      endDate: editing?.endDate,
      enabled: true,
    };
    if (editing) onUpdate(editing.id, payload);
    else onAdd(payload);
    setShowForm(false);
    setEditing(null);
  };

  const runAnalysis = async () => {
    setAnalysing(true);
    setAnalysisError('');
    try {
      const res = await aiRequest<Analysis>('/api/medicine/analyze', {
        medicines: medicines.map((m) => `${m.name} — ${m.dose}, ${m.times.map(formatHHMM12h).join(' + ')}, ${foodRuleLabel(m)}, days: ${m.weekdays?.length ? m.weekdays.map((d) => WEEKDAY_OPTIONS.find((w) => w.d === d)?.l).join('/') : 'every day'}${m.purpose ? `, for: ${m.purpose}` : ''}${m.notes ? `, notes: ${m.notes}` : ''}`).join('\n'),
        adherence: `7-day adherence ${adherenceLabel(adh)} (${adh.taken} taken, ${adh.skipped} skipped, ${adh.missed} missed). ${medicines.map((m) => `${m.name}: ${medicineStreak(m, logs, today)}-day streak`).join('; ')}`,
      });
      setAnalysis(res);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'AI analysis unavailable.');
    } finally {
      setAnalysing(false);
    }
  };

  const inputCls = 'w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-sm';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400">Medicine &amp; supplement schedule</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">Medicines</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">Which medicine, which time, how much per day, before or after food — with reminders that keep working while the phone is off.</p>
        </div>
        <div className="flex flex-wrap gap-2 self-start">
          <button type="button" onClick={openNew} className="h-10 px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-95 transition">
            <Plus className="w-3.5 h-3.5" /> Add medicine
          </button>
          <button type="button" disabled={analysing || !medicines.length} onClick={runAnalysis} className="h-10 px-3.5 rounded-xl border border-teal-500/50 text-teal-700 dark:text-teal-300 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 active:scale-95 transition">
            <Sparkles className="w-3.5 h-3.5" /> {analysing ? 'Analysing…' : 'AI analysis'}
          </button>
        </div>
      </div>

      {/* Today's doses */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
            <Pill className="w-4 h-4 text-teal-500" /> Today&apos;s doses
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">{takenCount}/{todayDoses.length} taken · {formatTime12h(now)}</span>
        </div>
        {medicines.length === 0 || todayDoses.length === 0 ? (
          <div className="text-center py-8 space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">{medicines.length === 0 ? 'No medicines yet. Add one and Core reminds you at every dose — with the before / after food rule.' : 'Nothing scheduled for today (weekday or date rule).'}</p>
            {medicines.length === 0 && (
              <button type="button" onClick={openNew} className="px-4 h-9 rounded-xl bg-teal-600 text-white text-xs font-semibold">Add your first medicine</button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {todayDoses.map((d) => (
              <li key={d.key} className="py-3 flex items-center gap-3">
                <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${d.status === 'taken' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : d.status === 'skipped' ? 'bg-slate-200 dark:bg-slate-800 text-slate-500' : 'bg-teal-500/10 text-teal-600 dark:text-teal-300'}`}>
                  {d.status === 'taken' ? <CalendarCheck2 className="w-4 h-4" /> : <Pill className="w-4 h-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {d.med.name} <span className="text-slate-400 font-normal">· {d.med.dose}</span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {formatHHMM12h(d.time)} · {foodRuleLabel(d.med)} · {d.status === 'taken' ? 'taken' : d.status === 'skipped' ? 'skipped' : d.passed ? 'passed — log it' : 'upcoming'}
                  </p>
                </div>
                {d.status ? (
                  <button type="button" onClick={() => onLogDose(today, d.med.id, d.time, 'taken')} className="text-[11px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500">Undo</button>
                ) : (
                  <div className="flex gap-1.5 shrink-0">
                    <button type="button" onClick={() => { onLogDose(today, d.med.id, d.time, 'taken'); void speakCoachSpeech(`Logged ${d.med.name}. Good, stay consistent.`, data.settings, undefined, { isCue: true }); }} className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold active:scale-95 transition">Taken</button>
                    <button type="button" onClick={() => onLogDose(today, d.med.id, d.time, 'skipped')} className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] text-slate-500">Skip</button>
                  </div>
                )}
                <button type="button" onClick={() => openEdit(d.med)} aria-label={`Edit ${d.med.name}`} className="p-1.5 text-slate-400 hover:text-teal-600">
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label="7-day adherence" value={adherenceLabel(adh)} />
          <Stat label="Taken (7d)" value={String(adh.taken)} />
          <Stat label="Missed (7d)" value={String(adh.missed)} accent={adh.missed > 0} />
        </div>
      </section>

      {/* Schedule */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Schedule</h2>
        {medicines.length === 0 ? <p className="text-sm text-slate-500 dark:text-slate-400">Your schedule will appear here.</p> : (
          <ul className="space-y-3">
            {medicines.map((m) => {
              const days = stockDaysLeft(m);
              const streak = medicineStreak(m, logs, today);
              return (
                <li key={m.id} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B] space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                        {m.name}
                        {!m.enabled && <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-500">paused</span>}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {m.dose} · {m.times.map(formatHHMM12h).join(' + ')} · {foodRuleLabel(m)}
                        {m.weekdays && m.weekdays.length && m.weekdays.length < 7 ? ` · ${m.weekdays.map((d) => WEEKDAY_OPTIONS.find((w) => w.d === d)?.l).join(' ')}` : ' · every day'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" onClick={() => onUpdate(m.id, { enabled: !m.enabled })} className="px-2 py-1 rounded-lg text-[11px] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">{m.enabled ? 'Pause' : 'Resume'}</button>
                      <button type="button" onClick={() => openEdit(m)} aria-label={`Edit ${m.name}`} className="p-1.5 text-slate-400 hover:text-teal-600"><Edit3 className="w-3.5 h-3.5" /></button>
                      <button type="button" onClick={() => onDelete(m.id)} aria-label={`Delete ${m.name}`} className="p-1.5 text-slate-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    <span className="px-2 py-0.5 rounded-full bg-teal-50 dark:bg-teal-500/10 text-teal-700 dark:text-teal-300">{streak}-day streak</span>
                    {days !== null && (
                      <span className={`px-2 py-0.5 rounded-full ${days <= 7 ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                        {m.stock} left · ~{days} days
                      </span>
                    )}
                    {days !== null && days <= 7 && (
                      <button type="button" onClick={() => openEdit(m)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3 h-3" /> Refill soon
                      </button>
                    )}
                  </div>
                  {m.notes && <p className="text-[11px] text-slate-400">{m.notes}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* v3: shopping list — low stock is added here automatically */}
      {onAddShopping && onRemoveShopping && onClearShopping && (
        <React.Suspense fallback={null}>
          <ShoppingCard items={data.shopping || []} onAdd={onAddShopping} onRemove={onRemoveShopping} onClear={() => { onClearShopping(); onToast?.('Shopping list cleared'); }} />
        </React.Suspense>
      )}

      {/* AI analysis */}
      <section className="rounded-3xl bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Stethoscope className="w-4 h-4 text-teal-500" /> AI schedule analysis
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Timing, food rules, common interactions and adherence patterns — general education, not medical advice.</p>
          </div>
          <button type="button" onClick={runAnalysis} disabled={analysing || !medicines.length} className="h-9 px-3 rounded-xl bg-teal-600 text-white text-xs font-semibold disabled:opacity-50 active:scale-95 transition inline-flex items-center gap-1.5 shrink-0">
            <Play className="w-3 h-3" /> {analysis ? 'Re-run' : 'Analyse'}
          </button>
        </div>
        {analysisError && <p className="text-xs text-rose-600 dark:text-rose-400">{analysisError}</p>}
        {analysing && <p className="text-xs text-slate-500">Coach is reading your whole schedule…</p>}
        {analysis && !analysing && (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-100">{analysis.summary}</p>
            {analysis.warnings.length > 0 && (
              <div className="rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-3 space-y-1">
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">Worth checking</p>
                {analysis.warnings.map((w, i) => <p key={i} className="text-xs text-amber-800 dark:text-amber-200">• {w}</p>)}
              </div>
            )}
            <div className="space-y-1.5">
              {analysis.insights.map((s, i) => <p key={i} className="text-xs text-slate-600 dark:text-slate-300 flex gap-2"><span className="text-teal-500">•</span><span>{s}</span></p>)}
            </div>
            <div className="rounded-2xl bg-teal-50 dark:bg-teal-500/10 p-3 space-y-1">
              <p className="text-xs font-semibold text-teal-800 dark:text-teal-200">Timing tips</p>
              {analysis.scheduleTips.map((s, i) => <p key={i} className="text-xs text-teal-800 dark:text-teal-200">• {s}</p>)}
            </div>
            <p className="text-[11px] text-slate-400">{analysis.disclaimer}</p>
          </div>
        )}
        {!analysis && !analysing && !analysisError && <p className="text-sm text-slate-500 dark:text-slate-400">Tap “Analyse” and the coach reads every medicine, dose time and food rule together — then tells you what to ask your doctor or pharmacist.</p>}
      </section>

      {/* Form modal */}
      {showForm && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={editing ? 'Edit medicine' : 'Add medicine'}>
          <div className="w-full sm:max-w-lg bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-3 animate-slide-up max-h-[92vh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{editing ? `Edit ${editing.name}` : 'Add medicine'}</h3>
              <button type="button" onClick={() => setShowForm(false)} aria-label="Close" className="p-1 text-slate-400"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block"><span className="text-xs text-slate-500 dark:text-slate-400">Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Vitamin D3" className={inputCls} /></label>
              <label className="block"><span className="text-xs text-slate-500 dark:text-slate-400">Dose per time</span><input value={form.dose} onChange={(e) => setForm({ ...form, dose: e.target.value })} placeholder="1 tablet (1000 IU)" className={inputCls} /></label>
            </div>
            <label className="block"><span className="text-xs text-slate-500 dark:text-slate-400">Dose times (24h, comma separated)</span><input value={form.timesText} onChange={(e) => setForm({ ...form, timesText: e.target.value })} placeholder="08:00, 20:00" className={inputCls} /></label>
            <label className="block"><span className="text-xs text-slate-500 dark:text-slate-400">What it&apos;s for (shown to the AI)</span><input value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} placeholder="bones / immunity / prescribed by Dr. …" className={inputCls} /></label>
            <div className="grid grid-cols-3 gap-2">
              {FOOD_OPTIONS.map((o) => (
                <button key={o.id} type="button" onClick={() => setForm({ ...form, foodTiming: o.id })} className={`p-2.5 rounded-xl border text-xs font-medium transition ${form.foodTiming === o.id ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500 text-teal-900 dark:text-teal-200' : 'bg-slate-50 dark:bg-[#0D131B] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`}>{o.label}</button>
              ))}
            </div>
            <label className="block"><span className="text-xs text-slate-500 dark:text-slate-400">{form.foodTiming === 'before' ? 'Minutes before food' : form.foodTiming === 'after' ? 'Minutes after food' : 'Offset (unused)'}</span><input type="number" min={0} max={180} value={form.foodOffset} onChange={(e) => setForm({ ...form, foodOffset: e.target.value })} className={inputCls} /></label>
            <div>
              <span className="text-xs text-slate-500 dark:text-slate-400">Days of the week (none = every day)</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {WEEKDAY_OPTIONS.map((w) => {
                  const on = form.weekdays.includes(w.d);
                  return (
                    <button key={w.d} type="button" onClick={() => setForm({ ...form, weekdays: on ? form.weekdays.filter((x) => x !== w.d) : [...form.weekdays, w.d] })} className={`font-bn px-2.5 py-1 rounded-lg text-[11px] font-medium border ${on ? 'bg-teal-500 text-white border-teal-500' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>{w.l}</button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block"><span className="text-xs text-slate-500 dark:text-slate-400">Units in pack (optional)</span><input type="number" min={0} value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} placeholder="30" className={inputCls} /></label>
              <label className="block"><span className="text-xs text-slate-500 dark:text-slate-400">Notes</span><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="with warm water" className={inputCls} /></label>
            </div>
            <button type="button" onClick={save} disabled={!form.name.trim() || !normalizeHhmmList(form.timesText.split(/[,\s]+/)).length} className="w-full h-11 rounded-xl bg-teal-600 text-white text-xs font-semibold disabled:opacity-40 active:scale-[0.99] transition">
              {editing ? 'Save changes' : 'Add to schedule'}
            </button>
            <p className="text-[11px] text-slate-400">Reminders are created for every dose time and respect the weekday rule. AI analysis is education — confirm changes with your doctor.</p>
          </div>
        </div>
      )}
    </div>
  );
};

const Stat: React.FC<{ label: string; value: string; accent?: boolean }> = ({ label, value, accent }) => (
  <div className="rounded-xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 py-2.5">
    <p className={`text-lg font-bold tabular-nums ${accent ? 'text-rose-600 dark:text-rose-300' : 'text-slate-900 dark:text-white'}`}>{value}</p>
    <p className="text-[10px] text-slate-500 dark:text-slate-400">{label}</p>
  </div>
);
