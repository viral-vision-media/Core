/**
 * Tiny typed event bus so the agent executor (plain TS, no React) can ask screens to do things
 * (open a workout, start a breathing pattern, read a script aloud, toast…).
 */
export interface AppEvents {
  navigate: { tab: string };
  openPanic: Record<string, never>;
  openBedEscape: Record<string, never>;
  openCheckIn: { prompt?: string };
  speakNow: { text: string; style?: string };
  playScript: { scriptId: string };
  gymLaunch: { exerciseId: string | null; sets?: number; reps?: number };
  breathingLaunch: { patternIdx: number | null; cycles?: number };
  toast: { text: string; kind?: 'info' | 'success' | 'warn' };
  /** Music started by the agent — Gym/Breathing pages show a mini bar. */
  musicChanged: Record<string, never>;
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
