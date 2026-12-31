import { useCallback, useEffect, useRef, useState } from 'react';
import type { CoreData } from '../types/core';
import type { StoreApi } from '../services/agentExecutor';
import type { AgentAction } from '../services/agentTools';

type Executor = typeof import('../services/agentExecutor').executeAgentActions;

/**
 * Stable executor for agent tool calls. The executor module is loaded lazily once `enabled`
 * (the AI page is open), reads the latest data through a ref so callbacks that capture it
 * never go stale, and queues any action that arrives before the module finished loading.
 */
export function useAgentExecutor(data: CoreData, store: StoreApi, enabled = true): (actions: AgentAction[]) => string[] {
  const dataRef = useRef(data);
  dataRef.current = data;
  const execRef = useRef<Executor | null>(null);
  const queueRef = useRef<AgentAction[][]>([]);
  const loadingRef = useRef<Promise<void> | null>(null);

  const ensure = useCallback((): Promise<void> => {
    if (execRef.current) return Promise.resolve();
    if (!loadingRef.current) {
      loadingRef.current = import('../services/agentExecutor').then((m) => {
        execRef.current = m.executeAgentActions;
        const queued = queueRef.current;
        queueRef.current = [];
        queued.forEach((actions) => m.executeAgentActions(actions, dataRef.current, store));
      });
    }
    return loadingRef.current;
  }, [store]);

  useEffect(() => {
    if (enabled) void ensure();
  }, [enabled, ensure]);

  return useCallback(
    (actions: AgentAction[]) => {
      if (execRef.current) return execRef.current(actions, dataRef.current, store);
      queueRef.current.push(actions);
      void ensure();
      return [];
    },
    [ensure, store]
  );
}

/** A clock that ticks on its own — only the consuming component re-renders (not the whole app). */
export function useNow(intervalMs: number, active = true): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, active]);
  return now;
}
