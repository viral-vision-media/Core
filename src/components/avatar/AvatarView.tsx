import React, { useEffect, useRef, useState } from 'react';
import { AvatarRenderer, type AvatarStatus, type CameraPreset } from '../../utils/avatar/renderer';
import { computeAvatarState, type AvatarState } from '../../utils/avatar/engine';
import { useCoach } from '../../coach/CoachProvider';
import type { CoreData } from '../../types/core';
import { useTodayKey, wallMinutes } from '../../utils/clock';
import { parseHm } from '../../utils/routineTimeline';

/** Recomputes the avatar state when the data or the minute changes (the face depends on the time of day). */
export function useAvatarState(data: CoreData): AvatarState {
  const today = useTodayKey();
  const [nowMin, setNowMin] = useState(() => wallMinutes());
  useEffect(() => {
    const id = window.setInterval(() => setNowMin(wallMinutes()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return computeAvatarState(data, { today, nowMin, wakeMin: parseHm(data.settings.wakeTime, 6 * 60), bedMin: parseHm(data.settings.bedTime, 22 * 60 + 30) }, data.avatar?.profile || null);
}

/**
 * The 3D view. One renderer is shared by every instance (Home card and Avatar page): the most
 * recently mounted view owns the canvas, so there is never more than one WebGL context.
 */
export const AvatarView: React.FC<{
  data: CoreData;
  state: AvatarState;
  className?: string;
  camera?: CameraPreset;
  /** Override morphs (preview presets). */
  morphs?: Record<string, number>;
  onStatus?: (status: AvatarStatus, error: string | null) => void;
  onReady?: (renderer: AvatarRenderer) => void;
}> = ({ data, state, className = '', camera = 'front', morphs, onStatus, onReady }) => {
  const host = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<AvatarRenderer | null>(null);
  const [status, setStatus] = useState<AvatarStatus>('idle');
  const coach = useCoach();

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const renderer = AvatarRenderer.shared();
    rendererRef.current = renderer;
    const offStatus = renderer.onChange(() => {
      setStatus(renderer.status);
      onStatus?.(renderer.status, renderer.error);
    });
    const unmount = renderer.mount(el);
    onReady?.(renderer);
    return () => {
      offStatus();
      unmount();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The body / face state.
  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    if (morphs) r.setState(morphs, 0.6);
    else r.setState(state.morphs, 0.9);
    r.setMood(state.mood);
  }, [state, morphs]);

  // Look + skin.
  useEffect(() => {
    rendererRef.current?.setLook({ ...(data.avatar?.look || {}), skin: data.avatar?.look?.skin || state.skin });
  }, [data.avatar?.look, state.skin]);

  useEffect(() => {
    rendererRef.current?.setCamera(camera);
  }, [camera]);

  // Lip-sync with the coach.
  const speakingId = coach?.speakingId ?? null;
  const spokenIndex = coach?.spokenIndex ?? -1;
  useEffect(() => {
    rendererRef.current?.setTalking(Boolean(speakingId));
  }, [speakingId]);
  useEffect(() => {
    if (spokenIndex >= 0) rendererRef.current?.talkPulse();
  }, [spokenIndex]);

  return (
    <div ref={host} className={`relative w-full h-full ${className}`} role="img" aria-label={`Your avatar — form ${state.score}/100`}>
      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-slate-500 dark:text-slate-400">Loading your avatar…</div>
      )}
    </div>
  );
};
