import { useMemo, useSyncExternalStore } from 'react';
import type { AppHooks, UseAuthResult, UseDraftResult, UseLeagueHQResult } from '../contracts';
import { useCommandStatus } from '../useCommandStatus';
import type { MockBackend } from './mockBackend';

/**
 * Hook implementations backed by a `MockBackend`. Create once at the app root:
 *
 *   const hooks = createMockHooks(createMockBackend({ signedInAs: MOCK_COMMISSIONER }));
 *   <AppHooksProvider hooks={hooks}>…</AppHooksProvider>
 */
export function createMockHooks(backend: MockBackend): AppHooks {
  function useAuth(): UseAuthResult {
    const snap = useSyncExternalStore(backend.subscribe, backend.authSnapshot, backend.authSnapshot);
    const async = useMemo(
      () => ({
        signInWithGoogle: backend.auth.signInWithGoogle,
        sendEmailLink: backend.auth.sendEmailLink,
        signOut: backend.auth.signOut,
      }),
      [],
    );
    const { commands, status } = useCommandStatus(async);
    const anyPending = Object.values(status).find((s) => s.pending);
    const anyError = Object.values(status).find((s) => s.error);
    return {
      ...snap,
      ...commands,
      chooseRole: backend.auth.chooseRole,
      switchRole: backend.auth.switchRole,
      command: { pending: !!anyPending, error: anyError?.error ?? null },
    };
  }

  function useDraft(divisionId: string): UseDraftResult {
    const getSnapshot = useMemo(() => () => backend.draftSnapshot(divisionId), [divisionId]);
    const snap = useSyncExternalStore(backend.subscribe, getSnapshot, getSnapshot);
    const raw = useMemo(() => backend.draftCommands(divisionId), [divisionId]);
    const { commands, status } = useCommandStatus(raw);
    return { ...snap, commands, status };
  }

  function useLeagueHQ(): UseLeagueHQResult {
    const snap = useSyncExternalStore(backend.subscribe, backend.leagueSnapshot, backend.leagueSnapshot);
    const { commands, status } = useCommandStatus(backend.league);
    return { ...snap, commands, status };
  }

  return { useAuth, useDraft, useLeagueHQ };
}
