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
}

export interface VoiceState {
  label: string;
  tone: VoiceTone;
}

/**
 * v6: one label per voice state so the UI never looks "dead" — Muted, Reconnecting, Thinking/Doing,
 * Speaking and Listening each read differently on the Coach page and the floating bar.
 */
export function describeVoiceState(c: VoiceStateInput): VoiceState {
  if (c.liveStatus === 'reconnecting') return { label: `Reconnecting${c.reconnectAttempt ? ` (try ${c.reconnectAttempt})` : ''}…`, tone: 'warn' };
  if (c.liveStatus === 'connecting') return { label: 'Connecting…', tone: 'busy' };
  if (c.isLive && c.liveBusy) return { label: 'Doing it…', tone: 'busy' };
  if (c.isLive && c.liveStatus === 'speaking') return { label: 'Speaking — talk to interrupt', tone: 'live' };
  if (c.isLive && c.liveMicMuted) return { label: 'Muted — mic paused', tone: 'muted' };
  if (c.isLive) return { label: 'Listening', tone: 'live' };
  if (c.voiceTalk) return { label: c.heardText && c.heardText !== 'Listening…' ? `Heard: ${c.heardText}` : 'Voice Talk — listening', tone: 'talk' };
  if (c.textThinking) return { label: 'Thinking…', tone: 'busy' };
  if (c.speakingId) return { label: 'Speaking', tone: 'live' };
  return { label: 'Voice off', tone: 'idle' };
}
