import { parseDays } from './days';
import {
  DayOfWeek,
  DivisionId,
  DivisionScoringProfile,
  Player,
  Rating,
  ScoredPlayer,
} from './types';

/** Standard weights per division (D3). */
export const SCORING_PROFILES: Readonly<Record<DivisionId, DivisionScoringProfile>> = {
  aa: {
    weights: { hitting: 0.4, fielding: 0.3, throwing: 0.2, baserunning: 0.1, pitching: 0 },
    hasPitching: false,
    hasCatching: false,
    newToDivisionPenalty: 1,
  },
  aaa: {
    weights: { hitting: 0.3, fielding: 0.2, throwing: 0.1, baserunning: 0.1, pitching: 0.3 },
    hasPitching: true,
    hasCatching: true,
    newToDivisionPenalty: 1,
  },
  majors: {
    weights: { hitting: 0.3, fielding: 0.2, throwing: 0.1, baserunning: 0.1, pitching: 0.3 },
    hasPitching: true,
    hasCatching: true,
    newToDivisionPenalty: 1,
  },
  pony: {
    weights: { hitting: 0.3, fielding: 0.2, throwing: 0.1, baserunning: 0.1, pitching: 0.3 },
    hasPitching: true,
    hasCatching: true,
    newToDivisionPenalty: 1,
  },
};

