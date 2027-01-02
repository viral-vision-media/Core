import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { CoreData, NavTab, UserSettings } from '../types/core';
import type { WeatherState } from '../hooks/useWeather';
import type { StoreApi } from '../services/agentExecutor';
import { AGENT_TOOL_NAMES, stripActions, type AgentAction } from '../services/agentTools';
import { useGeminiLiveCoach, type LiveCoachStatus, type LiveToolCall, type LiveToolResult } from '../hooks/useGeminiLiveCoach';
import { aiRequest, refreshServerAiStatus, serverAiAvailable } from '../services/ai';
import { getAiProfiles } from '../services/aiProfiles';
import { isSpeechifyVoice, voiceById } from '../services/voices';
import { isEchoOf } from '../utils/voiceText';
import { createSentenceFeed } from '../utils/streamText';
import { memoryToText } from '../utils/agentMemory';
import { compressProofImage } from '../utils/discipline';
import {
  appAudioEndedAtMs,
  getAllLocalVoices,
  isAppAudioPlaying,
  micSafeToOpen,
  onLocalVoicesChanged,
  onSpokenLineStart,
  setLiveVoiceGate,
  speakCoachSpeech,
  startStreamSpeech,
  stopActiveSpeech,
  stopAllSpeech,
  unlockAudio,
  type LocalVoiceOption,
  type StreamSpeech,
} from '../utils/audio';
import { parseQuickLocalCommand } from '../utils/quickCommand';
import { formatTime12h } from '../utils/date';
import { canRecord, hasSttProvider, listen, looksLikeEcho, recordUntil, transcribeWithProviderDetailed } from '../utils/speech';
import { currentZone, wall } from '../utils/clock';
import { coachTimeRule } from '../utils/timeAwareness';
import { on } from '../utils/appBus';
import { buildCoachSnapshot, type SnapshotBattery } from './snapshot';
import { buildLiveSystemInstruction, buildOpeningCue, buildScreenCue, pageItems, type LiveFocus } from './livePrompt';
import { PAGE_LABELS, setCoachBridge } from './bridge';

export type { LiveCoachStatus, LiveToolCall, LiveToolResult };

/** One tool outcome as the app reports it (also the shape sent back to the model). */
export interface ToolOutcome {
  name: string;
  ok: boolean;
  label: string;
  error?: 'not_found' | 'ambiguous' | 'invalid' | 'failed' | 'pending_confirmation' | string;
  candidates?: string[];
  /** Read tools (list_*, get_today_summary): the text the model must answer from. */
  output?: string;
  undoId?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Human labels of the tool calls that succeeded for this message. */
  actions?: string[];
  /** v6: full truth — what each tool really did. */
  outcomes?: ToolOutcome[];
  error?: boolean;
  streaming?: boolean;
  viaLive?: boolean;
  provider?: string;
  local?: boolean;
  photo?: string;
}

/** Compact log of everything the voice coach changed — shown on the Coach page and the mini-bar with Undo. */
export interface ActionLogEntry {
  id: string;
  label: string;
  at: number;
  ok: boolean;
  source: 'live' | 'chat' | 'local';
  undoId?: string;
}

export interface PendingConfirmation {
  actions: AgentAction[];
  summary: string;
  source: 'live' | 'chat';
}

export type VoiceMode = 'off' | 'live' | 'talk';

export type ToastKind = 'info' | 'success' | 'warn';

/** Tools whose success is self-evident on screen, or that only read data — no toast / log noise. */
const QUIET_TOOLS = new Set(['navigate_to', 'navigate_tab', 'open_modal', 'undo_last_action', 'get_today_summary', 'list_tasks', 'list_habits', 'list_reminders']);

const CHAT_STORAGE_KEY = 'core_coach_chat_v1';
const CHAT_STORAGE_MAX = 40;
const ACTION_LOG_MAX = 20;
const uid = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

export interface CoachContextValue {
  // ---- conversation ----
  messages: ChatMessage[];
  input: string;
  setInput: (v: string) => void;
  sendMessage: (text: string, attach?: { dataUrl: string; base64: string; mimeType: string } | null, viaVoice?: boolean) => Promise<void>;
  textThinking: boolean;
  errorMsg: string;
  clearError: () => void;
  photo: { dataUrl: string; base64: string; mimeType: string } | null;
  setPhoto: (p: { dataUrl: string; base64: string; mimeType: string } | null) => void;
  pickPhoto: (e: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  // ---- Gemini Live ----
  liveStatus: LiveCoachStatus;
  isLive: boolean;
  liveMicLevel: number;
  liveUserText: string;
  liveModelText: string;
  liveError: string;
  liveMicMuted: boolean;
  /** A Live tool call is being executed right now ("Thinking / Doing"). */
  liveBusy: boolean;
  reconnectAttempt: number;
  startLive: (focus?: LiveFocus) => void;
  stopLive: () => void;
  toggleLive: () => void;
  toggleMute: () => void;
  setMicMuted: (m: boolean) => void;
  interrupt: () => void;
  sendLiveCue: (text: string) => void;
  pushLiveContext: (text: string) => void;
  addUserTranscriptListener: (fn: (text: string) => void) => () => void;
  addModelTranscriptListener: (fn: (text: string) => void) => () => void;
  // ---- Voice Talk (turn-based STT → agent → TTS; works on every provider) ----
  voiceTalk: boolean;
  voiceTalkError: string;
  heardText: string;
  talkMicLevel: number;
  startVoiceTalk: () => void;
  stopVoiceTalk: () => void;
  toggleVoiceTalk: () => void;
  tapToTalk: () => void;
  bargeIn: boolean;
  // ---- spoken replies ----
  speakingId: string | null;
  spokenIndex: number;
  backupVoice: boolean;
  speakReply: (msgId: string, text: string) => Promise<void>;
  stopAISpeech: () => void;
  // ---- mode ----
  mode: VoiceMode;
  switchMode: (next: 'live' | 'talk') => void;
  /** Live session, Voice Talk, or a spoken reply is running — the floating bar shows. */
  voiceActive: boolean;
  // ---- actions, undo, confirmation ----
  actionLog: ActionLogEntry[];
  pendingConfirmation: PendingConfirmation | null;
  confirmPending: () => Promise<void>;
  cancelPending: () => void;
  undoLast: () => Promise<void>;
  clearActionLog: () => void;
  // ---- shared ----
  settings: UserSettings;
  localVoices: LocalVoiceOption[];
}

const CoachContext = createContext<CoachContextValue | null>(null);

function loadChat(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMessage[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string' && !m.streaming && !m.error).slice(-CHAT_STORAGE_MAX);
  } catch {
    return [];
  }
}

function saveChat(messages: ChatMessage[]): void {
  try {
    const keep = messages.filter((m) => !m.streaming && !m.error && !m.local).slice(-CHAT_STORAGE_MAX);
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(keep));
  } catch {
    // Storage full or unavailable — the chat simply does not persist.
  }
}

