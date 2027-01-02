import { AiHealthChip } from '../components/v9/AiHealthChip';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { TypedText } from '../components/v4/TypedText';
import {
  CheckSquare,
  ImagePlus,
  MessageSquareText,
  Mic,
  MicOff,
  Pause,
  Radio,
  RefreshCw,
  Send,
  Square,
  Undo2,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { WeatherState } from '../hooks/useWeather';
import { CoreData, AgentMemoryCategory, AgentMemoryEntry, TTSEngine, UserSettings, VoiceName } from '../types/core';
import { COACH_VOICES, isSpeechifyVoice, voiceById } from '../services/voices';
import { cleanSpeechText } from '../utils/voiceText';
import { hasGeminiLive } from '../services/ai';
import { configuredProfileCount, hasAnyProvider } from '../services/aiProfiles';
import { STT_LANGUAGES } from '../utils/speech';
import { AgentMemoryPanel } from '../components/v3/AgentMemoryPanel';
import { useCoach, type ChatMessage, type ToolOutcome } from '../coach/CoachProvider';

export type { ChatMessage, ToolOutcome } from '../coach/CoachProvider';
export type AgentAction = { name: string; args: Record<string, unknown> };

/** v5.4 captions: words already spoken in normal ink, the current word highlighted, the rest dimmed. */
const CaptionedText: React.FC<{ text: string; spokenIndex: number }> = ({ text, spokenIndex }) => {
  const words = useMemo(() => cleanSpeechText(text).split(' '), [text]);
  return (
    <p className="leading-relaxed">
      {words.map((w, i) => (
        <span key={i} className={`transition-colors duration-150 ${i < spokenIndex ? 'text-slate-800 dark:text-slate-100' : i === spokenIndex ? 'text-teal-700 dark:text-teal-300 font-semibold' : 'text-slate-400 dark:text-slate-500'}`}>
          {w}{' '}
        </span>
      ))}
    </p>
  );
};

const QUICK_PROMPTS = [
  "What's left on my list today?",
  'Compare my push-ups today vs 10 days ago',
  'Did I brush teeth, wash face & check shampoo?',
  'Give me a weather & time action plan',
  'Help me get out of bed right now',
  'Log raw garlic & fresh ginger',
  'Break my goal into tasks',
  'Plan my day',
];

interface AgentViewProps {
  data: CoreData;
  weather: WeatherState;
  onChangeVoice: (voice: VoiceName) => void;
  onUpdateSettings?: (patch: Partial<UserSettings>) => void;
  onToggleAutoSpeak: () => void;
  onToggleTalkative?: () => void;
  /** v2: open the "What are you doing right now?" check-in card. */
  onOpenCheckIn?: (prompt?: string) => void;
  /** v3: "what the coach knows" panel + photo feedback */
  onRemember?: (fact: string, category: AgentMemoryCategory, source: AgentMemoryEntry['source']) => void;
  onForget?: (id: string) => void;
  onToast?: (text: string, kind?: 'info' | 'success' | 'warn') => void;
}

/** v5.4: the coach voice catalog (services/voices.ts) — measured deep Speechify voices, Gemini as backup. */
const VOICES: Array<{ id: VoiceName; label: string; style: string }> = COACH_VOICES.map((v) => ({ id: v.id, label: v.label, style: v.style }));

/** One tool line: a tick for what really happened, a warning for what did not. */
const OutcomeLine: React.FC<{ o: ToolOutcome }> = ({ o }) => {
  if (o.output) return <div className="text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">{o.output}</div>;
  if (o.error === 'pending_confirmation') return <div className="text-amber-700 dark:text-amber-300">⏳ {o.label}</div>;
  if (!o.ok) return <div className="text-rose-700 dark:text-rose-300">⚠ {o.label}{o.candidates?.length ? <span className="block text-rose-600/80 dark:text-rose-300/80">Which one: {o.candidates.join(' · ')}?</span> : null}</div>;
  return <div className="text-teal-700 dark:text-teal-300">✓ {o.label}</div>;
};

/**
 * The Coach page. v6: a pure view over the always-on <CoachProvider> — the conversation, Live
 * session and Voice Talk live at the app root, so leaving this page never ends them.
 */
export const AgentView: React.FC<AgentViewProps> = ({ data, onChangeVoice, onUpdateSettings, onToggleAutoSpeak, onToggleTalkative, onOpenCheckIn, onRemember, onForget }) => {
  const coach = useCoach();
  const {
    messages, input, setInput, sendMessage, textThinking, errorMsg, clearError, photo, setPhoto, pickPhoto,
    liveStatus, isLive, liveMicLevel, liveUserText, liveModelText, liveError, liveMicMuted, liveBusy, reconnectAttempt,
    startLive, stopLive, toggleLive, toggleMute, setMicMuted, interrupt,
    voiceTalk, voiceTalkError, heardText, talkMicLevel, toggleVoiceTalk, tapToTalk, bargeIn,
    speakingId, spokenIndex, backupVoice, speakReply, stopAISpeech,
    mode, switchMode, actionLog, pendingConfirmation, confirmPending, cancelPending, undoLast, clearActionLog,
    settings, localVoices,
  } = coach;

  const photoInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const talkative = settings.talkativeCoach ?? true;
  const ttsEngine: TTSEngine = settings.ttsEngine || 'gemini';
  const captionsOn = settings.coachCaptions !== false;
  const selectedVoice = voiceById(settings.voiceName);
  const liveAvailable = hasGeminiLive();

  // v4: scroll the conversation list itself (not the page) and keep it pinned to the newest line
  // while a reply types out — unless the user scrolled up to read.
  useEffect(() => {
    stickRef.current = true;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const target = el.firstElementChild as Element | null;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(target);
    return () => ro.disconnect();
  }, []);
  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
  };

  const orbLabel =
    voiceTalk
      ? 'Voice Talk — listening, speak naturally'
      : bargeIn
      ? 'Speaking — talk to interrupt'
      : liveStatus === 'reconnecting'
      ? `Live connection dropped — reconnecting (try ${reconnectAttempt})…`
      : liveStatus === 'connecting'
      ? 'Connecting live Gemini voice…'
      : liveBusy
      ? 'Coach is doing it — updating your app…'
      : liveStatus === 'speaking'
      ? 'Speaking — talk anytime to interrupt'
      : liveStatus === 'listening'
      ? liveMicMuted
        ? 'Live mic paused — unmute to talk'
        : 'Live mic active — speak naturally'
      : textThinking
      ? 'Coach thinking…'
      : speakingId
      ? 'Speaking reply…'
      : liveAvailable
      ? 'Tap orb for Live Call (Gemini real-time voice with tools)'
      : 'Voice Talk works on any provider — add a Gemini key or run the Core server for Live Call';
  const selectedVoiceSpec = voiceById(settings.voiceName);
  const lastUndoable = [...actionLog].reverse().find((e) => e.ok && e.undoId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono text-teal-600 dark:text-teal-400 inline-flex flex-wrap items-center gap-2">
            <span>Multi-provider agent · {configuredProfileCount()} API profile{configuredProfileCount() === 1 ? '' : 's'}</span>
            <AiHealthChip />
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI Voice Coach
          </h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Talks, acts and rotates between your AI providers automatically. Live Call and Voice Talk keep running while you browse other pages — a mini voice bar follows you.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 items-center self-start shrink-0">
          {onUpdateSettings && (
            <select
              value={ttsEngine}
              onChange={(e) => onUpdateSettings({ ttsEngine: e.target.value as TTSEngine })}
              aria-label="Voice TTS Engine"
              className="h-10 px-3 rounded-xl border border-teal-500/40 bg-teal-50/70 dark:bg-teal-950/30 text-xs font-semibold text-teal-900 dark:text-teal-200"
            >
              <option value="gemini">AI Voice ({selectedVoiceSpec.label.split(' · ')[0]})</option>
              <option value="hybrid">Hybrid (Device Cues + AI Voice)</option>
              <option value="local">Device Voice (Phone Offline)</option>
            </select>
          )}

          {ttsEngine === 'local' && onUpdateSettings && localVoices.length > 0 ? (
            <select
              value={settings.localVoiceURI || ''}
              onChange={(e) => onUpdateSettings({ localVoiceURI: e.target.value })}
              aria-label="Phone male voice"
              className="h-10 px-3 max-w-[210px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium"
            >
              <option value="">Auto Best Male Voice ({localVoices[0]?.name.slice(0, 18)})</option>
              {localVoices.map((lv) => (
                <option key={lv.voiceURI} value={lv.voiceURI}>
                  {lv.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={settings.voiceName}
              onChange={(e) => onChangeVoice(e.target.value as VoiceName)}
              aria-label="Coach male voice"
              className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820] text-xs font-medium"
            >
              <optgroup label="Deep coach voice (Speechify)">
                {VOICES.filter((v) => isSpeechifyVoice(v.id)).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Backup voice (Gemini)">
                {VOICES.filter((v) => !isSpeechifyVoice(v.id)).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </optgroup>
            </select>
          )}

          {onToggleTalkative && (
            <button
              type="button"
              onClick={onToggleTalkative}
              className={`h-10 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
                talkative
                  ? 'border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820]'
              }`}
              title="Switch between rich motivating dialogue or short crisp replies"
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              {talkative ? 'Rich Talk' : 'Concise'}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (settings.autoSpeak) stopAISpeech();
              onToggleAutoSpeak();
            }}
            className={`h-10 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
              settings.autoSpeak
                ? 'border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121820]'
            }`}
          >
            {settings.autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            Auto Voice
          </button>
        </div>
      </div>

      {/* Main Split: Live Voice Orb Stage + Conversation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Real-Time Gemini Live Stage */}
        <section className="lg:col-span-5 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-8 flex flex-col items-center justify-center text-center gap-5">
          {/* v6: one-tap mode switcher — Live Call ↔ Voice Talk from the same control */}
          <div className="inline-flex rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] p-1 text-xs font-semibold" role="tablist" aria-label="Voice mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'live'}
              onClick={() => switchMode('live')}
              disabled={!liveAvailable}
              title={liveAvailable ? 'Always-on Gemini Live voice with full tool control' : 'Live Call needs a Gemini key or the Core server'}
              className={`h-9 px-4 rounded-xl inline-flex items-center gap-1.5 transition disabled:opacity-40 ${mode === 'live' || (mode === 'off' && liveAvailable) ? 'bg-emerald-600 text-white shadow' : 'text-slate-600 dark:text-slate-300'}`}
            >
              <Radio className="w-3.5 h-3.5" /> Live Call
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'talk'}
              onClick={() => switchMode('talk')}
              title="Turn-based voice on any provider (speak → coach answers)"
              className={`h-9 px-4 rounded-xl inline-flex items-center gap-1.5 transition ${mode === 'talk' || (mode === 'off' && !liveAvailable) ? 'bg-teal-600 text-white shadow' : 'text-slate-600 dark:text-slate-300'}`}
            >
              <Mic className="w-3.5 h-3.5" /> Voice Talk
            </button>
          </div>

          <div className="relative h-56 w-56 flex items-center justify-center">
            <div
              className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                liveStatus === 'speaking' || speakingId
                  ? 'bg-teal-500/20'
                  : liveStatus === 'listening'
                  ? 'bg-emerald-500/20'
                  : liveStatus === 'connecting' || liveStatus === 'reconnecting' || textThinking || liveBusy
                  ? 'bg-amber-500/20'
                  : 'bg-slate-200/50 dark:bg-slate-800/40'
              }`}
              style={{
                transform: `scale(${isLive ? 1 + liveMicLevel * 0.36 : speakingId ? 1.15 : bargeIn || voiceTalk ? 1.05 : 0.96})`,
              }}
            />
            <button
              type="button"
              onClick={mode === 'live' ? toggleLive : mode === 'talk' ? toggleVoiceTalk : () => switchMode(liveAvailable ? 'live' : 'talk')}
              className={`relative h-36 w-36 rounded-full shadow-2xl flex flex-col items-center justify-center gap-2 text-white transition-all active:scale-95 ${
                speakingId && !isLive
                  ? 'bg-gradient-to-br from-teal-500 to-cyan-600'
                  : liveStatus === 'speaking'
                  ? 'bg-gradient-to-br from-teal-500 to-cyan-600'
                  : liveStatus === 'listening'
                  ? liveMicMuted
                    ? 'bg-gradient-to-br from-slate-500 to-slate-700'
                    : 'bg-gradient-to-br from-emerald-500 to-teal-600'
                  : liveStatus === 'connecting' || liveStatus === 'reconnecting'
                  ? 'bg-gradient-to-br from-amber-500 to-orange-600 animate-pulse'
                  : mode === 'talk'
                  ? 'bg-gradient-to-br from-teal-500 to-cyan-600'
                  : 'bg-gradient-to-br from-slate-800 to-slate-900 dark:from-teal-500 dark:to-emerald-600 dark:text-slate-950'
              }`}
              aria-label={mode !== 'off' ? 'End voice session' : 'Start voice'}
            >
              {speakingId && !isLive ? (
                <div className="flex items-end gap-1 h-8">
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-1" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-3" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-1" />
                </div>
              ) : liveStatus === 'speaking' ? (
                <div className="flex items-end gap-1 h-8">
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-1" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-3" />
                  <span className="w-1.5 h-8 bg-white rounded-full animate-eq-2" />
                </div>
              ) : isLive ? (
                liveMicMuted ? <MicOff className="w-8 h-8" /> : <Mic className="w-8 h-8" />
              ) : mode === 'talk' ? (
                <Mic className="w-8 h-8" />
              ) : (
                <MicOff className="w-8 h-8 opacity-90" />
              )}
              <span className="text-[11px] font-semibold inline-flex items-center gap-1">
                {isLive ? (
                  <>
                    <Radio className="w-3 h-3 animate-pulse" /> {liveStatus === 'reconnecting' ? 'Reconnecting' : liveBusy ? 'Doing…' : 'Live ON'}
                  </>
                ) : mode === 'talk' ? (
                  'Voice Talk ON'
                ) : (
                  'Start Voice'
                )}
              </span>
            </button>
          </div>

          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">{orbLabel}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              {liveAvailable ? 'Live Call is a real-time Gemini voice channel with full control of Core — it can add, update, list and undo things, and open pages. Interrupt anytime by speaking.' : 'Live Call needs a free Gemini key (Settings → AI Providers) or the Core server. Voice Talk and spoken replies work with every provider.'}
            </p>
          </div>

          {/* Real-time live stream captions */}
          {(liveUserText || liveModelText) && (
            <div className="w-full rounded-2xl bg-slate-50 dark:bg-[#0D131B] border border-slate-200 dark:border-slate-800 p-3 text-left text-xs space-y-1.5">
              {liveUserText && (
                <p className="text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    You:{' '}
                  </span>
                  {liveUserText}
                </p>
              )}
              {liveModelText && (
                <p className="text-teal-700 dark:text-teal-300 leading-relaxed">
                  <span className="font-mono font-semibold">Coach: </span>
                  {liveModelText}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={mode === 'live' ? toggleLive : () => switchMode('live')}
              disabled={!liveAvailable && mode !== 'live'}
              title={liveAvailable ? 'Live Gemini audio with tools' : 'Add a Gemini key in Settings → AI Providers for live audio'}
              className={`h-11 px-5 rounded-2xl text-xs font-semibold transition-colors disabled:opacity-40 ${mode === 'live' ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}
            >
              {mode === 'live' ? 'End Live Call' : 'Live Call'}
            </button>
            {isLive && (
              <button
                type="button"
                onClick={toggleMute}
                aria-pressed={liveMicMuted}
                title={liveMicMuted ? 'Unmute the microphone' : 'Pause the microphone — the session stays open while you browse'}
                className={`h-11 px-4 rounded-2xl text-xs font-semibold inline-flex items-center gap-2 transition-colors ${liveMicMuted ? 'bg-amber-500 text-slate-950' : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'}`}
              >
                {liveMicMuted ? <MicOff className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                {liveMicMuted ? 'Unmute Mic' : 'Pause Mic'}
              </button>
            )}
            <button
              type="button"
              onClick={toggleVoiceTalk}
              className={`h-11 px-5 rounded-2xl text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                voiceTalk ? 'bg-rose-600 text-white animate-pulse' : 'bg-slate-800 text-white dark:bg-teal-500 dark:text-slate-950'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              {voiceTalk ? 'Stop Voice Talk' : 'Voice Talk'}
            </button>
            {/* v5.3: Tap-to-talk — one question, one answer, always safe from echo */}
            <button
              type="button"
              onClick={tapToTalk}
              className="h-11 px-5 rounded-2xl bg-slate-800 text-white dark:bg-teal-500 dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-2"
            >
              <Mic className="w-3.5 h-3.5" />
              Tap-to-talk
            </button>
            {/* v5.4: interrupt a spoken reply by starting to speak (experimental) */}
            <button
              type="button"
              onClick={() => onUpdateSettings?.({ voiceInterrupt: !(settings.voiceInterrupt === true) })}
              aria-pressed={settings.voiceInterrupt === true}
              title="While a reply is playing, start speaking to interrupt the coach (the recognizer rejects Core's own voice)"
              className={`h-11 px-4 rounded-2xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${settings.voiceInterrupt === true ? 'border-teal-500 bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200' : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}
            >
              <Zap className="w-3.5 h-3.5" />
              {settings.voiceInterrupt === true ? 'Interrupt: on' : 'Interrupt: off'}
            </button>
            {bargeIn && (
              <span className="inline-flex items-center gap-1 text-[11px] text-teal-700 dark:text-teal-300">
                <RefreshCw className="w-3 h-3 animate-spin" /> listening for you
              </span>
            )}
            {/* v5: speech language — Bangla, Hindi, English and more */}
            <select
              value={settings.sttLanguage || 'en-US'}
              onChange={(e) => onUpdateSettings?.({ sttLanguage: e.target.value })}
              aria-label="Spoken language"
              className="h-11 px-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D131B] text-xs max-w-[150px]"
            >
              {STT_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
            </select>
            {onOpenCheckIn && (
              <button type="button" onClick={() => onOpenCheckIn(undefined)} className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5">
                <CheckSquare className="w-3.5 h-3.5" /> Check in
              </button>
            )}
            {(liveStatus === 'speaking' || speakingId) && (
              <button
                type="button"
                onClick={isLive ? interrupt : stopAISpeech}
                className="h-11 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Interrupt AI
              </button>
            )}
          </div>

          {(liveError || errorMsg || voiceTalkError) && (
            <button type="button" onClick={clearError} className="text-xs text-rose-600 dark:text-rose-400 text-left">
              {liveError || errorMsg || voiceTalkError}
            </button>
          )}
          {/* v5 live transcript — what Core hears while you speak */}
          {voiceTalk && (
            <div className="rounded-2xl border border-teal-200 dark:border-teal-500/30 bg-teal-50/70 dark:bg-teal-500/10 px-4 py-3 flex items-center gap-3" aria-live="polite">
              <span className="relative h-3 w-3 shrink-0">
                <span className="absolute inset-0 rounded-full bg-teal-500" />
                <span className="absolute -inset-1 rounded-full bg-teal-500/40 transition-transform" style={{ transform: `scale(${1 + talkMicLevel * 1.6})` }} />
              </span>
              <p className="text-sm text-teal-900 dark:text-teal-100 min-w-0 flex-1 truncate">{heardText || 'Listening…'}</p>
            </div>
          )}

          {/* v6: bulk-delete safety — the coach waits for this tap before removing several items */}
          {pendingConfirmation && (
            <div className="w-full rounded-2xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-left" role="alertdialog" aria-label="Confirm removal">
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">Confirm before I remove things</p>
              <p className="mt-1 text-xs text-amber-800/90 dark:text-amber-200/90">{pendingConfirmation.summary}</p>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => void confirmPending()} className="h-9 px-4 rounded-xl bg-amber-500 text-slate-950 text-xs font-semibold active:scale-95">Yes, do it</button>
                <button type="button" onClick={cancelPending} className="h-9 px-4 rounded-xl border border-amber-400/60 text-amber-900 dark:text-amber-100 text-xs font-medium active:scale-95">Cancel</button>
              </div>
            </div>
          )}

          {/* v6: live action log — every change the voice coach made, newest last, with Undo */}
          {actionLog.length > 0 && (
            <div className="w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D131B] px-3 py-2 text-left">
              <div className="flex items-center gap-2">
                <p className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 flex-1">Coach actions ({actionLog.length})</p>
                {lastUndoable && (
                  <button type="button" onClick={() => void undoLast()} className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium inline-flex items-center gap-1 active:scale-95" title={`Undo: ${lastUndoable.label}`}>
                    <Undo2 className="w-3 h-3" /> Undo last
                  </button>
                )}
                <button type="button" onClick={clearActionLog} className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" aria-label="Clear action log">Clear</button>
              </div>
              <ul className="mt-1.5 max-h-28 overflow-y-auto space-y-1 text-xs">
                {actionLog.slice(-8).map((e) => (
                  <li key={e.id} className="flex items-center gap-2">
                    <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${e.ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                    <span className={`truncate ${e.ok ? 'text-slate-700 dark:text-slate-200' : 'text-rose-700 dark:text-rose-300'}`}>{e.label}</span>
                    <span className="ml-auto text-[10px] text-slate-400 font-mono shrink-0">{e.source}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Right: Conversation + Actions */}
        <section className="lg:col-span-7 bg-white dark:bg-[#121820] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 min-h-[430px]">
          <div ref={listRef} onScroll={onListScroll} className="flex-1 overflow-y-auto max-h-[400px] pr-1">
            <div className="space-y-3.5">
            {messages.map((msg, i) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} animate-slide-up`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-slate-900 text-white dark:bg-teal-500 dark:text-slate-950'
                      : msg.error
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 border border-rose-200 dark:border-rose-900'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {msg.photo && <img src={msg.photo} alt="Attached photo" className="max-h-44 rounded-xl mb-2 border border-white/10" />}
                  {msg.role === 'assistant' && !msg.error && speakingId === msg.id && captionsOn ? (
                    <CaptionedText text={msg.text} spokenIndex={spokenIndex} />
                  ) : msg.role === 'assistant' && !msg.error && msg.streaming ? (
                    <p>{msg.text}<span className="inline-block w-1.5 h-3.5 align-[-2px] ml-0.5 bg-teal-500 animate-pulse" /></p>
                  ) : msg.role === 'assistant' && !msg.error && i === messages.length - 1 ? (
                    <TypedText text={msg.text} />
                  ) : (
                    <p>{msg.text}</p>
                  )}
                  {msg.role === 'assistant' && !msg.error && i === messages.length - 1 && speakingId === msg.id && backupVoice && (
                    <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">Spoken with the Gemini backup voice — the primary voice is over its rate or monthly limit.</p>
                  )}
                  {/* v10: this answer came from Core's own rules because no AI key was free — say so, calmly */}
                  {msg.role === 'assistant' && msg.note && (
                    <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">{msg.note}</p>
                  )}
                  {/* v6: what really happened, per tool */}
                  {msg.outcomes && msg.outcomes.length > 0 ? (
                    <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700 text-xs font-mono space-y-1">
                      {msg.outcomes.map((o, j) => <OutcomeLine key={j} o={o} />)}
                    </div>
                  ) : msg.actions && msg.actions.length > 0 ? (
                    <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700 text-xs font-mono text-teal-700 dark:text-teal-300 space-y-1">
                      {msg.actions.map((a, j) => (
                        <div key={j}>Updated: {a}</div>
                      ))}
                    </div>
                  ) : null}
                </div>
                {msg.role === 'assistant' && !msg.error && (
                  <button
                    type="button"
                    onClick={() => (speakingId === msg.id ? stopAISpeech() : speakReply(msg.id, msg.text))}
                    className="mt-1 px-2 text-xs text-slate-500 hover:text-teal-600 inline-flex items-center gap-1"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    {speakingId === msg.id ? 'Stop' : 'Speak'}
                  </button>
                )}
              </div>
            ))}
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            {photo && (
              <div className="inline-flex items-center gap-2 rounded-xl bg-teal-50 dark:bg-teal-500/10 border border-teal-200 dark:border-teal-500/30 p-1.5 pr-2">
                <img src={photo.dataUrl} alt="Photo to send" className="h-12 w-12 rounded-lg object-cover" />
                <span className="text-[11px] text-teal-800 dark:text-teal-200">Photo ready — add a caption or just send</span>
                <button type="button" onClick={() => setPhoto(null)} aria-label="Remove photo" className="p-1 text-teal-700 dark:text-teal-300 hover:text-rose-500">×</button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendMessage(q, null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-teal-500/60 whitespace-nowrap shrink-0"
                >
                  {q}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
              className="flex items-center gap-2"
            >
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                aria-label="Attach a photo"
                title="Attach a photo (meal, proof, anything) — analysed by your vision AI"
                className={`h-12 w-12 rounded-2xl border flex items-center justify-center shrink-0 active:scale-95 transition ${photo ? 'border-teal-500 bg-teal-50 dark:bg-teal-500/15 text-teal-600' : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:text-teal-600'}`}
              >
                <ImagePlus className="w-4 h-4" />
              </button>
              <input ref={photoInputRef} type="file" accept="image/*" capture="environment" onChange={(e) => void pickPhoto(e)} className="hidden" />
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Coach to check stats, log food/workouts, update a task, or motivate me…"
                className="flex-1 min-w-0 h-12 px-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131B] text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
              <button
                type="submit"
                disabled={(!input.trim() && !photo) || textThinking}
                aria-label="Send"
                className="h-12 w-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center hover:bg-teal-700 disabled:opacity-40 active:scale-95 transition"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </section>
      </div>
      {/* v3: what the coach knows — v7: below the two columns so it spans the full width (as a third
          child of the 12-column grid it was squeezed into one column and its text wrapped letter by letter). */}
      <div className="mt-6">
        {onRemember && onForget && <AgentMemoryPanel data={data} compact onRemember={onRemember} onForget={onForget} />}
      </div>
    </div>
  );
};
