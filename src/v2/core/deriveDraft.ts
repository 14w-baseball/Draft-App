import { draftPool } from './enrollment';
import { SCORING_PROFILES, scorePool } from './scoring';
import {
  BoardEntry,
  DerivedDraftState,
  DivisionConfig,
  DivisionScoringProfile,
  LivePick,
  LivePickPlan,
  NextTurn,
  PendingSiblings,
  Player,
  PreDraftPick,
  ScoredPlayer,
  SiblingAutoSlotResult,
  SiblingPlacement,
  Team,
  ValidationResult,
} from './types';

/** At most 2 siblings are auto-slotted per live pick (3 picks per batch, D9). */
export const MAX_AUTO_SLOTTED_SIBLINGS = 2;

/** Coaches lock 24 hours before the draft (D20). */
export const COACH_LOCK_LEAD_MS = 24 * 60 * 60 * 1000;

/** Turn-order sums are compared in integer basis points, so float drift never breaks a tie. */
const BASIS_POINTS = 10000;

export function makeSlotKey(round: number, teamId: string): string {
  return `${round}-${teamId}`;
}

export function profileFor(config: Pick<DivisionConfig, 'division' | 'scoringProfile'>): DivisionScoringProfile {
  return config.scoringProfile ?? SCORING_PROFILES[config.division];
}

/** "Team {slotIndex}" until a post-draft name is set (D17). */
export function teamDisplayName(config: Pick<DivisionConfig, 'teamNames'>, team: Team): string {
  const name = config.teamNames?.[team.id]?.trim();
  return name ? name : `Team ${team.slotIndex}`;
}

export function computeCoachLockAt(draftAt: number): number {
  return draftAt - COACH_LOCK_LEAD_MS;
}

/**
 * Whether coaches may suggest round changes right now. Mirrors the Firestore rule (D20):
 * review phase, opened to coaches, no live picks, a draft date set, before the lock,
 * and not locked early. Never applies to commissioners or admins.
 */
export function coachesCanSuggest(
  config: Pick<DivisionConfig, 'phase' | 'coachesCanView' | 'coachLockAt' | 'coachLockedEarly'>,
  now: number,
  hasLivePicks: boolean,
): boolean {
  return (
    config.phase === 'review' &&
    config.coachesCanView &&
    !hasLivePicks &&
    typeof config.coachLockAt === 'number' &&
    now < config.coachLockAt &&
    config.coachLockedEarly !== true
  );
}

/**
 * Deterministic 32-bit FNV-1a hash used for reproducible seeded tie-breaks.
 */
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Orders a group of tied teams for one round by a hash of `${seed}:${round}:${teamId}` (D1).
 * Every tied team keeps its turn; nobody is skipped and the draft never pauses.
 */
