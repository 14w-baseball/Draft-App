/**
 * League HQ (D23): seasons, divisions, commissioners and league admins. Super admins only;
 * the rules refuse everyone else.
 */
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  Firestore,
  FirestoreError,
  getDoc,
  onSnapshot,
  runTransaction,
  setDoc,
  Unsubscribe,
  updateDoc,
} from 'firebase/firestore';
import {
  blankTeams,
  computeCoachLockAt,
  DIVISION_ORDER,
  DivisionConfig,
  DivisionId,
  DivisionMember,
  divisionDocId,
  Player,
  RoundSuggestion,
  SeasonType,
  seasonId as makeSeasonId,
  seasonLabel,
  resolveDivisionSetup,
} from '../core';
import type { CommandResult, LeagueCommands, SeasonSummary } from '../core';
import { clean, computeExpireAt, toTimestamp, defaultSeasonEnd, divisionFromDoc, divisionToDoc, memberFromDoc, playerFromDoc, suggestionFromDoc } from './convert';
import { friendlyError, isEmail } from './draftRepo';

const ok: CommandResult = { ok: true, warnings: [] };
const fail = (reason: string): CommandResult => ({ ok: false, reason, warnings: [] });

export interface LeagueDivisionData {
  config: DivisionConfig;
  players: Player[];
  members: DivisionMember[];
  suggestions: RoundSuggestion[];
}

export interface LeagueSnapshot {
  loading: boolean;
  error: string | null;
  activeSeasonId: string | null;
  seasons: SeasonSummary[];
  leagueAdmins: string[];
  /** Divisions that exist in the active season, keyed by division. */
  divisions: Partial<Record<DivisionId, LeagueDivisionData>>;
}

/**
 * Listens to `config/app` and, for the active season, each existing division with its
 * players, members and suggestions (what the division cards summarise).
 */
export function subscribeLeague(db: Firestore, onChange: (snap: LeagueSnapshot) => void): Unsubscribe {
  let state: LeagueSnapshot = { loading: true, error: null, activeSeasonId: null, seasons: [], leagueAdmins: [], divisions: {} };
  let seasonUnsubs: Unsubscribe[] = [];
  const emit = () => onChange(state);
  const onError = (e: FirestoreError) => {
    state = { ...state, loading: false, error: e.code === 'permission-denied' ? 'League HQ is for league admins.' : friendlyError(e) };
    emit();
  };

  const watchSeason = (season: string | null) => {
    seasonUnsubs.forEach((u) => u());
    seasonUnsubs = [];
    state = { ...state, divisions: {} };
    if (!season) return;
    for (const division of DIVISION_ORDER) {
      const id = divisionDocId(season, division);
      const parts: Partial<LeagueDivisionData> = { players: [], members: [], suggestions: [] };
      const put = () => {
        const divisions = { ...state.divisions };
        if (parts.config) divisions[division] = parts as LeagueDivisionData;
        else delete divisions[division];
        state = { ...state, divisions };
        emit();
      };
      seasonUnsubs.push(
        onSnapshot(doc(db, `divisions/${id}`), (s) => {
          parts.config = s.exists() ? divisionFromDoc(s.id, s.data()) : undefined;
          put();
        }, onError),
        onSnapshot(collection(db, `divisions/${id}/players`), (s) => {
          parts.players = s.docs.map((d) => playerFromDoc(d.data()));
          put();
        }, onError),
        onSnapshot(collection(db, `divisions/${id}/members`), (s) => {
          parts.members = s.docs.map((d) => memberFromDoc(d.data()));
          put();
        }, onError),
        onSnapshot(collection(db, `divisions/${id}/roundSuggestions`), (s) => {
          parts.suggestions = s.docs.map((d) => suggestionFromDoc(d.data()));
          put();
        }, onError),
      );
    }
  };

  const appUnsub = onSnapshot(
    doc(db, 'config/app'),
    (s) => {
      const d = s.data() ?? {};
      const active = typeof d.activeSeasonId === 'string' ? d.activeSeasonId : null;
      const changed = active !== state.activeSeasonId;
      state = {
        ...state,
        loading: false,
        error: null,
        activeSeasonId: active,
        seasons: Array.isArray(d.seasons) ? d.seasons : [],
        leagueAdmins: Array.isArray(d.superAdminEmails) ? d.superAdminEmails : [],
      };
      if (changed) watchSeason(active);
      emit();
    },
    onError,
  );
  return () => {
    appUnsub();
    seasonUnsubs.forEach((u) => u());
  };
}

