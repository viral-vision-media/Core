/**
 * Tiny typed event bus so the agent executor (plain TS, no React) can ask screens to do things
 * (open a workout, start a breathing pattern, read a script aloud, toast…).
 */
import type { AgentAction } from '../services/agentTools';

export interface AppEvents {
  navigate: { tab: string };
  openPanic: Record<string, never>;
  openBedEscape: Record<string, never>;
  openCheckIn: { prompt?: string };
  speakNow: { text: string; style?: string };
  playScript: { scriptId: string };
  gymLaunch: { exerciseId: string | null; sets?: number; reps?: number; autoStart?: boolean };
  breathingLaunch: { patternIdx: number | null; cycles?: number; autoStart?: boolean };
  toast: { text: string; kind?: 'info' | 'success' | 'warn' };
  /** Music started by the agent — Gym/Breathing pages show a mini bar. */
  musicChanged: Record<string, never>;
  /** v3: open the AI day planner (review + apply). */
  openPlanner: Record<string, never>;
  /** v3: AI splits a goal into tasks. */
  planGoal: { goalId: string };
  /** v3: generate a 7-day AI workout plan (Gym page listens). */
  planWorkout: { goal: string; level: string };
  /** v3: start a 20 / 90 minute nap (Timers page listens). */
  napLaunch: { minutes: number };
  /** v3: run the weekly AI review. */
  openReview: Record<string, never>;
  /** v3: weekly review card runs the AI now (buffered until the card is mounted). */
  runReview: Record<string, never>;
  /** v3: draw + share the progress card (buffered until the button is mounted). */
  shareCard: Record<string, never>;
  /** v6.1: open the universal Capture sheet (optionally for a specific proof category). */
  openCapture: { category?: string };
  /**
   * v6: a batch contains removals that were NOT executed (2+ `remove_*` tools, or one that reads
   * like "all"). `actions` holds only the held removals, so confirming re-runs exactly those with
   * `executeAgentActionsDetailed(actions, data, store, { confirmToken: 'confirmed' })`.
   */
  confirmActions: { actions: AgentAction[]; summary: string };
  /** v6: run a test of the wake alarm (`open_modal` with `modal: 'alarm_test'`). */
  alarmTest: Record<string, never>;
  /** v7: a photo-proven habit was logged without its photo — the shell offers to take it now. */
  proofPrompt: { category: string; item: string };
  /** v8: a page hands a request to the coach ("plan my day", "I'm going outside 2–6") — the Coach answers it. */
  coachAsk: { text: string };
  /** v8: start the voice coach from wherever the user is (native bubble launch, routine nudge). */
  voiceStart: Record<string, never>;
  /** v8: open the schedule page focused on a day (YYYY-MM-DD). */
  openSchedule: { date?: string };
  /** v9: the agent asks the Book Studio to run a page analysis / chapter guide (it owns the async AI call). */
  bookCommand: { action: 'analyze' | 'guide' | 'open' | 'import'; bookId?: string; pageId?: string; chapterIdx?: number };
  /** v9: run the coach's own checks right now (Home card button). */
  coachAutopilotRun: Record<string, never>;
}

/** Events fired right before a lazy page mounts are buffered until a listener drains them. */
const pending = new Map<keyof AppEvents, AppEvents[keyof AppEvents]>();

export function emitWhenReady<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void {
  pending.set(event, payload);
  emit(event, payload);
  // A mounted listener handled it right away — nothing to replay when the page remounts later.
  if (handlers.get(event)?.size) pending.delete(event);
}

/**
 * Subscribe AND replay the event that was fired just before this (lazy) page mounted. This is how
 * "start the workout" from Home / the agent reaches a page that did not exist yet.
 */
export function onOrTakePending<K extends keyof AppEvents>(event: K, handler: Handler<K>): () => void {
  const off = on(event, handler);
  const missed = takePending(event);
  if (missed !== undefined) handler(missed);
  return off;
}

export function takePending<K extends keyof AppEvents>(event: K): AppEvents[K] | undefined {
  const value = pending.get(event) as AppEvents[K] | undefined;
  pending.delete(event);
  return value;
}

type Handler<K extends keyof AppEvents> = (payload: AppEvents[K]) => void;

const handlers = new Map<keyof AppEvents, Set<Handler<keyof AppEvents>>>();

export function emit<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void {
  handlers.get(event)?.forEach((h) => {
    try {
      h(payload);
    } catch {
      // A broken listener must never break the emitter.
    }
  });
}

export function on<K extends keyof AppEvents>(event: K, handler: Handler<K>): () => void {
  const set = handlers.get(event) || new Set();
  set.add(handler as Handler<keyof AppEvents>);
  handlers.set(event, set);
  return () => {
    set.delete(handler as Handler<keyof AppEvents>);
  };
}