export function seededTieOrder(teamIds: readonly string[], seed: string, round: number): string[] {
  return [...teamIds].sort((a, b) => {
    const ha = fnv1a32(`${seed}:${round}:${a}`);
    const hb = fnv1a32(`${seed}:${round}:${b}`);
    if (ha !== hb) return ha - hb;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/** A pre-draft or auto-slotted sibling: the team skips its live turn in that round. */
function isFixedEntry(entry: BoardEntry | undefined): boolean {
  return entry !== undefined && (entry.source === 'pre_draft' || entry.linkedToPick !== undefined);
}

interface Snapshot {
  config: DivisionConfig;
  scoreById: ReadonlyMap<string, ScoredPlayer>;
  board: Readonly<Record<string, BoardEntry>>;
}

/**
 * A team's turn-order score entering `round` (D2), in basis points:
 * - Round 1: Min-Max sum of the team's pre-draft picks (any round).
 * - Round r ≥ 2: Min-Max sum of everything the team holds in rounds 1…r-1.
 * Unrated players count as 0.
 */
function enteringScoreBp(teamId: string, round: number, snap: Snapshot): number {
  let total = 0;
  for (const entry of Object.values(snap.board)) {
    if (entry.teamId !== teamId) continue;
    const counts = round === 1 ? entry.source === 'pre_draft' : entry.round < round;
    if (counts) total += snap.scoreById.get(entry.playerId)?.normalizedScore ?? 0;
  }
  return Math.round(total * BASIS_POINTS);
}

/**
 * Live pick order for one round: teams holding a pre-draft or sibling slot in that round
 * sit it out; lowest score picks first; ties are ordered by the seeded hash.
 */
function roundOrder(round: number, snap: Snapshot): string[] {
  const scored = snap.config.teams
    .filter((team) => !isFixedEntry(snap.board[makeSlotKey(round, team.id)]))
    .map((team) => ({ teamId: team.id, bp: enteringScoreBp(team.id, round, snap) }))
    .sort((a, b) => a.bp - b.bp);

  const order: string[] = [];
  let i = 0;
  while (i < scored.length) {
    let j = i + 1;
    while (j < scored.length && scored[j].bp === scored[i].bp) j++;
    const group = scored.slice(i, j).map((s) => s.teamId);
    order.push(...(group.length > 1 ? seededTieOrder(group, snap.config.tieBreakSeed, round) : group));
    i = j;
  }
  return order;
}

interface TurnEvaluation {
  currentRound: number | null;
  currentRoundOrder: string[];
  upcomingTeamIds: string[];
  nextTurn: NextTurn | null;
  isComplete: boolean;
}

const NO_TURN = { currentRound: null, currentRoundOrder: [], upcomingTeamIds: [], nextTurn: null };

/**
 * The current round and next team. Completion is based on filled slots (not pick count),
 * so sibling auto-slots and pre-draft picks are handled naturally.
 */
function evaluateTurn(snap: Snapshot, nextPickNumber: number, remainingAvailable: number): TurnEvaluation {
  const { config, board } = snap;
  if (config.teams.length === 0 || config.rounds <= 0) {
    return { ...NO_TURN, isComplete: false };
  }

  for (let round = 1; round <= config.rounds; round++) {
    if (config.teams.every((team) => board[makeSlotKey(round, team.id)])) continue;
    if (remainingAvailable === 0) return { ...NO_TURN, isComplete: true };

    const order = roundOrder(round, snap);
    const upcoming = order.filter((teamId) => !board[makeSlotKey(round, teamId)]);
    if (upcoming.length > 0) {
      return {
        currentRound: round,
        currentRoundOrder: order,
        upcomingTeamIds: upcoming,
        nextTurn: { nextPickNumber, round, teamId: upcoming[0], slotKey: makeSlotKey(round, upcoming[0]) },
        isComplete: false,
      };
    }
  }

  return { ...NO_TURN, isComplete: true };
}

export interface SiblingAutoSlotInput {
  config: Pick<DivisionConfig, 'rounds'>;
  /** Full pool in rank order (as `deriveDraft` returns it). */
  pool: readonly ScoredPlayer[];
  /** Board including the trigger pick. */
  board: Readonly<Record<string, BoardEntry>>;
  /** Taken players including the trigger player. */
  takenPlayerIds: ReadonlySet<string>;
  triggerPlayerId: string;
  teamId: string;
  /** Round of the trigger pick. */
  currentRound: number;
}

/**
 * Where a drafted player's undrafted siblings go on the same team (D9).
 *
 * Siblings are taken in rank order. Each goes to its frozen `fullPoolProjectedRound` when that
 * round is in the future, exists, and is open; otherwise the nearest open future round
 * searching forward, then backward. At most `MAX_AUTO_SLOTTED_SIBLINGS` are placed. A sibling
 * with no open future round, or beyond the cap, stays in the pool with a warning: the live
 * pick itself never fails.
 */
export function resolveSiblingAutoSlots(input: SiblingAutoSlotInput): SiblingAutoSlotResult {
  const { pool, board, takenPlayerIds, triggerPlayerId, teamId, currentRound } = input;
  const rounds = input.config.rounds;
  const groupId = pool.find((p) => p.id === triggerPlayerId)?.siblingGroupId?.trim();
  if (!groupId) return { placements: [], warnings: [] };

  const siblings = pool.filter(
    (p) => p.id !== triggerPlayerId && p.siblingGroupId?.trim() === groupId && !takenPlayerIds.has(p.id),
  );

  const claimed = new Set<string>();
  const isOpen = (round: number): boolean => {
    const key = makeSlotKey(round, teamId);
    return round > currentRound && round <= rounds && !board[key] && !claimed.has(key);
  };

  const placements: SiblingPlacement[] = [];
  const warnings: string[] = [];

  for (const sibling of siblings) {
    if (placements.length >= MAX_AUTO_SLOTTED_SIBLINGS) {
      warnings.push(
        `${sibling.name} stays in the pool: only ${MAX_AUTO_SLOTTED_SIBLINGS} siblings are placed automatically with one pick. Draft them by hand.`,
      );
      continue;
    }

    const target = sibling.fullPoolProjectedRound;
    let round: number | null = null;
    if (target > currentRound && target <= rounds && isOpen(target)) {
      round = target;
    }
    for (let r = Math.max(target, currentRound + 1); round === null && r <= rounds; r++) {
      if (isOpen(r)) round = r;
    }
    for (let r = Math.min(target - 1, rounds); round === null && r > currentRound; r--) {
      if (isOpen(r)) round = r;
    }

    if (round === null) {
      warnings.push(`${sibling.name} stays in the pool: this team has no open later round for a sibling.`);
      continue;
    }

    const slotKey = makeSlotKey(round, teamId);
    claimed.add(slotKey);
    placements.push({ playerId: sibling.id, round, teamId, slotKey });
  }

  return { placements, warnings };
}

/**
 * Pure, deterministic draft state machine.
 *
 * Scores the full pool, applies pre-draft picks, then replays live picks in `n` order:
 * each regular pick must be the expected turn, and the linked sibling picks that follow it
 * must be exactly what `resolveSiblingAutoSlots` expects. Occupied slots are never
 * overwritten; every anomaly goes to `integrityIssues`, which blocks further picks.
 *
 * `complete` is derived (never stored), so undoing the final pick reopens the draft.
 */
export function deriveDraft(
  config: DivisionConfig,
  allPlayers: readonly Player[],
  preDraftPicks: readonly PreDraftPick[],
  livePicks: readonly LivePick[],
): DerivedDraftState {
  // Once enrollment is uploaded, only enrolled players are in the draft (M, PR C).
  const players = draftPool(allPlayers);
  const profile = profileFor(config);
  const { players: pool, rawMin, rawMax } = scorePool(players, profile, config.teams.length);
  const scoreById = new Map<string, ScoredPlayer>(pool.map((p) => [p.id, p]));
  const teamIdSet = new Set(config.teams.map((t) => t.id));

  const board: Record<string, BoardEntry> = {};
  const takenPlayerIds = new Set<string>();
  const integrityIssues: string[] = [];
  const snap: Snapshot = { config, scoreById, board };
  const nameOf = (playerId: string) => scoreById.get(playerId)?.name ?? playerId;

  // 1. Pre-draft assignments (never overwrite an occupied slot or duplicate a player)
  for (const p of preDraftPicks) {
    const slotKey = makeSlotKey(p.round, p.teamId);
    if (!Number.isInteger(p.round) || p.round < 1 || p.round > config.rounds) {
      integrityIssues.push(
        `Pre-draft assignment for player "${p.playerId}" has invalid round ${p.round} (valid range: 1-${config.rounds}).`,
      );
    } else if (!teamIdSet.has(p.teamId)) {
      integrityIssues.push(`Pre-draft assignment at slot "${slotKey}" references unknown team "${p.teamId}".`);
    } else if (!scoreById.has(p.playerId)) {
      integrityIssues.push(`Pre-draft assignment at slot "${slotKey}" references unknown player "${p.playerId}".`);
    } else if (board[slotKey]) {
      integrityIssues.push(
        `Duplicate pre-draft assignment at already occupied slot "${slotKey}" (kept "${board[slotKey].playerId}", rejected "${p.playerId}").`,
      );
    } else if (takenPlayerIds.has(p.playerId)) {
      integrityIssues.push(`Pre-draft assignment at slot "${slotKey}" duplicates already assigned player "${p.playerId}".`);
    } else {
      board[slotKey] = { source: 'pre_draft', slotKey, round: p.round, teamId: p.teamId, playerId: p.playerId };
      takenPlayerIds.add(p.playerId);
    }
  }

  // 2. Live picks, in `n` order
  const sorted = [...livePicks].sort((a, b) => a.n - b.n);
  const lastLivePick = sorted.length > 0 ? sorted[sorted.length - 1] : null;

  let expectedN = 1;
  const checkSequence = (p: LivePick) => {
    if (p.n !== expectedN) {
      integrityIssues.push(`Live pick sequence mismatch: expected pick #${expectedN} but found #${p.n}.`);
    }
    expectedN = p.n + 1;
  };

  /** Basic slot/player checks; applies the pick to the board when they pass. */
  const tryApply = (p: LivePick): boolean => {
    const slotKey = makeSlotKey(p.round, p.teamId);
    if (!Number.isInteger(p.round) || p.round < 1 || p.round > config.rounds) {
      integrityIssues.push(`Pick #${p.n} has invalid round ${p.round} (valid range: 1-${config.rounds}).`);
      return false;
    }
    if (!teamIdSet.has(p.teamId)) {
      integrityIssues.push(`Pick #${p.n} references unknown team "${p.teamId}".`);
      return false;
    }
    if (!scoreById.has(p.playerId)) {
      integrityIssues.push(`Pick #${p.n} references unknown player "${p.playerId}".`);
      return false;
    }
    if (board[slotKey]) {
      integrityIssues.push(
        `Pick #${p.n} targets already occupied slot "${slotKey}" (held by "${board[slotKey].playerId}"); pick ignored. The commissioner should undo to resolve.`,
      );
      return false;
    }
    if (takenPlayerIds.has(p.playerId)) {
      integrityIssues.push(
        `Pick #${p.n} duplicates already drafted player "${p.playerId}"; pick ignored. The commissioner should undo to resolve.`,
      );
      return false;
    }
    const entry: BoardEntry = { source: 'live', slotKey, round: p.round, teamId: p.teamId, playerId: p.playerId, pickNumber: p.n };
    if (p.linkedToPick !== undefined) entry.linkedToPick = p.linkedToPick;
    if (p.conflictOverride !== undefined) entry.conflictOverride = p.conflictOverride;
    board[slotKey] = entry;
    takenPlayerIds.add(p.playerId);
    return true;
  };

  let pendingSiblings: PendingSiblings | null = null;
  let i = 0;
  while (i < sorted.length) {
    const trigger = sorted[i];
    checkSequence(trigger);

    if (trigger.linkedToPick !== undefined) {
      integrityIssues.push(
        `Pick #${trigger.n} is a sibling pick linked to #${trigger.linkedToPick}, but it does not directly follow that pick's group.`,
      );
      tryApply(trigger);
      i++;
      continue;
    }

    const expected = evaluateTurn(snap, trigger.n, players.length - takenPlayerIds.size);
    const applied = tryApply(trigger);
    if (applied) {
      const next = expected.nextTurn;
      if (!next || next.round !== trigger.round || next.teamId !== trigger.teamId) {
        const expectedDesc = next ? `round ${next.round} team "${next.teamId}"` : 'no open turn';
        integrityIssues.push(
          `Pick #${trigger.n} was recorded for round ${trigger.round} team "${trigger.teamId}", but engine expected ${expectedDesc}.`,
        );
      }
    }

    const expectedSiblings = applied
      ? resolveSiblingAutoSlots({
          config,
          pool,
          board,
          takenPlayerIds,
          triggerPlayerId: trigger.playerId,
          teamId: trigger.teamId,
          currentRound: trigger.round,
        }).placements
      : [];
    const triggerGroup = scoreById.get(trigger.playerId)?.siblingGroupId?.trim();

    let j = i + 1;
    let k = 0;
    while (j < sorted.length && sorted[j].linkedToPick === trigger.n) {
      const linked = sorted[j];
      checkSequence(linked);

      const linkedGroup = scoreById.get(linked.playerId)?.siblingGroupId?.trim();
      if (!triggerGroup || linkedGroup !== triggerGroup) {
        integrityIssues.push(`Sibling pick #${linked.n} (${nameOf(linked.playerId)}) is not a sibling of pick #${trigger.n}.`);
      }
      if (linked.teamId !== trigger.teamId) {
        integrityIssues.push(`Sibling pick #${linked.n} is on a different team from its trigger pick #${trigger.n}.`);
      }
      if (linked.round <= trigger.round) {
        integrityIssues.push(`Sibling pick #${linked.n} is in round ${linked.round}, not a later round than pick #${trigger.n}.`);
      }
      const want = expectedSiblings[k];
      if (!want) {
        integrityIssues.push(`Sibling pick #${linked.n} was not expected: pick #${trigger.n} places ${expectedSiblings.length} sibling(s).`);
      } else if (want.playerId !== linked.playerId || want.round !== linked.round || want.teamId !== linked.teamId) {
        integrityIssues.push(
          `Sibling pick #${linked.n} placed ${nameOf(linked.playerId)} in round ${linked.round}; expected ${nameOf(want.playerId)} in round ${want.round}.`,
        );
      }

      tryApply(linked);
      k++;
      j++;
    }

    if (k === 0 && expectedSiblings.length > 0 && j === sorted.length) {
      // The newest pick's siblings wait for "Draft to team" on the sibling card (M).
      pendingSiblings = {
        triggerPickNumber: trigger.n,
        triggerPlayerId: trigger.playerId,
        teamId: trigger.teamId,
        placements: expectedSiblings,
      };
    } else if (k < expectedSiblings.length) {
      const missing = expectedSiblings.slice(k).map((s) => `${nameOf(s.playerId)} (round ${s.round})`);
      integrityIssues.push(`Pick #${trigger.n} is missing its sibling pick(s): ${missing.join(', ')}.`);
    }

    i = j;
  }

  // 3. Unscored players (or missing pitching) no longer stop the draft (M): they rank at the
  //    bottom (or where the commissioner dragged them) and can be picked like anyone else.

  // 4. Team totals (Min-Max) for exports and audit views
  const teamScores: Record<string, number> = {};
  const teamPlayerCounts: Record<string, number> = {};
  const teamAvgScores: Record<string, number> = {};
  const totalsBp: Record<string, number> = {};
  for (const team of config.teams) {
    totalsBp[team.id] = 0;
    teamPlayerCounts[team.id] = 0;
  }
  for (const entry of Object.values(board)) {
    totalsBp[entry.teamId] += Math.round((scoreById.get(entry.playerId)?.normalizedScore ?? 0) * BASIS_POINTS);
    teamPlayerCounts[entry.teamId] += 1;
  }
  for (const team of config.teams) {
    teamScores[team.id] = totalsBp[team.id] / BASIS_POINTS;
    const count = teamPlayerCounts[team.id];
    teamAvgScores[team.id] = count > 0 ? Math.round(totalsBp[team.id] / count) / BASIS_POINTS : 0;
  }

  // 5. Remaining players and the current turn
  const availablePlayers = pool.filter((p) => !takenPlayerIds.has(p.id));
  let nextPickNumber = lastLivePick ? lastLivePick.n + 1 : 1;
  let turn: TurnEvaluation;
  if (pendingSiblings) {
    // Count the waiting siblings' slots as filled, so the order is what it will be once placed.
    const withSiblings: Record<string, BoardEntry> = { ...board };
    for (const s of pendingSiblings.placements) {
      withSiblings[s.slotKey] = {
        source: 'live',
        slotKey: s.slotKey,
        round: s.round,
        teamId: s.teamId,
        playerId: s.playerId,
        linkedToPick: pendingSiblings.triggerPickNumber, // a fixed slot: that team sits the round out
      };
    }
    nextPickNumber += pendingSiblings.placements.length;
    turn = evaluateTurn({ ...snap, board: withSiblings }, nextPickNumber, availablePlayers.length - pendingSiblings.placements.length);
  } else {
    turn = evaluateTurn(snap, nextPickNumber, availablePlayers.length);
  }

  // The draft isn't complete while a sibling still waits to be written, even if it fills the last slot.
  const isComplete = turn.isComplete && !pendingSiblings;

  // 6. Undo group: the last trigger pick and its trailing linked sibling picks
  let undoStart = sorted.length;
  while (undoStart > 0 && sorted[undoStart - 1].linkedToPick !== undefined) undoStart--;
  if (undoStart > 0) undoStart--;
  const undoGroup = sorted.slice(undoStart);

  return {
    phase: config.phase === 'drafting' && isComplete ? 'complete' : config.phase,
    pool,
    rawMin,
    rawMax,
    board,
    takenPlayerIds,
    availablePlayers,
    teamScores,
    teamPlayerCounts,
    teamAvgScores,
    currentRound: turn.currentRound,
    currentRoundOrder: turn.currentRoundOrder,
    upcomingTeamIds: turn.upcomingTeamIds,
    nextTurn: turn.nextTurn,
    isComplete,
    lastLivePick,
    undoGroup,
    canUndo: undoGroup.length > 0,
    integrityIssues,
    pendingSiblings,
  };
}

/** Siblings of `playerId` already placed on a different team than `teamId`. */
function siblingsOnOtherTeams(derived: DerivedDraftState, playerId: string, teamId: string): ScoredPlayer[] {
  const player = derived.pool.find((p) => p.id === playerId);
  const groupId = player?.siblingGroupId?.trim();
  if (!groupId) return [];
  const heldBy = new Map<string, string>();
  for (const entry of Object.values(derived.board)) heldBy.set(entry.playerId, entry.teamId);
  return derived.pool.filter(
    (p) => p.id !== playerId && p.siblingGroupId?.trim() === groupId && heldBy.has(p.id) && heldBy.get(p.id) !== teamId,
  );
}

/**
 * Pure pre-flight check before a live pick. Blocking problems set `ok: false`; anything the
 * commissioner should see but may override (a sibling already on another team) is a warning.
 */
export function validateLivePick(derived: DerivedDraftState, playerId: string): ValidationResult {
  if (derived.integrityIssues.length > 0) {
    return {
      ok: false,
      reason: `Board has integrity issues (${derived.integrityIssues[0]}). Undo or resolve before making new picks.`,
      warnings: [],
    };
  }
  if (derived.phase !== 'drafting') {
    return { ok: false, reason: `Cannot make live pick in phase "${derived.phase}".`, warnings: [] };
  }
  if (derived.pendingSiblings) {
    return { ok: false, reason: pendingSiblingsReason(derived), warnings: [] };
  }
  if (!derived.nextTurn) {
    return { ok: false, reason: 'No active turn remaining (draft is complete).', warnings: [] };
  }
  if (derived.takenPlayerIds.has(playerId)) {
    return { ok: false, reason: 'Player has already been drafted.', warnings: [] };
  }
  if (!derived.availablePlayers.some((p) => p.id === playerId)) {
    return { ok: false, reason: 'Player does not exist in this division.', warnings: [] };
  }

  const warnings = siblingsOnOtherTeams(derived, playerId, derived.nextTurn.teamId).map(
    (s) => `${s.name} (a sibling) is already on another team. Drafting here splits the family.`,
  );
  return { ok: true, warnings };
}

/** `makePick` was opened for a turn that has since been taken. */
export const STALE_TURN_MESSAGE =
  'The board moved on while this was open. Check who is on the clock and try again.';

/**
 * The round waiting for the commissioner to press Start Round N on the round card (M), or null.
 * A new round (2 and later) waits until it is started; Round 1 starts with Start draft.
 */
export function roundAwaitingStart(
  config: Pick<DivisionConfig, 'phase' | 'openedRound'>,
  derived: Pick<DerivedDraftState, 'nextTurn' | 'pendingSiblings'>,
): number | null {
  // The sibling card comes first; the round card follows once the siblings are placed.
  if (config.phase !== 'drafting' || !derived.nextTurn || derived.pendingSiblings) return null;
  const round = derived.nextTurn.round;
  return round > (config.openedRound ?? 1) ? round : null;
}

function pendingSiblingsReason(derived: DerivedDraftState): string {
  const names = (derived.pendingSiblings?.placements ?? []).map(
    (s) => derived.pool.find((p) => p.id === s.playerId)?.name ?? s.playerId,
  );
  return `Draft ${names.join(' and ')} to the team first (sibling card).`;
}

/**
 * The sibling card's "Draft to team" (M): the waiting siblings of the newest pick, as picks
 * `n+1`, `n+2` with `linkedToPick: n`, in the rounds `resolveSiblingAutoSlots` chose.
 */
export function planSiblingPicks(
  derived: DerivedDraftState,
  meta: { by: string; at: number; triggerPickNumber?: number },
): LivePickPlan {
  const pending = derived.pendingSiblings;
  if (derived.phase !== 'drafting') return { ok: false, reason: 'The draft is not running.', warnings: [], picks: [] };
  if (!pending) return { ok: false, reason: 'No sibling is waiting to be drafted.', warnings: [], picks: [] };
  if (meta.triggerPickNumber !== undefined && meta.triggerPickNumber !== pending.triggerPickNumber) {
    return { ok: false, reason: STALE_TURN_MESSAGE, warnings: [], picks: [] };
  }
  const picks: LivePick[] = pending.placements.map((s, idx) => ({
    n: pending.triggerPickNumber + idx + 1,
    round: s.round,
    teamId: s.teamId,
    playerId: s.playerId,
    linkedToPick: pending.triggerPickNumber,
    by: meta.by,
    at: meta.at,
  }));
  return { ok: true, warnings: [], picks };
}

/**
 * Plans one live pick for the team on the clock. Only the pick itself is written: a drafted
 * player's siblings then wait on the sibling card (`pendingSiblings`, `planSiblingPicks`).
 */
export function planLivePick(
  config: DivisionConfig,
  derived: DerivedDraftState,
  playerId: string,
  meta: { by: string; at: number; conflictOverride?: boolean; expectedPickNumber?: number },
): LivePickPlan {
  const check = validateLivePick(derived, playerId);
  if (!check.ok || !derived.nextTurn) return { ...check, picks: [] };

  const { nextPickNumber: n, round, teamId, slotKey } = derived.nextTurn;
  if (meta.expectedPickNumber !== undefined && meta.expectedPickNumber !== n) {
    return { ok: false, reason: STALE_TURN_MESSAGE, warnings: [], picks: [] };
  }
  const trigger: LivePick = { n, round, teamId, playerId, by: meta.by, at: meta.at };
  if (meta.conflictOverride) trigger.conflictOverride = true;

  const board = { ...derived.board, [slotKey]: { source: 'live', slotKey, round, teamId, playerId, pickNumber: n } as BoardEntry };
  const takenPlayerIds = new Set(derived.takenPlayerIds).add(playerId);
  const siblings = resolveSiblingAutoSlots({
    config,
    pool: derived.pool,
    board,
    takenPlayerIds,
    triggerPlayerId: playerId,
    teamId,
    currentRound: round,
  });

  return { ok: true, warnings: [...check.warnings, ...siblings.warnings], picks: [trigger] };
}

/**
 * Pure pre-flight guard before `review → drafting` (D10, D18). Blocks on setup problems and
 * on any unscored player or missing pitching score; warns when a family is only partly
 * pre-drafted, so the commissioner can place the rest on purpose.
 */
export function validateStartDraft(config: DivisionConfig, derived: DerivedDraftState): ValidationResult {
  const fail = (reason: string): ValidationResult => ({ ok: false, reason, warnings: [] });

  if (config.phase !== 'review') {
    return fail(`Cannot start draft from phase "${config.phase}"; expected "review".`);
  }
  if (config.teams.length === 0) return fail('Cannot start draft without at least one team.');
  if (!Number.isInteger(config.rounds) || config.rounds <= 0) return fail('Cannot start draft without at least one round.');
  if (derived.integrityIssues.length > 0) {
    return fail(`Cannot start draft with integrity issues (${derived.integrityIssues[0]}). Resolve pre-draft assignments first.`);
  }

  // Missing scores (or pitching) don't block (M): the Start draft checklist lists them and the
  // commissioner may start anyway; they rank at the bottom.

  const warnings: string[] = [];
  for (const entry of Object.values(derived.board)) {
    if (entry.source !== 'pre_draft') continue;
    const player = derived.pool.find((p) => p.id === entry.playerId);
    const groupId = player?.siblingGroupId?.trim();
    if (!player || !groupId) continue;
    for (const sibling of derived.availablePlayers) {
      if (sibling.siblingGroupId?.trim() === groupId) {
        warnings.push(`${player.name} is pre-drafted, but sibling ${sibling.name} is still in the pool.`);
      }
    }
  }

  return { ok: true, warnings };
}
