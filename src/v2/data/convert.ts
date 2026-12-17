/**
 * Conversions between Firestore documents and core types.
 *
 * Storage conventions (see the header of `firestore.v2.rules`):
 * - `draftAt`, `coachLockAt`, `seasonEnd`, `expireAt` are Firestore Timestamps; core uses epoch ms.
 * - `at`, `signedInAt`, `playersFrozenAt` are stored as epoch ms ints.
 * - Every division doc and subcollection doc carries `expireAt` (seasonEnd + 2 years, D15).
 */
import { DocumentData, Timestamp } from 'firebase/firestore';
import {
  DivisionConfig,
  DivisionMember,
  LivePick,
  Player,
  PreDraftPick,
  RoundSuggestion,
  SeasonType,
  UploadRecord,
} from '../core';

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

export function toMillis(value: unknown): number | null {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object' && typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    return (value as { toMillis(): number }).toMillis();
  }
  return null;
}

export function toTimestamp(ms: number | null | undefined): Timestamp | null {
  return typeof ms === 'number' && Number.isFinite(ms) ? Timestamp.fromMillis(ms) : null;
}

/** Default season end when none is set: 31 July (spring) or 31 December (fall), end of day UTC. */
export function defaultSeasonEnd(year: number, type: SeasonType): number {
  return type === 'SPRING' ? Date.UTC(year, 6, 31, 23, 59, 59) : Date.UTC(year, 11, 31, 23, 59, 59);
}

/**
 * The one shared `expireAt` helper (D15): season end + 2 years, and never less than
 * now + 366 days, so writes always pass the rules' "> now + 365 days" guard.
 */
export function computeExpireAt(
  config: Pick<DivisionConfig, 'seasonYear' | 'seasonType' | 'seasonEnd'>,
  now: number = Date.now(),
): Timestamp {
  const seasonEnd = config.seasonEnd ?? defaultSeasonEnd(config.seasonYear, config.seasonType);
  const twoYears = seasonEnd + 2 * YEAR_MS;
  return Timestamp.fromMillis(Math.max(twoYears, now + YEAR_MS + 24 * 60 * 60 * 1000));
}

/** Removes `undefined` values (Firestore rejects them). */
export function clean<T extends Record<string, unknown>>(data: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (v !== undefined) out[k] = v;
  return out as T;
}

// ---------------------------------------------------------------------------
// Division
// ---------------------------------------------------------------------------

export function divisionFromDoc(id: string, d: DocumentData): DivisionConfig {
  return clean({
    id,
    seasonYear: d.seasonYear,
    seasonType: d.seasonType,
    division: d.division,
    scoringProfile: d.scoringProfile,
    teams: Array.isArray(d.teams) ? d.teams : [],
    teamNames: d.teamNames,
    rounds: d.rounds,
    phase: d.phase,
    coachesCanView: d.coachesCanView === true,
    draftAt: toMillis(d.draftAt),
    coachLockAt: toMillis(d.coachLockAt),
    coachLockedEarly: d.coachLockedEarly === true,
    openedRound: typeof d.openedRound === 'number' ? d.openedRound : undefined,
    setupStep: d.setupStep === 1 || d.setupStep === 2 || d.setupStep === 3 ? d.setupStep : undefined,
    tradesOpen: d.tradesOpen === true,
    tieBreakSeed: typeof d.tieBreakSeed === 'string' ? d.tieBreakSeed : '',
    uploads: uploadsFromDoc(d.uploads),
    playersFrozenAt: typeof d.playersFrozenAt === 'number' ? d.playersFrozenAt : null,
    seasonEnd: toMillis(d.seasonEnd),
    expireAt: toMillis(d.expireAt),
  }) as DivisionConfig;
}

function uploadsFromDoc(raw: unknown): DivisionConfig['uploads'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, UploadRecord> = {};
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    const r = v as Partial<UploadRecord> | null;
    if (!r || typeof r.fileName !== 'string' || typeof r.count !== 'number') continue;
    out[key] = { fileName: r.fileName, count: r.count, at: toMillis(r.at) ?? 0, by: typeof r.by === 'string' ? r.by : '' };
  }
  return Object.keys(out).length ? out : undefined;
}

/** The full stored division doc (used on create). */
export function divisionToDoc(config: DivisionConfig, now: number = Date.now()): DocumentData {
  return clean({
    id: config.id,
    seasonYear: config.seasonYear,
    seasonType: config.seasonType,
    division: config.division,
    scoringProfile: config.scoringProfile,
    teams: config.teams,
    teamNames: config.teamNames,
    rounds: config.rounds,
    phase: config.phase,
    coachesCanView: config.coachesCanView,
    draftAt: toTimestamp(config.draftAt),
    coachLockAt: toTimestamp(config.coachLockAt),
    coachLockedEarly: config.coachLockedEarly ?? false,
    setupStep: config.setupStep,
    tradesOpen: config.tradesOpen ?? false,
    tieBreakSeed: config.tieBreakSeed,
    playersFrozenAt: config.playersFrozenAt ?? null,
    seasonEnd: toTimestamp(config.seasonEnd),
    expireAt: computeExpireAt(config, now),
  });
}

// ---------------------------------------------------------------------------
// Subcollections
// ---------------------------------------------------------------------------

export function playerFromDoc(d: DocumentData): Player {
  const { expireAt: _e, ...rest } = d;
  void _e;
  return rest as Player;
}

export function playerToDoc(player: Player, expireAt: Timestamp): DocumentData {
  return clean({ ...(player as unknown as Record<string, unknown>), expireAt });
}

export function preDraftFromDoc(d: DocumentData): PreDraftPick {
  return { slotKey: d.slotKey, round: d.round, teamId: d.teamId, playerId: d.playerId, by: d.by, at: d.at };
}

export function pickFromDoc(d: DocumentData): LivePick {
  return clean({
    n: d.n,
    round: d.round,
    teamId: d.teamId,
    playerId: d.playerId,
    linkedToPick: typeof d.linkedToPick === 'number' ? d.linkedToPick : undefined,
    by: d.by,
    at: d.at,
    conflictOverride: d.conflictOverride === true ? true : undefined,
  }) as LivePick;
}

export function memberFromDoc(d: DocumentData): DivisionMember {
  return clean({
    email: d.email,
    name: d.name,
    roles: Array.isArray(d.roles) ? d.roles : [],
    teamId: typeof d.teamId === 'string' ? d.teamId : undefined,
    signedInAt: typeof d.signedInAt === 'number' ? d.signedInAt : undefined,
  }) as DivisionMember;
}

export function suggestionFromDoc(d: DocumentData): RoundSuggestion {
  return clean({
    id: d.id,
    playerId: d.playerId,
    suggestedRound: d.suggestedRound,
    note: typeof d.note === 'string' ? d.note : undefined,
    coachEmail: d.coachEmail,
    status: d.status,
    at: d.at,
  }) as RoundSuggestion;
}