/** v5.5: the reply placeholder that grows while the model streams. */
function upsertStream(prev: ChatMessage[], id: string, text: string): ChatMessage[] {
  const idx = prev.findIndex((m) => m.id === id);
  if (idx === -1) return [...prev, { id, role: 'assistant', text, streaming: true }];
  const next = [...prev];
  next[idx] = { ...next[idx], text };
  return next;
}

/** What goes back to the model as a tool result (the undo id is app-internal). */
const stripOutcome = (o: ToolOutcome): Record<string, unknown> => {
  const out: Record<string, unknown> = { name: o.name, ok: o.ok, label: o.label };
  if (o.error) out.error = o.error;
  if (o.candidates) out.candidates = o.candidates;
  if (o.output) out.output = o.output;
  return out;
};

/** Maps a zero-token local command to the tool calls that perform it. */
function localActions(cmd: NonNullable<ReturnType<typeof parseQuickLocalCommand>>): AgentAction[] {
  switch (cmd.kind) {
    case 'workout_reps':
      return [{ name: 'log_workout', args: { minutes: cmd.estimatedMinutes, workoutType: `${cmd.exercise.name} (${cmd.count} ${cmd.exercise.unit})` } }];
    case 'water':
      return [{ name: 'log_water', args: { amountMl: cmd.amountMl } }];
    case 'journal':
      return [{ name: 'add_journal', args: { note: cmd.note } }];
    case 'task':
      return [{ name: 'add_task', args: { title: cmd.title } }];
    case 'navigate':
      return [{ name: 'navigate_tab', args: { tab: cmd.tab } }];
    case 'booster':
      return [{ name: 'log_booster', args: { titleMatch: cmd.titleMatch, done: true } }];
    case 'bed_escape':
      return [{ name: 'log_bed_escape', args: { action: cmd.mode === 'escape' ? 'open_mission' : cmd.mode === 'in_bed' ? 'in_bed' : 'out_of_bed' } }];
    case 'quit_craving':
      return [{ name: 'log_quit_craving', args: { habitMatch: cmd.habitMatch, outcome: 'defeated' } }];
    case 'panic':
      return [{ name: 'open_panic_reset', args: {} }];
    case 'bedtime':
      return [{ name: 'set_bedtime', args: { time: cmd.time } }];
    case 'wake':
      return [{ name: 'set_alarm', args: { time: cmd.time, enabled: true } }];
    case 'music':
      return [{ name: cmd.stop ? 'stop_music' : 'play_music', args: cmd.stop ? {} : { scope: cmd.scope, procedural: cmd.procedural } }];
    default:
      return [];
  }
}

export interface CoachProviderProps {
  data: CoreData;
  store: StoreApi;
  weather: WeatherState;
  /** v8: phone battery for the snapshot ("72%, charging") so the coach can warn before it dies. */
  battery?: SnapshotBattery | null;
  activeTab: NavTab;
  onNavigate: (tab: NavTab) => void;
  onToast: (text: string, kind?: ToastKind) => void;
  children: React.ReactNode;
}

/**
 * v6: the always-on coach. Owns the conversation, the single Gemini Live session, Voice Talk and
 * spoken replies at the app root, so voice keeps running while the user browses any page. The
 * Coach page and the floating mini-bar are pure views over this context.
 */
