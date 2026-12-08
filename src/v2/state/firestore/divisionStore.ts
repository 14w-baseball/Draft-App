/**
 * One division's live state for `useDraft`, as a framework-free store over the data
 * layer. Listens only while something is subscribed, re-derives on every snapshot, and
 * re-checks time-based state (coach lock) every 30 seconds before the draft starts.
 */
import type { DraftCommands } from '../../core';
import type { Db as Firestore } from '../../data/firebase';
import { createDraftCommands, DivisionData, subscribeDivision } from '../../data/draftRepo';
import type { Viewer } from '../contracts';
import { buildDraftView, DraftSnapshot, emptyDraftView } from '../views';

export interface DivisionStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): DraftSnapshot;
  commands: DraftCommands;
}

export interface StoreClock {
  now?: () => number;
  /** `navigator.onLine` in the browser. */
  isOnline?: () => boolean;
  /** Hook for online/offline events; returns an unsubscribe. */
  onConnectivityChange?: (cb: () => void) => () => void;
  /** Re-check interval for the coach lock, ms. */
  tickMs?: number;
}

export function browserConnectivity(): Required<Pick<StoreClock, 'isOnline' | 'onConnectivityChange'>> {
  return {
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    onConnectivityChange: (cb) => {
      if (typeof window === 'undefined') return () => undefined;
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
  };
}

export function createDivisionStore(db: Firestore, divisionId: string, viewer: Viewer, clock: StoreClock = {}): DivisionStore {
  const now = clock.now ?? (() => Date.now());
  const isOnline = clock.isOnline ?? (() => true);
  const listeners = new Set<() => void>();
  let data: DivisionData | null = null;
  let meta = { fromCache: false, hasPendingWrites: false };
  let error: string | null = null;
  let loading = true;
  let snapshot: DraftSnapshot = emptyDraftView(viewer, { loading: true });
  let stop: (() => void) | null = null;

  const actor = {
    email: viewer.email,
    isSuperAdmin: viewer.isSuperAdmin,
    isCommissioner: viewer.isCommissioner,
    isCoach: viewer.isCoach,
  };

  function rebuild() {
    const offline = !isOnline() || meta.fromCache;
    if (loading) snapshot = emptyDraftView(viewer, { loading: true, offline });
    else if (error || !data) snapshot = emptyDraftView(viewer, { error: error ?? 'Division not found.', offline });
    else snapshot = buildDraftView(data, viewer, now(), { offline, hasPendingWrites: meta.hasPendingWrites });
    for (const l of [...listeners]) l();
  }

  function start() {
    const unsubData = subscribeDivision(db, divisionId, actor, (s) => {
      loading = s.loading;
      error = s.error;
      data = s.data;
      meta = { fromCache: s.fromCache, hasPendingWrites: s.hasPendingWrites };
      rebuild();
    });
    const unsubNet = clock.onConnectivityChange?.(rebuild) ?? (() => undefined);
    // Only the coach lock and stage move with the clock, and neither changes once the
    // draft is running, so the board is not re-derived on a timer during the draft.
    const timer = setInterval(() => {
      if (data && data.config.phase !== 'drafting') rebuild();
    }, clock.tickMs ?? 30_000);
    stop = () => {
      unsubData();
      unsubNet();
      clearInterval(timer);
      stop = null;
    };
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (!stop) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop?.();
      };
    },
    getSnapshot: () => snapshot,
    commands: createDraftCommands(db, divisionId, actor, () => data, now),
  };
}