export function createLeagueCommands(
  db: Firestore,
  actorEmail: string,
  getSnapshot: () => LeagueSnapshot | null,
  now: () => number = () => Date.now(),
): LeagueCommands {
  const appRef = doc(db, 'config/app');
  const attempt = async (fn: () => Promise<CommandResult>): Promise<CommandResult> => {
    try {
      return await fn();
    } catch (e) {
      return fail(friendlyError(e, 'Only a league admin can do that.'));
    }
  };
  const memberRef = (divisionId: string, email: string) => doc(db, `divisions/${divisionId}/members/${email}`);
  const divisionConfig = async (divisionId: string): Promise<DivisionConfig | null> => {
    const s = await getDoc(doc(db, `divisions/${divisionId}`));
    return s.exists() ? divisionFromDoc(s.id, s.data()) : null;
  };

  const addCommissionerTo = async (divisionId: string, name: string, email: string): Promise<CommandResult> => {
    const clean_ = email.trim().toLowerCase();
    if (!isEmail(clean_)) return fail('Enter a valid email address.');
    if (!name.trim()) return fail('Enter a name.');
    const config = await divisionConfig(divisionId);
    if (!config) return fail('Division not found.');
    const existing = await getDoc(memberRef(divisionId, clean_));
    const roles: string[] = existing.data()?.roles ?? [];
    if (roles.includes('commissioner')) return fail('Already a commissioner here.');
    await setDoc(
      memberRef(divisionId, clean_),
      clean({
        ...(existing.data() ?? {}),
        email: clean_,
        name: existing.data()?.name ?? name.trim(),
        roles: [...roles, 'commissioner'],
        expireAt: computeExpireAt(config, now()),
      }),
    );
    return ok;
  };

  return {
    createSeason: (year: number, type: SeasonType) =>
      attempt(async () => {
        if (!Number.isInteger(year) || year < 2000 || year > 2100) return fail('Enter a valid year.');
        const id = makeSeasonId(year, type);
        return runTransaction(db, async (tx) => {
          const app = await tx.get(appRef);
          const seasons: SeasonSummary[] = app.data()?.seasons ?? [];
          if (seasons.some((s) => s.id === id)) return fail('That season already exists.');
          const next = [...seasons, { id, year, type, label: seasonLabel(year, type) }].sort((a, b) => b.id.localeCompare(a.id));
          tx.set(appRef, { seasons: next }, { merge: true });
          return ok;
        });
      }),

    // Checks the stored seasons, not the listener's snapshot: "Create season" activates the new
    // season right after writing it, before the snapshot has caught up.
    setActiveSeason: (season) =>
      attempt(() =>
        runTransaction(db, async (tx) => {
          const app = await tx.get(appRef);
          const seasons: SeasonSummary[] = app.data()?.seasons ?? [];
          if (!seasons.some((s) => s.id === season)) return fail('Unknown season.');
          tx.update(appRef, { activeSeasonId: season });
          return ok;
        }),
      ),

    createDivision: (division, options) =>
      attempt(async () => {
        const setup = resolveDivisionSetup(options);
        if (!setup.ok) return fail(setup.reason);
        const snap = getSnapshot();
        const season = snap?.seasons.find((s) => s.id === snap.activeSeasonId);
        if (!season) return fail('Pick a season first.');
        const id = divisionDocId(season.id, division);
        if (await divisionConfig(id)) return fail('That division already exists this season.');
        const bytes = new Uint8Array(8);
        globalThis.crypto.getRandomValues(bytes);
        const draftAt = typeof season.draftAt === 'number' ? season.draftAt : null;
        const config: DivisionConfig = {
          id,
          seasonYear: season.year,
          seasonType: season.type,
          division,
          teams: blankTeams(setup.value.teamCount, () => globalThis.crypto.randomUUID()),
          rounds: setup.value.rounds,
          phase: 'setup',
          coachesCanView: false,
          tradesOpen: false,
          draftAt,
          coachLockAt: draftAt === null ? null : computeCoachLockAt(draftAt),
          seasonEnd: defaultSeasonEnd(season.year, season.type),
          tieBreakSeed: Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''),
        };
        await setDoc(doc(db, `divisions/${id}`), divisionToDoc(config, now()));
        const c = setup.value.commissioner;
        if (!c) return ok;
        const added = await addCommissionerTo(id, c.name, c.email);
        return added.ok ? ok : fail(`Division created, but the commissioner wasn't added: ${added.reason ?? 'unknown error'}`);
      }),

    setSeasonDraftAt: (seasonId, draftAt) =>
      attempt(async () => {
        if (draftAt !== null && !Number.isFinite(draftAt)) return fail('Pick a valid date and time.');
        const known = await runTransaction(db, async (tx) => {
          const app = await tx.get(appRef);
          const seasons: SeasonSummary[] = app.data()?.seasons ?? [];
          if (!seasons.some((s) => s.id === seasonId)) return false;
          tx.update(appRef, { seasons: seasons.map((s) => (s.id === seasonId ? { ...s, draftAt } : s)) });
          return true;
        });
        if (!known) return fail('Unknown season.');
        // Each division keeps its own copy, which drives its coach lock and the rules (D20).
        // Divisions that have started drafting keep theirs; the rules refuse the change anyway.
        const warnings: string[] = [];
        for (const division of DIVISION_ORDER) {
          const config = await divisionConfig(divisionDocId(seasonId, division));
          if (!config) continue;
          if (config.phase !== 'setup' && config.phase !== 'review') {
            warnings.push(`${division.toUpperCase()} has started drafting, so its draft time wasn't changed.`);
            continue;
          }
          try {
            await updateDoc(doc(db, `divisions/${config.id}`), {
              draftAt: toTimestamp(draftAt),
              coachLockAt: draftAt === null ? null : toTimestamp(computeCoachLockAt(draftAt)),
              expireAt: computeExpireAt(config, now()),
            });
          } catch (e) {
            warnings.push(`${division.toUpperCase()}: ${friendlyError(e, "its draft time couldn't be updated.")}`);
          }
        }
        return { ok: true, warnings };
      }),

    addCommissioner: (divisionId, name, email) => attempt(() => addCommissionerTo(divisionId, name, email)),

    removeCommissioner: (divisionId, email) =>
      attempt(async () => {
        const clean_ = email.trim().toLowerCase();
        const config = await divisionConfig(divisionId);
        if (!config) return fail('Division not found.');
        const existing = await getDoc(memberRef(divisionId, clean_));
        const roles: string[] = existing.data()?.roles ?? [];
        if (!roles.includes('commissioner')) return fail('Not a commissioner here.');
        const rest = roles.filter((r) => r !== 'commissioner');
        if (rest.length === 0) await deleteDoc(memberRef(divisionId, clean_));
        else await updateDoc(memberRef(divisionId, clean_), { roles: rest, expireAt: computeExpireAt(config, now()) });
        return ok;
      }),

    addLeagueAdmin: (email) =>
      attempt(async () => {
        const clean_ = email.trim().toLowerCase();
        if (!isEmail(clean_)) return fail('Enter a valid email address.');
        if ((getSnapshot()?.leagueAdmins ?? []).includes(clean_)) return fail('Already a league admin.');
        await updateDoc(appRef, { superAdminEmails: arrayUnion(clean_) });
        return ok;
      }),

    removeLeagueAdmin: (email) =>
      attempt(async () => {
        const clean_ = email.trim().toLowerCase();
        const admins = getSnapshot()?.leagueAdmins ?? [];
        if (!admins.includes(clean_)) return fail('Not a league admin.');
        if (admins.length === 1) return fail('Keep at least one league admin.');
        if (clean_ === actorEmail) return fail('Ask another league admin to remove you.');
        await updateDoc(appRef, { superAdminEmails: arrayRemove(clean_) });
        return ok;
      }),
  };
}