export const CoachProvider: React.FC<CoachProviderProps> = ({ data, store, weather, battery, activeTab, onNavigate, onToast, children }) => {
  // Latest props for callbacks that must never go stale.
  const dataRef = useRef(data);
  dataRef.current = data;
  const weatherRef = useRef(weather);
  weatherRef.current = weather;
  const batteryRef = useRef<SnapshotBattery | null | undefined>(battery);
  batteryRef.current = battery;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  // ---- conversation state ----
  // v7.0.1: the welcome line always carries the current name. It used to be written once, before
  // onboarding set the name, and then kept saying "Ready, Friend" forever.
  const welcomeMessage = useCallback(
    (name: string): ChatMessage => ({
      id: 'welcome',
      role: 'assistant',
      text: `Ready, ${name}. I can log anything, update what I logged, list what's left, set reminders and alarms, open any page, plan your day and undo my last action. Send a meal photo and I'll read it. Start Live Call or Voice Talk to just talk — I keep listening while you browse other pages.`,
    }),
    []
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved = loadChat().filter((m) => m.id !== 'welcome');
    return [welcomeMessage(data.settings.name), ...saved];
  });
  const coachName = data.settings.name;
  useEffect(() => {
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === 'welcome');
      const text = welcomeMessage(coachName || 'Friend').text;
      if (idx === -1 || prev[idx].text === text) return prev;
      const next = [...prev];
      next[idx] = { ...next[idx], text };
      return next;
    });
  }, [coachName, welcomeMessage]);
  const [input, setInput] = useState('');
  const [textThinking, setTextThinking] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [photo, setPhotoState] = useState<{ dataUrl: string; base64: string; mimeType: string } | null>(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const photoRef = useRef(photo);
  photoRef.current = photo;
  const busyRef = useRef(false);

  useEffect(() => {
    const t = window.setTimeout(() => saveChat(messagesRef.current), 600);
    return () => window.clearTimeout(t);
  }, [messages]);

  // ---- spoken replies ----
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const speakingIdRef = useRef<string | null>(null);
  const [spokenIndex, setSpokenIndex] = useState(-1);
  const [backupVoice, setBackupVoice] = useState(false);
  const [bargeIn, setBargeIn] = useState(false);
  const bargeInRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const coachLastLineRef = useRef('');
  const lastTurnVoiceRef = useRef(false);
  const streamRef = useRef<StreamSpeech | null>(null);
  const sendMessageRef = useRef<(text: string, attach?: null, viaVoice?: boolean) => Promise<void>>(async () => undefined);
  const startBargeInRef = useRef<() => void>(() => undefined);
  const speakReplyRef = useRef<(msgId: string, text: string) => Promise<void>>(async () => undefined);

  // ---- Voice Talk state ----
  const [voiceTalk, setVoiceTalk] = useState(false);
  const voiceTalkOnRef = useRef(false);
  const startVoiceTalkRef = useRef<() => void>(() => undefined);
  const stopVoiceTalkRef = useRef<() => void>(() => undefined);
  const [voiceTalkError, setVoiceTalkError] = useState('');
  const [heardText, setHeardText] = useState('');
  const [talkMicLevel, setTalkMicLevel] = useState(0);
  const speechRecoRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const providerStopRef = useRef(false);
  const watchdogRef = useRef<number | null>(null);
  const emptyTurnsRef = useRef(0);
  const oneShotRef = useRef(false);
  /** The shell is speaking one of its own lines (reminder): re-arm the provider listener afterwards. */
  const rearmAfterAnnounceRef = useRef(false);

  // ---- actions / undo / confirmation ----
  const [actionLog, setActionLog] = useState<ActionLogEntry[]>([]);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const pendingRef = useRef<PendingConfirmation | null>(null);
  pendingRef.current = pendingConfirmation;
  const executorRef = useRef<typeof import('../services/agentExecutor') | null>(null);
  const executorPromiseRef = useRef<Promise<unknown> | null>(null);

  // ---- Live ----
  const [liveFocus, setLiveFocus] = useState<LiveFocus>({ id: 'coach' });
  const liveFocusRef = useRef<LiveFocus>({ id: 'coach' });
  liveFocusRef.current = liveFocus;
  const userListenersRef = useRef(new Set<(text: string) => void>());
  const modelListenersRef = useRef(new Set<(text: string) => void>());

  const settings = data.settings;
  const talkative = settings.talkativeCoach ?? true;
  const ttsEngine = settings.ttsEngine || 'gemini';
  const selectedVoice = voiceById(settings.voiceName);
  const [localVoices, setLocalVoices] = useState<LocalVoiceOption[]>(() => getAllLocalVoices());

  useEffect(() => {
    const refresh = () => setLocalVoices(getAllLocalVoices());
    refresh();
    return onLocalVoicesChanged(refresh);
  }, []);

  const buildSnapshot = useCallback(() => buildCoachSnapshot(dataRef.current, weatherRef.current, batteryRef.current), []);

  /** Loads the plain-TS executor once (the same lazy module the text chat has always used). */
  const ensureExecutor = useCallback((): Promise<typeof import('../services/agentExecutor')> => {
    if (executorRef.current) return Promise.resolve(executorRef.current);
    if (!executorPromiseRef.current) {
      executorPromiseRef.current = import('../services/agentExecutor').then((m) => {
        executorRef.current = m;
      });
    }
    return executorPromiseRef.current.then(() => executorRef.current as typeof import('../services/agentExecutor'));
  }, []);

  const pushLog = useCallback((entries: Array<Omit<ActionLogEntry, 'id' | 'at'>>) => {
    if (!entries.length) return;
    setActionLog((prev) => [...prev, ...entries.map((e) => ({ ...e, id: uid('al'), at: Date.now() }))].slice(-ACTION_LOG_MAX));
  }, []);

  const runDetailed = useCallback(
    async (actions: AgentAction[], opts?: { confirmToken?: string }): Promise<ToolOutcome[]> => {
      const mod = await ensureExecutor();
      return mod.executeAgentActionsDetailed(actions, dataRef.current, store, opts) as unknown as ToolOutcome[];
    },
    [ensureExecutor, store]
  );

  /**
   * Runs a batch of tool calls for real. Shared by Live tool calls, text-chat actions, local
   * commands and confirmations. Logs + toasts what changed; never throws.
   */
  const runTools = useCallback(
    async (actions: AgentAction[], source: 'live' | 'chat' | 'local'): Promise<ToolOutcome[]> => {
      const known = actions.filter((a) => a && AGENT_TOOL_NAMES.has(a.name));
      if (!known.length) return [];
      let results: ToolOutcome[];
      try {
        results = await runDetailed(known);
      } catch (err) {
        console.warn('[coach] tool batch failed', err);
        results = known.map((a) => ({ name: a.name, ok: false, label: `${a.name} failed`, error: 'failed' }));
      }
      pushLog(
        results.filter((r) => !QUIET_TOOLS.has(r.name) && !r.output && r.error !== 'pending_confirmation').map((r) => ({ label: r.label, ok: r.ok, source, undoId: r.undoId }))
      );
      if (source === 'live') {
        results.forEach((r) => {
          if (QUIET_TOOLS.has(r.name) || r.output || r.error === 'pending_confirmation') return;
          onToastRef.current(r.label, r.ok ? 'success' : 'warn');
        });
      }
      return results;
    },
    [pushLog, runDetailed]
  );

  const handleLiveToolCall = useCallback(
    async (calls: LiveToolCall[]): Promise<LiveToolResult[]> => {
      const indexed = calls.map((c, i) => ({ c, i })).filter((x) => x.c && x.c.name && AGENT_TOOL_NAMES.has(x.c.name));
      const results = indexed.length ? await runTools(indexed.map((x) => ({ name: x.c.name, args: x.c.args || {} })), 'live') : [];
      const byIndex = new Map<number, ToolOutcome>();
      indexed.forEach((x, j) => byIndex.set(x.i, results[j]));
      return calls.map((c, i) => {
        const r = byIndex.get(i) || { name: c?.name || 'unknown', ok: false, label: `There is no tool called "${c?.name || ''}".`, error: 'failed' };
        const result: Record<string, unknown> = { ok: r.ok, label: r.label };
        if (r.error) result.error = r.error;
        if (r.candidates) result.candidates = r.candidates;
        if (r.output) result.output = r.output;
        return { id: c?.id, name: c?.name || r.name, result };
      });
    },
    [runTools]
  );

  const handleLiveTurnComplete = useCallback((userTxt: string, modelTxt: string) => {
    setMessages((prev) => {
      const next = [...prev];
      if (userTxt) next.push({ id: uid('lu'), role: 'user', text: userTxt, viaLive: true });
      if (modelTxt) next.push({ id: uid('la'), role: 'assistant', text: modelTxt, viaLive: true });
      return next.slice(-CHAT_STORAGE_MAX - 10);
    });
  }, []);

  const addUserTranscriptListener = useCallback((fn: (text: string) => void) => {
    userListenersRef.current.add(fn);
    return () => {
      userListenersRef.current.delete(fn);
    };
  }, []);
  const addModelTranscriptListener = useCallback((fn: (text: string) => void) => {
    modelListenersRef.current.add(fn);
    return () => {
      modelListenersRef.current.delete(fn);
    };
  }, []);

  const liveCoach = useGeminiLiveCoach({
    voiceName: settings.voiceName,
    onTurnComplete: handleLiveTurnComplete,
    onUserTranscript: (text) => userListenersRef.current.forEach((fn) => fn(text)),
    onModelTranscript: (text) => modelListenersRef.current.forEach((fn) => fn(text)),
    onToolCall: handleLiveToolCall,
  });
  // These hook callbacks are referentially stable — depend on them, never on the whole hook object
  // (which is a fresh object every mic frame and would recreate every consumer callback).
  const { connect: liveConnect, disconnect: liveDisconnect, sendTextCue: liveSendTextCue, stopPlayback: liveStopPlayback, interrupt: liveInterrupt, toggleMute: liveToggleMute, setMicMuted: liveSetMicMuted } = liveCoach;

  const isLive = liveCoach.isLive;
  const liveOpenRef = useRef(isLive);
  liveOpenRef.current = isLive;
  const voiceActive = isLive || voiceTalk || Boolean(speakingId) || bargeIn;

  const appendAssistant = useCallback((msg: Omit<ChatMessage, 'id' | 'role'> & { id?: string }): ChatMessage => {
    const { id, ...rest } = msg;
    const full: ChatMessage = { role: 'assistant', ...rest, id: id || uid('a') };
    setMessages((prev) => [...prev, full].slice(-CHAT_STORAGE_MAX - 10));
    return full;
  }, []);

  // The executor emits this when a batch includes bulk removals; hold them until the user confirms.
  useEffect(
    () =>
      on('confirmActions', ({ actions, summary }) => {
        setPendingConfirmation({ actions, summary, source: liveOpenRef.current ? 'live' : 'chat' });
        onToastRef.current(summary, 'warn');
      }),
    []
  );

  const confirmPending = useCallback(async () => {
    const pending = pendingRef.current;
    if (!pending) return;
    setPendingConfirmation(null);
    let results: ToolOutcome[];
    try {
      results = await runDetailed(pending.actions, { confirmToken: 'confirmed' });
    } catch {
      results = pending.actions.map((a) => ({ name: a.name, ok: false, label: `${a.name} failed`, error: 'failed' }));
    }
    pushLog(results.filter((r) => !r.output).map((r) => ({ label: r.label, ok: r.ok, source: pending.source, undoId: r.undoId })));
    const done = results.filter((r) => r.ok).map((r) => r.label);
    const text = done.length ? `Done — ${done.join('; ')}.` : 'Nothing was removed.';
    const msg = appendAssistant({ text, outcomes: results, actions: done, viaLive: pending.source === 'live' });
    if (liveOpenRef.current) {
      liveSendTextCue(`[context] The user confirmed on screen. Results: ${done.join('; ') || 'nothing was removed'}. Confirm it in one short sentence.`);
    } else if (dataRef.current.settings.autoSpeak) {
      void speakReplyRef.current(msg.id, text);
    }
  }, [appendAssistant, liveSendTextCue, pushLog, runDetailed]);

  const cancelPending = useCallback(() => {
    const pending = pendingRef.current;
    setPendingConfirmation(null);
    if (pending && liveOpenRef.current) liveSendTextCue('[context] The user declined the removal. Acknowledge briefly and remove nothing.');
  }, [liveSendTextCue]);

  const undoLast = useCallback(async () => {
    const mod = await ensureExecutor();
    const r = mod.undoLastAction() as unknown as ToolOutcome | null;
    if (r && r.ok) {
      onToastRef.current(`Undone — ${r.label.replace(/^Undone:?\s*/i, '')}`, 'info');
      setActionLog((prev) => {
        const idx = [...prev].reverse().findIndex((e) => e.ok && e.undoId);
        return idx === -1 ? prev : prev.filter((_, i) => i !== prev.length - 1 - idx);
      });
    } else {
      onToastRef.current(r?.label || 'Nothing to undo', 'info');
    }
  }, [ensureExecutor]);

  const clearActionLog = useCallback(() => setActionLog([]), []);

  // ---- TTS control ----
  const stopStream = useCallback(() => {
    streamRef.current?.stop();
    streamRef.current = null;
  }, []);

  const stopBargeIn = useCallback(() => {
    // v6: null the ref BEFORE aborting so the recognizer's onEnd sees the session is over and
    // stops re-arming (this was the infinite barge-in recursion).
    const b = bargeInRef.current;
    bargeInRef.current = null;
    setBargeIn(false);
    b?.abort();
  }, []);

  const stopAISpeech = useCallback(() => {
    stopStream();
    // v7: a user's stop also forgets the reminders waiting to be spoken — otherwise the next
    // one would start the moment they press stop.
    stopAllSpeech();
    liveStopPlayback();
    stopBargeIn();
    speakingIdRef.current = null;
    setSpeakingId(null);
    setSpokenIndex(-1);
  }, [liveStopPlayback, stopBargeIn, stopStream]);

  /** v5.4: while the coach speaks, a recognizer listens for a genuine interruption (our own echo is rejected). */
  const startBargeIn = useCallback(() => {
    if (bargeInRef.current || !speakingIdRef.current) return;
    const session = listen(settings.sttLanguage || 'en-US', {
      onInterim: () => {},
      onFinal: (said) => {
        const text = said.trim();
        if (!text || !speakingIdRef.current) return;
        if (isEchoOf(text, coachLastLineRef.current)) return;
        stopBargeIn();
        stopAISpeech();
        // Let the interrupted turn unwind (its speak promise settles on stop) before taking the turn.
        window.setTimeout(() => void sendMessageRef.current(text, undefined, true), 150);
      },
      onError: (message) => {
        if (message) setVoiceTalkError(message);
      },
      onEnd: () => {
        if (bargeInRef.current !== session) return; // aborted on purpose — do not re-arm
        bargeInRef.current = null;
        setBargeIn(false);
        if (speakingIdRef.current) startBargeInRef.current();
      },
    });
    if (!session) return;
    bargeInRef.current = session;
    setBargeIn(true);
  }, [settings.sttLanguage, stopAISpeech, stopBargeIn]);
  startBargeInRef.current = startBargeIn;

  const speakReply = useCallback(
    async (msgId: string, text: string) => {
      try {
        unlockAudio();
        stopActiveSpeech();
        coachLastLineRef.current = text;
        speakingIdRef.current = msgId;
        setSpeakingId(msgId);
        setSpokenIndex(-1);
        setBackupVoice(false);
        if (settings.voiceInterrupt && lastTurnVoiceRef.current) startBargeIn();
        await speakCoachSpeech(text, settings, selectedVoice.style, {
          isCue: false,
          onWord: (wordIndex) => setSpokenIndex(wordIndex),
          onProvider: (info) => setBackupVoice(isSpeechifyVoice(selectedVoice.id) && Boolean(info.provider && !info.provider.startsWith('Speechify'))),
          onEnd: () => {
            // v6: clear the marker immediately so Voice Talk re-arms without a stale "speaking" gate.
            if (speakingIdRef.current === msgId) speakingIdRef.current = null;
            stopBargeIn();
            setSpeakingId((cur) => (cur === msgId ? null : cur));
            setSpokenIndex(-1);
          },
        });
      } catch (err) {
        stopBargeIn();
        speakingIdRef.current = null;
        setSpeakingId(null);
        setErrorMsg(err instanceof Error ? err.message : 'Voice playback unavailable.');
      }
    },
    [selectedVoice, settings, startBargeIn, stopBargeIn]
  );
  speakReplyRef.current = speakReply;

  /** v5.5 stream-to-speak: feeds each finished sentence to the live speak queue as the model streams. */
  const startStreamFor = useCallback(
    (streamId: string) => {
      const stream = startStreamSpeech(settings, selectedVoice.style, {
        onWord: (wordIndex) => setSpokenIndex(wordIndex),
        onProvider: (info) => setBackupVoice(isSpeechifyVoice(selectedVoice.id) && Boolean(info.provider && !info.provider.startsWith('Speechify'))),
        onStart: () => {
          if (settings.voiceInterrupt && lastTurnVoiceRef.current) startBargeIn();
        },
        onEnd: () => {
          stopBargeIn();
          setSpeakingId((cur) => (cur === streamId ? null : cur));
          setSpokenIndex(-1);
        },
      });
      streamRef.current = stream;
      speakingIdRef.current = streamId;
      setSpeakingId(streamId);
      setSpokenIndex(-1);
      setBackupVoice(false);
      return stream;
    },
    [selectedVoice, settings, startBargeIn, stopBargeIn]
  );

  // ---- the chat brain ----
  const sendMessage = useCallback(
    async (textToSend: string, attach?: { dataUrl: string; base64: string; mimeType: string } | null, viaVoice = false) => {
      lastTurnVoiceRef.current = viaVoice;
      const trimmed = textToSend.trim();
      const attachment = attach === undefined ? photoRef.current : attach;
      if ((!trimmed && !attachment) || busyRef.current) return;
      const latest = dataRef.current;
      const latestWeather = weatherRef.current;

      busyRef.current = true;
      setErrorMsg('');
      const userMsg: ChatMessage = { id: uid('u'), role: 'user', text: trimmed || '📷 Photo', photo: attachment?.dataUrl };
      const history = [...messagesRef.current, { ...userMsg, photo: undefined, text: trimmed || '(sent a photo)' }].filter((m) => !m.error && !m.local).slice(-10);
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setPhotoState(null);

      // Fast zero-token local execution for clear instant logs (never for photos)
      const localCmd = attachment ? null : parseQuickLocalCommand(trimmed);
      if (localCmd) {
        const outcomes = await runTools(localActions(localCmd), 'local');
        const aiMsg: ChatMessage = { id: uid('a'), role: 'assistant', text: localCmd.reply, actions: outcomes.filter((o) => o.ok).map((o) => o.label), outcomes, local: true };
        setMessages((prev) => [...prev, aiMsg]);
        if (latest.settings.autoSpeak && !liveOpenRef.current) await speakReply(aiMsg.id, aiMsg.text);
        busyRef.current = false;
        return;
      }

      setTextThinking(true);
      const feed = createSentenceFeed();
      const streamId = uid('a');
      const live: { stream: StreamSpeech | null } = { stream: null };
      const canStream = latest.settings.autoSpeak && ttsEngine !== 'local' && !liveOpenRef.current;
      const onDelta = canStream
        ? (partial: string) => {
            const shown = stripActions(partial);
            coachLastLineRef.current = shown;
            setMessages((prev) => upsertStream(prev, streamId, shown));
            for (const sentence of feed.push(partial)) {
              if (!live.stream) live.stream = startStreamFor(streamId);
              live.stream.push(sentence);
            }
          }
        : undefined;

      const body = {
        message: trimmed,
        imageBase64: attachment?.base64,
        mimeType: attachment?.mimeType,
        strictness: latest.settings.strictness || 'normal',
        memory: memoryToText(latest.agentMemory, 12),
        talkative,
        name: latest.settings.name,
        timeText: formatTime12h(wall()),
        zone: currentZone(),
        // v7: the live time block (part of day, sleep window, time to bedtime) instead of one flat sentence.
        timeRule: coachTimeRule(latest.settings, wall()),
        weather: latestWeather.tempC !== null ? `${latestWeather.tempC}°C ${latestWeather.condition}` : '',
        place: latest.settings.placeMode,
        currentPage: PAGE_LABELS[activeTabRef.current] || activeTabRef.current,
        contextSummary: buildSnapshot(),
        history: history.map((m) => ({ role: m.role, text: m.text })),
      };

      try {
        const payload = await aiRequest<{ reply?: string; actions?: AgentAction[]; provider?: string }>('/api/agent', body, 60000, { onDelta });
        if (live.stream) {
          const rest = feed.flush();
          if (rest) live.stream.push(rest);
        }

        // v6: run the model's tools for real, then (only when needed) let it phrase the TRUE outcome.
        const proposed = Array.isArray(payload.actions) ? payload.actions.filter((a) => a && AGENT_TOOL_NAMES.has(a.name)) : [];
        const firstText = payload.reply || (proposed.length ? 'On it.' : 'Locked in and ready. Tell me what you want to conquer next.');
        const aiMsgId = live.stream ? streamId : uid('a');
        const aiMsg: ChatMessage = { id: aiMsgId, role: 'assistant', text: firstText, provider: payload.provider };
        setMessages((prev) => [...prev.filter((m) => m.id !== streamId), aiMsg]);

        const outcomes = proposed.length ? await runTools(proposed, 'chat') : [];
        if (outcomes.length) {
          const actions = outcomes.filter((o) => o.ok && !o.output).map((o) => o.label);
          aiMsg.actions = actions;
          aiMsg.outcomes = outcomes;
          setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, actions, outcomes } : m)));
        }

        if (live.stream) {
          // Everything the feed saw is already queued; wait for the voice to end so Voice Talk
          // re-arms only after the coach truly finished. v6: a voice failure never wipes the reply.
          try {
            await live.stream.finish();
          } catch {
            // The text reply stands; the voice engine already reported the failure.
          }
        } else if (latest.settings.autoSpeak && aiMsg.text && !liveOpenRef.current) {
          await speakReply(aiMsgId, aiMsg.text);
        }

        // Something failed, was ambiguous, or a read tool returned data: let the model answer with the truth.
        if (outcomes.some((o) => !o.ok || Boolean(o.output))) {
          const follow = await aiRequest<{ reply?: string; provider?: string }>(
            '/api/agent',
            { ...body, history: [...history, { role: 'assistant' as const, text: firstText }], actionResults: outcomes.map(stripOutcome) },
            40000
          ).catch(() => null);
          const finalText = follow?.reply?.trim();
          if (finalText) {
            const followMsg = appendAssistant({ text: finalText, provider: follow?.provider, outcomes, actions: aiMsg.actions });
            if (latest.settings.autoSpeak && !liveOpenRef.current) await speakReply(followMsg.id, finalText);
          }
        }
      } catch (err) {
        stopStream();
        speakingIdRef.current = null;
        setSpeakingId(null);
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== streamId),
          { id: uid('e'), role: 'assistant', text: err instanceof Error ? err.message : 'Something went wrong.', error: true },
        ]);
      } finally {
        setTextThinking(false);
        busyRef.current = false;
      }
    },
    [appendAssistant, buildSnapshot, runTools, speakReply, startStreamFor, stopStream, talkative, ttsEngine]
  );
  sendMessageRef.current = sendMessage;

  const clearError = useCallback(() => setErrorMsg(''), []);

  // v8: other pages hand a request to the coach ("plan my day", "I'm going outside 2–6 pm") and
  // the user is taken to the Coach page, where the answer (and its tool calls) appear.
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;
  useEffect(
    () =>
      on('coachAsk', ({ text }) => {
        onNavigateRef.current('ai');
        void sendMessageRef.current(text, null, false);
      }),
    []
  );
  const setPhoto = useCallback((p: { dataUrl: string; base64: string; mimeType: string } | null) => setPhotoState(p), []);
  const pickPhoto = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressProofImage(file);
      const base64 = dataUrl.split(',')[1] || '';
      if (!base64) throw new Error('empty');
      setPhotoState({ dataUrl, base64, mimeType: dataUrl.match(/^data:([^;]+);/)?.[1] || 'image/jpeg' });
    } catch {
      onToastRef.current('Could not read that photo — try another one.', 'warn');
    }
  }, []);

  // ---- Gemini Live start / stop ----
  const startLive = useCallback(
    (focus: LiveFocus = { id: 'coach' }) => {
      unlockAudio();
      setErrorMsg('');
      setVoiceTalkError('');
      // One voice at a time: Voice Talk and Live cannot share the microphone.
      if (voiceTalkOnRef.current) stopVoiceTalkRef.current();
      stopAISpeech();
      liveFocusRef.current = focus;
      setLiveFocus(focus);
      const system = buildLiveSystemInstruction({
        name: settings.name,
        talkative,
        activeTask: focus.id === 'workout',
        currentPage: PAGE_LABELS[activeTabRef.current] || activeTabRef.current,
        focus,
        snapshot: buildSnapshot(),
      });
      liveConnect(system, buildOpeningCue(settings.name, focus));
    },
    [buildSnapshot, liveConnect, settings.name, stopAISpeech, talkative]
  );

  const stopLive = useCallback(() => {
    liveDisconnect();
    liveFocusRef.current = { id: 'coach' };
    setLiveFocus({ id: 'coach' });
  }, [liveDisconnect]);

  const toggleLive = useCallback(() => {
    if (liveOpenRef.current) stopLive();
    else startLive({ id: 'coach' });
  }, [startLive, stopLive]);

  const sendLiveCue = useCallback((text: string) => liveSendTextCue(text), [liveSendTextCue]);
  const pushLiveContext = useCallback((text: string) => liveSendTextCue(`[context] ${text}`), [liveSendTextCue]);

  // ---- Voice Talk (turn-based; works on every provider) ----
  const stopVoiceTalk = useCallback(() => {
    voiceTalkOnRef.current = false;
    providerStopRef.current = true;
    if (watchdogRef.current) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
    speechRecoRef.current?.abort();
    speechRecoRef.current = null;
    setVoiceTalk(false);
    setHeardText('');
    setTalkMicLevel(0);
  }, []);
  stopVoiceTalkRef.current = stopVoiceTalk;

  /** A transcript that is really the user's voice: not our own echo coming back. */
  const acceptTranscript = useCallback(
    (text: string): boolean => {
      const said = text.trim();
      if (!said) return false;
      if (looksLikeEcho(said, coachLastLineRef.current, appAudioEndedAtMs())) return false;
      emptyTurnsRef.current = 0;
      if (!busyRef.current) void sendMessage(said, undefined, true);
      return true;
    },
    [sendMessage]
  );

  /** Re-arms the mic after the coach has finished speaking, so the conversation stays hands-free. */
  const rearmVoiceTalk = useCallback(() => {
    window.setTimeout(function rearm() {
      if (!voiceTalkOnRef.current) return;
      if (busyRef.current || speakingIdRef.current || isAppAudioPlaying() || !micSafeToOpen()) {
        window.setTimeout(rearm, 400);
        return;
      }
      if (oneShotRef.current) {
        stopVoiceTalkRef.current();
        return;
      }
      voiceTalkOnRef.current = false;
      startVoiceTalkRef.current();
    }, 350);
  }, []);

  /** True when speech-to-text can run: a profile with an STT key on this device, or the bundled server (which holds the key). */
  const sttAvailable = useCallback((): boolean => hasSttProvider(getAiProfiles()) || serverAiAvailable().sttAvailable, []);
  /**
   * v7.0.1: the same check, but when the server has not been probed yet (`/api/health` was only
   * ever asked from the Settings panel) it asks first — otherwise Voice Talk refused with "add a
   * key" on a server deployment that was perfectly able to transcribe.
   */
  const sttAvailableNow = useCallback(async (): Promise<boolean> => {
    if (hasSttProvider(getAiProfiles())) return true;
    let status = serverAiAvailable();
    if (!status.checked) status = await refreshServerAiStatus();
    return status.sttAvailable;
  }, []);

  /** v5 engine 2 — record with the microphone and transcribe through the AI provider. */
  const startProviderListeningRef = useRef<() => void>(() => undefined);
  const startProviderListening = useCallback(() => {
    if (!canRecord()) {
      setVoiceTalkError('Voice Talk needs a microphone. Check the permission and try again.');
      stopVoiceTalkRef.current();
      return;
    }
    voiceTalkOnRef.current = true;
    providerStopRef.current = false;
    setVoiceTalk(true);
    setHeardText('Listening… just speak, it stops when you pause.');
    void (async () => {
      // v7: a server deployment keeps its Gemini key on the Express side — `/api/health` reports
      // `sttAvailable`, so Voice Talk must not refuse there just because no client profile has a key.
      if (!(await sttAvailableNow())) {
        if (!voiceTalkOnRef.current) return;
        setVoiceTalkError('This device has no working built-in speech engine. Add an AI key with speech-to-text (Gemini or Groq Whisper) in Settings → AI Providers and Core will transcribe your voice with it.');
        stopVoiceTalkRef.current();
        return;
      }
      // Never open the microphone while our own voice is still playing (echo) or within its tail.
      for (let i = 0; i < 50 && !micSafeToOpen(); i++) await new Promise((r) => setTimeout(r, 200));
      if (!voiceTalkOnRef.current) return;
      const rec = await recordUntil(() => providerStopRef.current, 30_000, {
        onLevel: (lvl) => setTalkMicLevel(lvl),
        onSpeechStart: () => setHeardText('Listening…'),
        openDelayMs: 250,
      });
      setTalkMicLevel(0);
      if (!voiceTalkOnRef.current) return; // the user ended Voice Talk
      if (providerStopRef.current) {
        if (rearmAfterAnnounceRef.current && !oneShotRef.current) {
          // stopped by announceSpokenLine (a reminder is speaking) — wait for it, then listen again
          rearmAfterAnnounceRef.current = false;
          rearmVoiceTalk();
        }
        return;
      }
      if (!rec) {
        setVoiceTalkError('Could not access the microphone — allow the microphone for Core and try again.');
        stopVoiceTalkRef.current();
        return;
      }
      setHeardText('Transcribing…');
      // v7: the detailed route keeps the real error and passes the spoken language as a hint.
      const { text, error } = await transcribeWithProviderDetailed(rec, settings.sttLanguage || 'en-US');
      if (!voiceTalkOnRef.current) return;
      setHeardText('');
      if (text && acceptTranscript(text)) {
        rearmVoiceTalk();
      } else if (text) {
        if (voiceTalkOnRef.current) startProviderListeningRef.current(); // our own echo — keep listening, no turn burned
      } else if (error && /no ai provider|no key|not configured|api key|503/i.test(error)) {
        setVoiceTalkError('Speech-to-text is not available on this route — add a Gemini or Groq key in Settings → AI Providers, or type your answer.');
        stopVoiceTalkRef.current();
      } else if ((rec as { tooShort?: boolean }).tooShort || rec.durationMs < 2500) {
        emptyTurnsRef.current++;
        if (emptyTurnsRef.current >= 4 && !oneShotRef.current) {
          setVoiceTalkError('Voice Talk kept hearing its own voice. Tap the mic to restart it, or use Tap-to-talk.');
          stopVoiceTalkRef.current();
        } else if (voiceTalkOnRef.current) {
          startProviderListeningRef.current();
        }
      } else {
        setVoiceTalkError('Nothing was heard. Speak a little louder, closer to the microphone.');
        stopVoiceTalkRef.current();
      }
    })();
  }, [acceptTranscript, rearmVoiceTalk, settings.sttLanguage, sttAvailableNow]);
  startProviderListeningRef.current = startProviderListening;

  const startVoiceTalk = useCallback(() => {
    const lang = settings.sttLanguage || 'en-US';
    const providerAvailable = sttAvailable();
    let started = false;
    let gotResult = false;
    // v6: show the listening state immediately — the browser engine can take a moment to start.
    voiceTalkOnRef.current = true;
    setVoiceTalk(true);
    // Watchdog: on some Android WebViews the browser engine exists but never starts. If it has not
    // started within 2.5 s, switch to the AI-provider engine instead of silently switching off.
    watchdogRef.current = window.setTimeout(() => {
      if (started || !voiceTalkOnRef.current) return;
      speechRecoRef.current?.abort();
      speechRecoRef.current = null;
      if (providerAvailable || canRecord()) startProviderListeningRef.current();
      else {
        setVoiceTalkError('The built-in speech engine did not start on this device. Add an AI key with speech-to-text in Settings → AI Providers.');
        stopVoiceTalkRef.current();
      }
    }, 2500);
    const session = listen(lang, {
      onStart: () => {
        started = true;
        if (watchdogRef.current) {
          window.clearTimeout(watchdogRef.current);
          watchdogRef.current = null;
        }
        setVoiceTalk(true);
        setHeardText('Listening…');
      },
      onInterim: (t) => setHeardText(t),
      onFinal: (said) => {
        gotResult = true;
        setHeardText('');
        if (said) {
          const accepted = acceptTranscript(said);
          if (!accepted) {
            emptyTurnsRef.current++;
            if (emptyTurnsRef.current >= 3 && !oneShotRef.current) {
              setVoiceTalkError('Voice Talk kept hearing its own voice. Tap the mic to restart it, or use Tap-to-talk.');
              stopVoiceTalkRef.current();
            }
          }
        }
      },
      onError: (msg) => setVoiceTalkError(msg),
      onEnd: () => {
        if (speechRecoRef.current !== session) return; // aborted on purpose (stop / watchdog)
        speechRecoRef.current = null;
        if (!voiceTalkOnRef.current) {
          setVoiceTalk(false);
          return;
        }
        // The engine gave up without ever starting or hearing anything → fall back to the provider.
        if (!started && !gotResult && (providerAvailable || canRecord())) {
          startProviderListeningRef.current();
          return;
        }
        rearmVoiceTalk();
      },
    });
    if (!session) {
      if (watchdogRef.current) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
      startProviderListeningRef.current();
      return;
    }
    speechRecoRef.current = session;
  }, [acceptTranscript, rearmVoiceTalk, settings.sttLanguage, sttAvailable]);
  startVoiceTalkRef.current = startVoiceTalk;

  const toggleVoiceTalk = useCallback(() => {
    unlockAudio();
    setErrorMsg('');
    setVoiceTalkError('');
    setHeardText('');
    emptyTurnsRef.current = 0;
    if (voiceTalk || voiceTalkOnRef.current) {
      stopVoiceTalk();
      return;
    }
    if (liveOpenRef.current) stopLive();
    oneShotRef.current = false;
    stopBargeIn();
    startVoiceTalk();
  }, [startVoiceTalk, stopBargeIn, stopLive, stopVoiceTalk, voiceTalk]);

  /** v5.3: Tap-to-talk — one exchange, no auto re-arm, no echo risk. */
  const tapToTalk = useCallback(() => {
    unlockAudio();
    setErrorMsg('');
    setVoiceTalkError('');
    setHeardText('');
    emptyTurnsRef.current = 0;
    if (voiceTalk || voiceTalkOnRef.current) stopVoiceTalk();
    if (liveOpenRef.current) stopLive();
    oneShotRef.current = true;
    startVoiceTalk();
  }, [startVoiceTalk, stopLive, stopVoiceTalk, voiceTalk]);

  const switchMode = useCallback(
    (next: 'live' | 'talk') => {
      if (next === 'live') {
        if (liveOpenRef.current) return;
        startLive(liveFocusRef.current.id === 'workout' ? { ...liveFocusRef.current } : { id: 'coach' });
      } else if (!(voiceTalk || voiceTalkOnRef.current)) {
        toggleVoiceTalk();
      }
    },
    [startLive, toggleVoiceTalk, voiceTalk]
  );

  // v6: tell the live model which page the user moved to, so "mark this one done" resolves.
  const lastScreenCueRef = useRef(0);
  useEffect(() => {
    if (!isLive) return;
    const now = Date.now();
    if (now - lastScreenCueRef.current < 1500) return;
    lastScreenCueRef.current = now;
    liveSendTextCue(buildScreenCue(PAGE_LABELS[activeTab] || activeTab, pageItems(activeTab, dataRef.current)));
  }, [activeTab, isLive, liveSendTextCue]);

  // v7: whatever the voice is saying right now is "our own voice" for the echo guard — including a
  // reminder that waited in the queue and only starts now.
  useEffect(() => onSpokenLineStart((text) => {
    coachLastLineRef.current = text;
  }), []);

  // ---- bridge for the app shell: reminders → live cue, context pushes, "open Coach" ----
  useEffect(() => {
    setCoachBridge({
      isLive: () => liveOpenRef.current,
      isVoiceActive: () => liveOpenRef.current || voiceTalkOnRef.current || Boolean(speakingIdRef.current),
      cue: (text) => {
        if (liveOpenRef.current) liveSendTextCue(text);
      },
      pushContext: (text) => {
        if (liveOpenRef.current) liveSendTextCue(`[context] ${text}`);
      },
      announceSpokenLine: (text) => {
        // Whatever the listener may still hear of this line must be rejected as our own voice.
        coachLastLineRef.current = text;
        if (!voiceTalkOnRef.current || liveOpenRef.current) return;
        if (speechRecoRef.current) {
          // Browser engine: a graceful stop finalises, then onEnd re-arms after the audio ends.
          speechRecoRef.current.stop();
          return;
        }
        // Provider engine: stop the recording; the loop re-arms once the line has finished.
        rearmAfterAnnounceRef.current = true;
        providerStopRef.current = true;
      },
      openCoach: () => onNavigate('ai'),
      // v8: the voice bubble / native launch action can start and stop a session from any page.
      startTalk: () => {
        if (liveOpenRef.current) return;
        if (!voiceTalkOnRef.current) startVoiceTalk();
      },
      stopVoice: () => {
        if (liveOpenRef.current) stopLive();
        if (voiceTalkOnRef.current) stopVoiceTalk();
        stopAISpeech();
      },
      isTalking: () => voiceTalkOnRef.current,
    });
    // v7: while a Live session is open the model owns the voice — every text-to-speech line in the
    // app (cues, pop-up scripts, gym lines, reminders…) is routed here instead of playing over it.
    setLiveVoiceGate({
      active: () => liveOpenRef.current,
      say: (text) => liveSendTextCue(`[context] Say this to the user now, in your own words, in one short sentence: "${text}"`),
    });
    return () => {
      setCoachBridge(null);
      setLiveVoiceGate(null);
    };
  }, [liveSendTextCue, onNavigate, startVoiceTalk, stopLive, stopVoiceTalk, stopAISpeech]);

  useEffect(
    () => () => {
      voiceTalkOnRef.current = false;
      providerStopRef.current = true;
      if (watchdogRef.current) window.clearTimeout(watchdogRef.current);
      speechRecoRef.current?.abort();
    },
    []
  );

  const mode: VoiceMode = isLive ? 'live' : voiceTalk ? 'talk' : 'off';

  const value = useMemo<CoachContextValue>(
    () => ({
      messages,
      input,
      setInput,
      sendMessage,
      textThinking,
      errorMsg,
      clearError,
      photo,
      setPhoto,
      pickPhoto,
      liveStatus: liveCoach.status,
      isLive,
      liveMicLevel: liveCoach.micLevel,
      liveUserText: liveCoach.liveUserText,
      liveModelText: liveCoach.liveModelText,
      liveError: liveCoach.error,
      liveMicMuted: liveCoach.micMuted,
      liveBusy: liveCoach.busy,
      reconnectAttempt: liveCoach.reconnectAttempt,
      startLive,
      stopLive,
      toggleLive,
      toggleMute: liveToggleMute,
      setMicMuted: liveSetMicMuted,
      interrupt: liveInterrupt,
      sendLiveCue,
      pushLiveContext,
      addUserTranscriptListener,
      addModelTranscriptListener,
      voiceTalk,
      voiceTalkError,
      heardText,
      talkMicLevel,
      startVoiceTalk,
      stopVoiceTalk,
      toggleVoiceTalk,
      tapToTalk,
      bargeIn,
      speakingId,
      spokenIndex,
      backupVoice,
      speakReply,
      stopAISpeech,
      mode,
      switchMode,
      voiceActive,
      actionLog,
      pendingConfirmation,
      confirmPending,
      cancelPending,
      undoLast,
      clearActionLog,
      settings,
      localVoices,
    }),
    [
      messages, input, sendMessage, textThinking, errorMsg, clearError, photo, setPhoto, pickPhoto,
      liveCoach.status, isLive, liveCoach.micLevel, liveCoach.liveUserText, liveCoach.liveModelText, liveCoach.error, liveCoach.micMuted, liveCoach.busy,
      liveCoach.reconnectAttempt, liveToggleMute, liveSetMicMuted, liveInterrupt,
      startLive, stopLive, toggleLive, sendLiveCue, pushLiveContext, addUserTranscriptListener, addModelTranscriptListener,
      voiceTalk, voiceTalkError, heardText, talkMicLevel, startVoiceTalk, stopVoiceTalk, toggleVoiceTalk, tapToTalk, bargeIn,
      speakingId, spokenIndex, backupVoice, speakReply, stopAISpeech, mode, switchMode, voiceActive,
      actionLog, pendingConfirmation, confirmPending, cancelPending, undoLast, clearActionLog, settings, localVoices,
    ]
  );

  return <CoachContext.Provider value={value}>{children}</CoachContext.Provider>;
};

export function useCoach(): CoachContextValue {
  const ctx = useContext(CoachContext);
  if (!ctx) throw new Error('useCoach() must be used inside <CoachProvider>');
  return ctx;
}

export { describeVoiceState, type VoiceTone, type VoiceState } from './voiceState';

