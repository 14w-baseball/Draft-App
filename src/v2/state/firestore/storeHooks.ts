/**
 * React hooks over framework-free stores. `createFirestoreHooks()` wires them to Firebase;
 * tests pass fake stores.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { DraftCommands, LeagueCommands } from '../../core';
import type { AppHooks, UseAuthResult, UseDraftResult, UseLeagueHQResult, Viewer } from '../contracts';
import { useCommandStatus } from '../useCommandStatus';
import { DraftSnapshot, emptyDraftView, LeagueSnapshot, viewerFromChoices } from '../views';
import type { AuthStore } from './authStore';
import type { DivisionStore } from './divisionStore';
import type { LeagueStore } from './leagueStore';

export interface StoreDeps {
  auth: AuthStore;
  openDivision(divisionId: string, viewer: Viewer): DivisionStore;
  openLeague(email: string): LeagueStore;
}

const noop = () => () => undefined;
const refuse = async () => ({ ok: false, reason: 'Sign in with access to this first.', warnings: [] as string[] });

/** A store that never changes: signed out, or no role here. */
function staticStore<S, C>(snapshot: S, commands: C) {
  return { subscribe: noop, getSnapshot: () => snapshot, commands };
}

/** Every command name; a `Record` so the compiler flags a command added to the contract. */
const DRAFT_NAMES: Record<keyof DraftCommands, true> = {
  makePick: true, undoLastPick: true, startDraft: true, stopDraft: true, startRound: true,
  draftSiblings: true, updateTeamNames: true, setPhase: true,
  saveTeams: true, assignPreDraft: true, placeCoachKids: true, removePreDraft: true, rerollTieBreakSeed: true, setDraftAt: true,
  setCoachLockedEarly: true, setSetupStep: true, setCoachesCanView: true, importPlayers: true, recordUpload: true, updatePlayer: true, deletePlayer: true,
  setPlayerAdjustment: true, submitRoundSuggestion: true, deleteRoundSuggestion: true, resolveRoundSuggestion: true,
};
const LEAGUE_NAMES: Record<keyof LeagueCommands, true> = {
  createSeason: true, setActiveSeason: true, createDivision: true, addCommissioner: true, removeCommissioner: true,
  addLeagueAdmin: true, removeLeagueAdmin: true, setSeasonDraftAt: true,
};
const refusing = <C,>(names: Record<keyof C, true>) =>
  Object.fromEntries(Object.keys(names).map((k) => [k, refuse])) as unknown as C;
const REFUSE_DRAFT = refusing<DraftCommands>(DRAFT_NAMES);
const REFUSE_LEAGUE = refusing<LeagueCommands>(LEAGUE_NAMES);

export function createStoreHooks(deps: StoreDeps): AppHooks {
  const { auth } = deps;
  /** Stores are cached per division + viewer so re-renders reuse one listener. */
  const divisionStores = new Map<string, DivisionStore>();
  const leagueStores = new Map<string, LeagueStore>();

  function useAuthSnapshot() {
    return useSyncExternalStore(auth.subscribe, auth.getSnapshot, auth.getSnapshot);
  }

  function useAuth(): UseAuthResult {
    const snap = useAuthSnapshot();
    const async = useMemo(
      () => ({
        signInWithGoogle: auth.actions.signInWithGoogle,
        sendEmailLink: auth.actions.sendEmailLink,
        confirmEmailLink: auth.actions.confirmEmailLink,
        signOut: auth.actions.signOut,
      }),
      [],
    );
    const { commands, latest, reset } = useCommandStatus(async);
    const cancelEmailLink = useCallback(() => {
      reset();
      auth.actions.cancelEmailLink();
    }, [reset]);
    return {
      ...snap,
      ...commands,
      cancelEmailLink,
      chooseRole: auth.actions.chooseRole,
      switchRole: auth.actions.switchRole,
      command: latest,
    };
  }

  function useDraft(divisionId: string): UseDraftResult {
    const a = useAuthSnapshot();
    const email = a.user?.email ?? '';
    const viewer = useMemo(() => viewerFromChoices(email, a.choices, divisionId), [email, a.choices, divisionId]);
    const key = `${divisionId}|${JSON.stringify(viewer)}`;
    const store = useMemo(() => {
      if (a.status === 'loading') return staticStore(emptyDraftView(viewer, { loading: true }), REFUSE_DRAFT);
      if (!a.user) return staticStore(emptyDraftView(viewer, { error: 'Sign in to see this division.' }), REFUSE_DRAFT);
      if (!viewer.canManage && !viewer.isCoach) {
        return staticStore(emptyDraftView(viewer, { error: 'You do not have access to this division.' }), REFUSE_DRAFT);
      }
      let s = divisionStores.get(key);
      if (!s) {
        s = deps.openDivision(divisionId, viewer);
        divisionStores.set(key, s);
      }
      return s;
    }, [key, a.status, !!a.user]);
    const snap: DraftSnapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const { commands, status } = useCommandStatus(store.commands);
    return { ...snap, commands, status };
  }

  function useLeagueHQ(): UseLeagueHQResult {
    const a = useAuthSnapshot();
    const email = a.user?.email ?? '';
    const isAdmin = a.choices.some((c) => c.role === 'super_admin');
    const store = useMemo(() => {
      const empty: LeagueSnapshot = { loading: false, error: null, seasons: [], activeSeasonId: null, divisions: [], leagueAdmins: [] };
      if (a.status === 'loading') return staticStore({ ...empty, loading: true }, REFUSE_LEAGUE);
      if (!isAdmin) return staticStore({ ...empty, error: 'League HQ is for league admins.' }, REFUSE_LEAGUE);
      let s = leagueStores.get(email);
      if (!s) {
        s = deps.openLeague(email);
        leagueStores.set(email, s);
      }
      return s;
    }, [email, isAdmin, a.status]);
    const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
    const { commands, status } = useCommandStatus(store.commands);
    return { ...snap, commands, status };
  }

  return { useAuth, useDraft, useLeagueHQ };
}
