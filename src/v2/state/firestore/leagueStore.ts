/** League HQ live state for `useLeagueHQ` (D23), as a framework-free store. */
import { DIVISION_ORDER, LeagueCommands } from '../../core';
import type { Db as Firestore } from '../../data/firebase';
import { createLeagueCommands, LeagueSnapshot as RepoSnapshot, subscribeLeague } from '../../data/leagueRepo';
import { buildDivisionCard, LeagueSnapshot } from '../views';
import type { StoreClock } from './divisionStore';

export interface LeagueStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): LeagueSnapshot;
  commands: LeagueCommands;
}

const EMPTY: LeagueSnapshot = { loading: true, error: null, seasons: [], activeSeasonId: null, divisions: [], leagueAdmins: [] };

export function createLeagueStore(db: Firestore, email: string, clock: StoreClock = {}): LeagueStore {
  const now = clock.now ?? (() => Date.now());
  const listeners = new Set<() => void>();
  let repo: RepoSnapshot | null = null;
  let snapshot: LeagueSnapshot = EMPTY;
  let stop: (() => void) | null = null;

  function rebuild() {
    if (!repo || repo.loading) snapshot = EMPTY;
    else if (repo.error) snapshot = { ...EMPTY, loading: false, error: repo.error };
    else {
      const season = repo.activeSeasonId;
      snapshot = {
        loading: false,
        error: null,
        seasons: repo.seasons,
        activeSeasonId: season,
        leagueAdmins: repo.leagueAdmins,
        divisions: season ? DIVISION_ORDER.map((d) => buildDivisionCard(season, d, repo!.divisions[d], now())) : [],
      };
    }
    for (const l of [...listeners]) l();
  }

  function start() {
    const unsub = subscribeLeague(db, (s) => {
      repo = s;
      rebuild();
    });
    const timer = setInterval(() => repo && rebuild(), clock.tickMs ?? 30_000);
    stop = () => {
      unsub();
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
    commands: createLeagueCommands(db, email, () => repo, now),
  };
}
