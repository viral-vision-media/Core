import type { LiveCoachStatus } from '../hooks/useGeminiLiveCoach';

export type VoiceTone = 'live' | 'talk' | 'busy' | 'muted' | 'warn' | 'idle';

/** The slice of coach state needed to describe the voice session (keeps this module React-free and testable). */
export interface VoiceStateInput {
  liveStatus: LiveCoachStatus;
  isLive: boolean;
  liveBusy: boolean;
  liveMicMuted: boolean;
  reconnectAttempt: number;
  voiceTalk: boolean;
  heardText: string;
  textThinking: boolean;
  speakingId: string | null;
  /** v10: why Voice Talk stopped (or what the browser engine complained about before the provider engine took over). */
  voiceTalkError?: string;
}

export interface VoiceState {
  label: string;
  tone: VoiceTone;
}

/** v10: the status lines Voice Talk writes into `heardText` while it is not hearing words. */
export const TALK_STATUS_LINES: ReadonlySet<string> = new Set(['Listening…', 'Listening… just speak, it stops when you pause.', 'Transcribing…']);

/** True when `heardText` is one of Voice Talk's own status lines rather than something the user said. */
export function isTalkStatusLine(text: string): boolean {
  return TALK_STATUS_LINES.has(text.trim());
}

/**
 * v6: one label per voice state so the UI never looks "dead" — Muted, Reconnecting, Thinking/Doing,
 * Speaking and Listening each read differently on the Coach page and the floating bar.
 *
 * v10: Voice Talk's own status lines ("Listening…", "Transcribing…") are labelled as that status,
 * never as "Heard: Listening…", and a Voice Talk that stopped with an error says so instead of
 * falling through to "Voice off".
 */
export function describeVoiceState(c: VoiceStateInput): VoiceState {
  if (c.liveStatus === 'reconnecting') return { label: `Reconnecting${c.reconnectAttempt ? ` (try ${c.reconnectAttempt})` : ''}…`, tone: 'warn' };
  if (c.liveStatus === 'connecting') return { label: 'Connecting…', tone: 'busy' };
  if (c.isLive && c.liveBusy) return { label: 'Doing it…', tone: 'busy' };
  if (c.isLive && c.liveStatus === 'speaking') return { label: 'Speaking — talk to interrupt', tone: 'live' };
  if (c.isLive && c.liveMicMuted) return { label: 'Muted — mic paused', tone: 'muted' };
  if (c.isLive) return { label: 'Listening', tone: 'live' };
  if (c.voiceTalk) {
    if (c.voiceTalkError) return { label: 'Voice Talk — needs attention', tone: 'warn' };
    const heard = (c.heardText || '').trim();
    if (heard === 'Transcribing…') return { label: 'Voice Talk — transcribing', tone: 'busy' };
    if (!heard || isTalkStatusLine(heard)) return { label: 'Voice Talk — listening', tone: 'talk' };
    return { label: `Heard: ${heard}`, tone: 'talk' };
  }
  if (c.voiceTalkError) return { label: 'Voice Talk stopped', tone: 'warn' };
  if (c.textThinking) return { label: 'Thinking…', tone: 'busy' };
  if (c.speakingId) return { label: 'Speaking', tone: 'live' };
  return { label: 'Voice off', tone: 'idle' };
}