/** Ratings and adjustments are kept to 4 decimals so float drift never changes a rank. */
export function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** A usable 1–5 rating, or `null` (missing, blank, zero or not a number). */
export function asRating(value: unknown): Rating {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Average of the rated values, or `null` when none is rated. */
function averageRated(...values: Rating[]): number | null {
  const rated = values.map(asRating).filter((v): v is number => v !== null);
  if (rated.length === 0) return null;
  return rated.reduce((sum, v) => sum + v, 0) / rated.length;
}

export type PitchingKind = 'cannot' | 'rated' | 'unknown';

/**
 * Classifies the pitcher status (D18).
 * - "Cannot Pitch" / "No" → `cannot` (pitching counts as 1, whatever numbers are there).
 * - "Pitched" / "Can Pitch, But Did Not Pitch" / "Yes" → `rated`.
 * - Anything else (blank) → `unknown`; numbers are used if present.
 */
export function classifyPitcherStatus(status: string | null | undefined): PitchingKind {
  const s = (status ?? '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (s.includes('cannot') || s.includes("can't") || s === 'no' || s === 'n') return 'cannot';
  if (s.includes('pitch') || s === 'yes' || s === 'y') return 'rated';
  return 'unknown';
}

/** Pitching average for scoring, or `null` when it still needs an evaluation. */
export function pitchingAverage(player: Pick<Player, 'pitcherStatus' | 'speedP' | 'strikesP'>): number | null {
  if (classifyPitcherStatus(player.pitcherStatus) === 'cannot') return 1;
  return averageRated(player.speedP, player.strikesP);
}

export interface PlayerScore {
  rawOverall: number | null;
  needsPitchingEval: boolean;
}

/**
 * Weighted rating for one player under a division profile.
 *
 * Unrated skills are left out and the remaining weights are scaled up to 100%, so an
 * unrated pitching score never becomes 1 and never produces `NaN` (D18). A player with
 * no rated skill at all gets `rawOverall: null`. The new-to-division penalty applies
 * only to a rated player.
 */
export function scorePlayer(player: Player, profile: DivisionScoringProfile): PlayerScore {
  const parts: Array<[weight: number, value: number | null]> = [
    [profile.weights.hitting, averageRated(player.powerH, player.contactH)],
    [profile.weights.fielding, averageRated(player.infieldF, player.outfieldF)],
    [profile.weights.throwing, averageRated(player.accuracyT, player.powerT)],
    [profile.weights.baserunning, averageRated(player.speedB, player.aggrB)],
  ];

  let needsPitchingEval = false;
  if (profile.hasPitching && profile.weights.pitching > 0) {
    const pitching = pitchingAverage(player);
    needsPitchingEval = pitching === null;
    parts.push([profile.weights.pitching, pitching]);
  }

  let weighted = 0;
  let weightUsed = 0;
  for (const [weight, value] of parts) {
    if (weight > 0 && value !== null) {
      weighted += weight * value;
      weightUsed += weight;
    }
  }

  if (weightUsed === 0) {
    return { rawOverall: null, needsPitchingEval };
  }

  let rawOverall = weighted / weightUsed;
  if (player.newToDivision) rawOverall -= profile.newToDivisionPenalty;
  return { rawOverall: round4(rawOverall), needsPitchingEval };
}

/** A–Z key for unrated players: last name, then the full name (M). */
function alphaKey(name: string | undefined): string {
  const parts = (name ?? '').trim().toLowerCase().split(/\s+/);
  return `${parts[parts.length - 1] ?? ''} ${parts.join(' ')}`;
}

/** Sorts by effective rating desc; unrated last, A–Z by last name (M); remaining ties by immutable `id`. */
function compareByEffective(
  a: { id: string; effectiveRating: number | null; name?: string },
  b: { id: string; effectiveRating: number | null; name?: string },
): number {
  if (a.effectiveRating === null && b.effectiveRating !== null) return 1;
  if (b.effectiveRating === null && a.effectiveRating !== null) return -1;
  if (a.effectiveRating !== null && b.effectiveRating !== null && a.effectiveRating !== b.effectiveRating) {
    return b.effectiveRating - a.effectiveRating;
  }
  if (a.effectiveRating === null && b.effectiveRating === null) {
    const ka = alphaKey(a.name);
    const kb = alphaKey(b.name);
    if (ka !== kb) return ka < kb ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface ScoredPool {
  /** Every player, in full-pool rank order. */
  players: ScoredPlayer[];
  rawMin: number | null;
  rawMax: number | null;
}

/**
 * Scores the whole division pool (D11, D13):
 * - `effectiveRating = rawOverall + commishAdjustment`.
 * - Min-Max uses the pool's **unadjusted** range, so moving one player never changes
 *   anyone else's Min-Max: `clamp((effective - rawMin) / (rawMax - rawMin || 1), 0, 1)`.
 * - Unrated players are left out of the range and rank last, A–Z by last name. One the
 *   commissioner dragged up (M) takes the rating they were dropped at (`commishAdjustment`,
 *   on a base of 0) and ranks there like anyone else; they still count as missing scores.
 * - `fullPoolProjectedRound = floor(rank / teamCount) + 1`.
 */
export function scorePool(
  players: readonly Player[],
  profile: DivisionScoringProfile,
  teamCount: number,
): ScoredPool {
  const divisor = Math.max(1, Math.floor(teamCount));

  const scored = players.map((player) => {
    const { rawOverall, needsPitchingEval } = scorePlayer(player, profile);
    const adjustment = typeof player.commishAdjustment === 'number' && Number.isFinite(player.commishAdjustment)
      ? player.commishAdjustment
      : 0;
    const placed = typeof player.commishAdjustment === 'number' && Number.isFinite(player.commishAdjustment) && player.commishAdjustment !== 0;
    const effectiveRating = rawOverall === null ? (placed ? round4(adjustment) : null) : round4(rawOverall + adjustment);
    return { ...player, rawOverall, effectiveRating, needsPitchingEval };
  });

  const rated = scored.map((p) => p.rawOverall).filter((v): v is number => v !== null);
  const rawMin = rated.length > 0 ? Math.min(...rated) : null;
  const rawMax = rated.length > 0 ? Math.max(...rated) : null;
  const range = rawMin !== null && rawMax !== null ? rawMax - rawMin || 1 : 1;

  const ranked = [...scored].sort(compareByEffective);

  return {
    rawMin,
    rawMax,
    players: ranked.map((p, rank) => ({
      ...p,
      normalizedScore:
        p.effectiveRating === null || rawMin === null
          ? null
          : round4(clamp01((p.effectiveRating - rawMin) / range)),
      fullPoolRank: rank,
      fullPoolProjectedRound: Math.floor(rank / divisor) + 1,
    })),
  };
}

/** Gap used above the top player or below the last rated player when dragging past the end. */
export const RERANK_EDGE_STEP = 0.1;

/**
 * Drag-to-rerank (D13): the adjustment that puts a player's effective rating halfway
 * between the neighbours they were dropped between. Pass `null` for a missing
 * neighbour (dropped at the very top or bottom). Raw ratings never change.
 */
export function computeAdjustmentBetweenNeighbors(
  prevEffective: number | null,
  nextEffective: number | null,
  rawOverall: number,
): number {
  let target: number;
  if (prevEffective !== null && nextEffective !== null) {
    target = (prevEffective + nextEffective) / 2;
  } else if (prevEffective !== null) {
    target = prevEffective - RERANK_EDGE_STEP;
  } else if (nextEffective !== null) {
    target = nextEffective + RERANK_EDGE_STEP;
  } else {
    return 0;
  }
  return round4(target - rawOverall);
}

/**
 * "Move to Round X" (D13): the adjustment that lands a player in `targetRound` with the
 * smallest move. Moving up lands at the bottom of the round; moving down lands at the top.
 * Works for rated players and unscored players (`rawOverall === null`, placed on a base of 0).
 * Returns `null` for an unknown player or a round outside what adjustments can reach.
 */
export function computeAdjustmentForTargetRound(
  pool: readonly ScoredPlayer[],
  playerId: string,
  targetRound: number,
  teamCount: number,
): number | null {
  const divisor = Math.max(1, Math.floor(teamCount));
  const player = pool.find((p) => p.id === playerId);
  if (!player) return null;
  if (!Number.isInteger(targetRound) || targetRound < 1) return null;

  const allOthers = pool.filter((p) => p.id !== playerId);
  const currentRound = player.fullPoolProjectedRound;
  if (targetRound === currentRound) return player.commishAdjustment ?? 0;

  // Mirror scorePool: an unscored player with adjustment 0 reverts to unplaced (effectiveRating: null).
  const effectiveFor = (adjustment: number): number | null =>
    player.rawOverall === null
      ? adjustment !== 0
        ? round4(adjustment)
        : null
      : round4(player.rawOverall + adjustment);
  const roundFor = (adjustment: number): number => {
    const candidate = { id: playerId, name: player.name, effectiveRating: effectiveFor(adjustment) };
    const rank = allOthers.filter((o) => compareByEffective(o, candidate) < 0).length;
    return Math.floor(rank / divisor) + 1;
  };

  const others = allOthers.filter((p) => p.effectiveRating !== null);
  const movingUp = targetRound < currentRound;
  const minIndex = (targetRound - 1) * divisor;
  if (minIndex > others.length) {
    return player.rawOverall === null && roundFor(0) === targetRound ? 0 : null;
  }
  const index = movingUp ? Math.min(targetRound * divisor - 1, others.length) : minIndex;

  const prev = index > 0 ? others[index - 1].effectiveRating : null;
  const next = index < others.length ? others[index].effectiveRating : null;
  const base = computeAdjustmentBetweenNeighbors(prev, next, player.rawOverall ?? 0);

  // When both neighbours share one rating (or an unscored player lands at exact 0), nudge by
  // the smallest stored step (0.0001) and keep whichever lands in `targetRound`.
  const nudges = movingUp ? [0, 0.0001, -0.0001] : [0, -0.0001, 0.0001];
  for (const nudge of nudges) {
    const adjustment = round4(base + nudge);
    if (roundFor(adjustment) === targetRound) return adjustment;
  }
  if (player.rawOverall === null && base === 0) return movingUp ? 0.0001 : -0.0001;
  return base;
}

// ---------------------------------------------------------------------------
// Import helper: raw sheet rows -> stored Player docs with stable UUIDs.
// ---------------------------------------------------------------------------

export interface RawPlayerInput {
  id?: string;
  name: string;
  availabilityRaw?: string;
  unavailableDays?: DayOfWeek[];
  powerH?: Rating;
  contactH?: Rating;
  infieldF?: Rating;
  outfieldF?: Rating;
  accuracyT?: Rating;
  powerT?: Rating;
  speedB?: Rating;
  aggrB?: Rating;
  pitcherStatus?: string;
  speedP?: Rating;
  strikesP?: Rating;
  isCatcher?: boolean | string;
  awareness?: string;
  maturity?: string;
  newToDivision?: boolean | string;
  siblingGroupId?: string;
  potentialFieldPosition?: string;
  potentialDraftPick?: string;
  notes?: string;
  specialNeeds?: string;
  scoreSource?: string;
}

function isTruthyFlag(val: boolean | string | undefined, extraKeyword?: string): boolean {
  if (typeof val === 'boolean') return val;
  if (!val) return false;
  const lower = val.trim().toLowerCase();
  if (lower === 'yes' || lower === 'true' || lower === 'y' || lower === '1') return true;
  if (extraKeyword && lower.includes(extraKeyword)) return true;
  return false;
}

export interface ProcessPlayersOptions {
  /** Existing players, to keep UUIDs stable across re-imports (matched by normalized name). */
  existingPlayers?: readonly Pick<Player, 'id' | 'name'>[];
  /** Injectable ID generator for deterministic tests (defaults to crypto.randomUUID). */
  generateId?: () => string;
}

function normalizeNameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function defaultGenerateId(): string {
  return crypto.randomUUID();
}

/**
 * Normalizes raw rows into stored `Player` docs: stable UUIDs, parsed day enums, and
 * ratings kept as `null` when blank (never defaulted to 1). Scores are not stored;
 * `scorePool` derives them.
 */
export function processPlayers(
  rawPlayers: readonly RawPlayerInput[],
  options: ProcessPlayersOptions = {},
): Player[] {
  const generateId = options.generateId ?? defaultGenerateId;

  // Existing IDs by normalized name (ambiguous names are never auto-matched)
  const existingByName = new Map<string, string | null>();
  for (const existing of options.existingPlayers ?? []) {
    const key = normalizeNameKey(existing.name);
    existingByName.set(key, existingByName.has(key) ? null : existing.id);
  }

  const usedIds = new Set<string>();

  return rawPlayers.map((raw) => {
    const name = raw.name.trim() || 'Unnamed Player';
    const matchedId = existingByName.get(normalizeNameKey(name));

    let id = raw.id ?? (matchedId && !usedIds.has(matchedId) ? matchedId : generateId());
    while (usedIds.has(id)) id = generateId();
    usedIds.add(id);

    const availabilityRaw = raw.availabilityRaw?.trim() || 'None';

    const player: Player = {
      id,
      name,
      unavailableDays: raw.unavailableDays ?? parseDays(availabilityRaw),
      availabilityRaw,
      powerH: asRating(raw.powerH),
      contactH: asRating(raw.contactH),
      infieldF: asRating(raw.infieldF),
      outfieldF: asRating(raw.outfieldF),
      accuracyT: asRating(raw.accuracyT),
      powerT: asRating(raw.powerT),
      speedB: asRating(raw.speedB),
      aggrB: asRating(raw.aggrB),
      pitcherStatus: raw.pitcherStatus?.trim() ?? '',
      speedP: asRating(raw.speedP),
      strikesP: asRating(raw.strikesP),
      isCatcher: isTruthyFlag(raw.isCatcher, 'catch'),
      newToDivision: isTruthyFlag(raw.newToDivision, 'new to'),
      potentialFieldPosition: raw.potentialFieldPosition?.trim() || '',
      potentialDraftPick: raw.potentialDraftPick?.trim() || '',
      notes: raw.notes?.trim() || '',
      specialNeeds: raw.specialNeeds?.trim() || '',
    };
    if (raw.awareness?.trim()) player.awareness = raw.awareness.trim();
    if (raw.maturity?.trim()) player.maturity = raw.maturity.trim();
    if (raw.siblingGroupId?.trim()) player.siblingGroupId = raw.siblingGroupId.trim();
    if (raw.scoreSource?.trim()) player.scoreSource = raw.scoreSource.trim();
    return player;
  });
}
