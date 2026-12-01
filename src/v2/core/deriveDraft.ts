import {
  BoardEntry,
  DerivedDraftState,
  DivisionConfig,
  LivePick,
  NextTurn,
  PendingTie,
  Player,
  PreDraftPick,
  TieBreakResolution,
} from './types';

export function makeSlotKey(round: number, teamId: string): string {
  return `${round}-${teamId}`;
}

export function makeTieBreakGroupKey(teamIds: readonly string[]): string {
  return [...teamIds].sort().join(',');
}

export function makeTieBreakKey(round: number, teamIds: readonly string[]): string {
  return `${round}_${makeTieBreakGroupKey(teamIds)}`;
}

/**
 * Rounds scores to integer hundredths so IEEE-754 float drift
 * (e.g., 4.1 + 4.2 = 8.300000000000001) never breaks exact score ties.
 */
function toScoreCents(score: number): number {
  return Math.round(score * 100);
}

function roundScore(score: number): number {
  return Math.round(score * 100) / 100;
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
 * Deterministically orders a group of tied team IDs for a given round using `seed`.
 * Every team in the tied group is preserved in the returned list (no team is ever skipped).
 */
export function seededTieOrder(
  teamIds: readonly string[],
  seed: string,
  round: number,
): string[] {
  return [...teamIds].sort((a, b) => {
    const ha = fnv1a32(`${seed}:${round}:${a}`);
    const hb = fnv1a32(`${seed}:${round}:${b}`);
    if (ha !== hb) return ha - hb;
    return a.localeCompare(b);
  });
}

function isValidTieResolution(
  resolution: TieBreakResolution | undefined,
  tiedTeamIds: readonly string[],
): resolution is TieBreakResolution {
  if (!resolution) return false;
  if (resolution.orderedTeamIds.length !== tiedTeamIds.length) return false;
  const expected = new Set(tiedTeamIds);
  const seen = new Set<string>();
  for (const id of resolution.orderedTeamIds) {
    if (!expected.has(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return seen.size === expected.size;
}

/**
 * Computes a team's cumulative score entering `round`:
 * all valid pre-draft assignments for that team + all valid live picks made in rounds < `round`.
 */
function getTeamScoreEnteringRound(
  teamId: string,
  round: number,
  board: Readonly<Record<string, BoardEntry>>,
  playerById: ReadonlyMap<string, Player>,
): number {
  let total = 0;
  for (const entry of Object.values(board)) {
    if (entry.teamId !== teamId) continue;
    if (entry.source === 'pre_draft' || entry.round < round) {
      total += playerById.get(entry.playerId)?.overall ?? 0;
    }
  }
  return roundScore(total);
}

/**
 * Resolves the live pick order for a single round across all teams that do NOT already
 * hold a pre-draft pick in that round.
 *
 * - Lowest cumulative score picks first.
 * - Score ties are grouped and either resolved via an explicit `TieBreakResolution`,
 *   resolved deterministically via `tieBreakSeed` (`seeded` mode), or surfaced as a
 *   `pendingTie` (`live_flip` mode) so every connected admin screen sees the prompt.
 */
function resolveRoundOrder(
  round: number,
  config: DivisionConfig,
  board: Readonly<Record<string, BoardEntry>>,
  playerById: ReadonlyMap<string, Player>,
  preDraftSlotSet: ReadonlySet<string>,
  tieBreakByKey: ReadonlyMap<string, TieBreakResolution>,
): { order: string[]; pendingTie: PendingTie | null } {
  const participating = config.teams.filter(
    (team) => !preDraftSlotSet.has(makeSlotKey(round, team.id)),
  );

  if (participating.length === 0) {
    return { order: [], pendingTie: null };
  }

  const scored = participating
    .map((team) => ({
      teamId: team.id,
      score: getTeamScoreEnteringRound(team.id, round, board, playerById),
    }))
    .sort((a, b) => {
      const diff = toScoreCents(a.score) - toScoreCents(b.score);
      if (diff !== 0) return diff;
      return a.teamId.localeCompare(b.teamId);
    });

  // Group teams with identical rounded scores
  const groups: Array<{ score: number; teamIds: string[] }> = [];
  for (const entry of scored) {
    const prev = groups[groups.length - 1];
    if (prev && toScoreCents(prev.score) === toScoreCents(entry.score)) {
      prev.teamIds.push(entry.teamId);
    } else {
      groups.push({ score: entry.score, teamIds: [entry.teamId] });
    }
  }

  const order: string[] = [];

  for (const group of groups) {
    if (group.teamIds.length === 1) {
      order.push(group.teamIds[0]);
      continue;
    }

    if (config.tieBreakMode === 'live_flip') {
      const groupKey = makeTieBreakGroupKey(group.teamIds);
      const tieKey = makeTieBreakKey(round, group.teamIds);
      const explicit = tieBreakByKey.get(tieKey);

      if (isValidTieResolution(explicit, group.teamIds)) {
        order.push(...explicit.orderedTeamIds);
        continue;
      }

      return {
        order,
        pendingTie: {
          key: tieKey,
          round,
          groupKey,
          score: group.score,
          tiedTeamIds: [...group.teamIds],
        },
      };
    }

    // Default (`seeded`): deterministic seeded order (ignores stored tieBreaks)
    order.push(...seededTieOrder(group.teamIds, config.tieBreakSeed, round));
  }

  return { order, pendingTie: null };
}

interface TurnEvaluation {
  currentRound: number | null;
  currentRoundOrder: string[];
  upcomingTeamIds: string[];
  nextTurn: NextTurn | null;
  pendingTie: PendingTie | null;
  isComplete: boolean;
}

/**
 * Evaluates the current round, turn order, next turn, pending tie, and completion
 * given the current board snapshot and remaining available player count.
 */
function evaluateTurn(
  config: DivisionConfig,
  board: Readonly<Record<string, BoardEntry>>,
  playerById: ReadonlyMap<string, Player>,
  preDraftSlotSet: ReadonlySet<string>,
  tieBreakByKey: ReadonlyMap<string, TieBreakResolution>,
  nextPickNumber: number,
  remainingAvailableCount: number,
): TurnEvaluation {
  if (config.teams.length === 0 || config.rounds <= 0) {
    return {
      currentRound: null,
      currentRoundOrder: [],
      upcomingTeamIds: [],
      nextTurn: null,
      pendingTie: null,
      isComplete: false,
    };
  }

  for (let round = 1; round <= config.rounds; round++) {
    // Skip rounds where every team already has a pre-draft or live pick
    if (config.teams.every((team) => Boolean(board[makeSlotKey(round, team.id)]))) {
      continue;
    }

    if (remainingAvailableCount === 0) {
      return {
        currentRound: null,
        currentRoundOrder: [],
        upcomingTeamIds: [],
        nextTurn: null,
        pendingTie: null,
        isComplete: true,
      };
    }

    const { order, pendingTie } = resolveRoundOrder(
      round,
      config,
      board,
      playerById,
      preDraftSlotSet,
      tieBreakByKey,
    );

    if (pendingTie) {
      const remainingBeforeTie = order.filter((tid) => !board[makeSlotKey(round, tid)]);
      if (remainingBeforeTie.length > 0) {
        const nextTeamId = remainingBeforeTie[0];
        return {
          currentRound: round,
          currentRoundOrder: order,
          upcomingTeamIds: remainingBeforeTie,
          nextTurn: {
            nextPickNumber,
            round,
            teamId: nextTeamId,
            slotKey: makeSlotKey(round, nextTeamId),
          },
          pendingTie: null,
          isComplete: false,
        };
      }

      return {
        currentRound: round,
        currentRoundOrder: order,
        upcomingTeamIds: [],
        nextTurn: null,
        pendingTie,
        isComplete: false,
      };
    }

    const remainingInRound = order.filter((tid) => !board[makeSlotKey(round, tid)]);
    if (remainingInRound.length > 0) {
      const nextTeamId = remainingInRound[0];
      return {
        currentRound: round,
        currentRoundOrder: order,
        upcomingTeamIds: remainingInRound,
        nextTurn: {
          nextPickNumber,
          round,
          teamId: nextTeamId,
          slotKey: makeSlotKey(round, nextTeamId),
        },
        pendingTie: null,
        isComplete: false,
      };
    }
  }

  return {
    currentRound: null,
    currentRoundOrder: [],
    upcomingTeamIds: [],
    nextTurn: null,
    pendingTie: null,
    isComplete: true,
  };
}

/**
 * Pure, deterministic draft state machine.
 *
 * Replays pre-draft assignments and sequentially numbered live picks in `n` order,
 * validating slot uniqueness, player uniqueness, round bounds, team existence, and
 * turn order without ever silently overwriting an occupied slot.
 *
 * `complete` is derived (never stored in Firestore) so undoing the final pick
 * immediately reopens the draft in `drafting` phase without an extra phase write.
 */
export function deriveDraft(
  config: DivisionConfig,
  players: readonly Player[],
  preDraftPicks: readonly PreDraftPick[],
  livePicks: readonly LivePick[],
  tieBreaks: readonly TieBreakResolution[] = [],
): DerivedDraftState {
  const playerById = new Map<string, Player>();
  for (const player of players) {
    playerById.set(player.id, player);
  }

  const teamIdSet = new Set<string>(config.teams.map((t) => t.id));
  const tieBreakByKey = new Map<string, TieBreakResolution>();
  for (const tb of tieBreaks) {
    tieBreakByKey.set(tb.key, tb);
  }

  const board: Record<string, BoardEntry> = {};
  const takenPlayerIds = new Set<string>();
  const preDraftSlotSet = new Set<string>();
  const integrityIssues: string[] = [];

  // 1. Validate & apply pre-draft assignments (never overwrite occupied slots or duplicate players)
  for (const p of preDraftPicks) {
    const slotKey = makeSlotKey(p.round, p.teamId);
    if (!Number.isInteger(p.round) || p.round < 1 || p.round > config.rounds) {
      integrityIssues.push(
        `Pre-draft assignment for player "${p.playerId}" has invalid round ${p.round} (valid range: 1-${config.rounds}).`,
      );
      continue;
    }
    if (!teamIdSet.has(p.teamId)) {
      integrityIssues.push(
        `Pre-draft assignment at slot "${slotKey}" references unknown team "${p.teamId}".`,
      );
      continue;
    }
    if (!playerById.has(p.playerId)) {
      integrityIssues.push(
        `Pre-draft assignment at slot "${slotKey}" references unknown player "${p.playerId}".`,
      );
      continue;
    }
    if (board[slotKey]) {
      integrityIssues.push(
        `Duplicate pre-draft assignment at already occupied slot "${slotKey}" (kept "${board[slotKey].playerId}", rejected "${p.playerId}").`,
      );
      continue;
    }
    if (takenPlayerIds.has(p.playerId)) {
      integrityIssues.push(
        `Pre-draft assignment at slot "${slotKey}" duplicates already assigned player "${p.playerId}".`,
      );
      continue;
    }

    board[slotKey] = {
      source: 'pre_draft',
      slotKey,
      round: p.round,
      teamId: p.teamId,
      playerId: p.playerId,
    };
    preDraftSlotSet.add(slotKey);
    takenPlayerIds.add(p.playerId);
  }

  // 2. Replay live picks sequentially in `n` order, verifying integrity at every step
  const sortedLivePicks = [...livePicks].sort((a, b) => a.n - b.n);
  const lastLivePick =
    sortedLivePicks.length > 0 ? sortedLivePicks[sortedLivePicks.length - 1] : null;

  let expectedN = 1;
  for (const p of sortedLivePicks) {
    const slotKey = makeSlotKey(p.round, p.teamId);

    if (p.n !== expectedN) {
      integrityIssues.push(
        `Live pick sequence mismatch: expected pick #${expectedN} but found #${p.n}.`,
      );
    }
    expectedN = p.n + 1;

    if (!Number.isInteger(p.round) || p.round < 1 || p.round > config.rounds) {
      integrityIssues.push(
        `Pick #${p.n} has invalid round ${p.round} (valid range: 1-${config.rounds}).`,
      );
      continue;
    }
    if (!teamIdSet.has(p.teamId)) {
      integrityIssues.push(`Pick #${p.n} references unknown team "${p.teamId}".`);
      continue;
    }
    if (!playerById.has(p.playerId)) {
      integrityIssues.push(`Pick #${p.n} references unknown player "${p.playerId}".`);
      continue;
    }
    if (board[slotKey]) {
      integrityIssues.push(
        `Pick #${p.n} targets already occupied slot "${slotKey}" (held by "${board[slotKey].playerId}"); pick ignored—commissioner should undo to resolve.`,
      );
      continue;
    }
    if (takenPlayerIds.has(p.playerId)) {
      integrityIssues.push(
        `Pick #${p.n} duplicates already drafted player "${p.playerId}"; pick ignored—commissioner should undo to resolve.`,
      );
      continue;
    }

    // Check against expected turn before applying this pick
    const remainingBefore = players.length - takenPlayerIds.size;
    const expectedTurn = evaluateTurn(
      config,
      board,
      playerById,
      preDraftSlotSet,
      tieBreakByKey,
      p.n,
      remainingBefore,
    );

    if (expectedTurn.pendingTie) {
      integrityIssues.push(
        `Pick #${p.n} (${slotKey}) was recorded while round ${expectedTurn.pendingTie.round} had an unresolved tie (${expectedTurn.pendingTie.tiedTeamIds.join(', ')}).`,
      );
    } else if (
      !expectedTurn.nextTurn ||
      expectedTurn.nextTurn.round !== p.round ||
      expectedTurn.nextTurn.teamId !== p.teamId
    ) {
      const expectedDesc = expectedTurn.nextTurn
        ? `round ${expectedTurn.nextTurn.round} team "${expectedTurn.nextTurn.teamId}"`
        : 'no open turn';
      integrityIssues.push(
        `Pick #${p.n} was recorded for round ${p.round} team "${p.teamId}", but engine expected ${expectedDesc}.`,
      );
    }

    board[slotKey] = {
      source: 'live',
      slotKey,
      round: p.round,
      teamId: p.teamId,
      playerId: p.playerId,
      pickNumber: p.n,
      conflictOverride: p.conflictOverride,
    };
    takenPlayerIds.add(p.playerId);
  }

  // 3. Compute team cumulative scores across all valid entries on the board
  const teamScores: Record<string, number> = {};
  for (const team of config.teams) {
    teamScores[team.id] = 0;
  }
  for (const entry of Object.values(board)) {
    const overall = playerById.get(entry.playerId)?.overall ?? 0;
    teamScores[entry.teamId] = roundScore((teamScores[entry.teamId] ?? 0) + overall);
  }

  // 4. Compute remaining available players sorted by overall desc, with projectedRound divided by teams.length
  const teamCount = Math.max(1, config.teams.length);
  const availablePlayers = players
    .filter((p) => !takenPlayerIds.has(p.id))
    .sort((a, b) => {
      if (b.overall !== a.overall) return b.overall - a.overall;
      return a.name.localeCompare(b.name);
    })
    .map((p, idx) => ({
      ...p,
      projectedRound: Math.floor(idx / teamCount) + 1,
    }));

  // 5. Evaluate current turn and derived phase
  const nextPickNumber = lastLivePick ? lastLivePick.n + 1 : 1;
  const turn = evaluateTurn(
    config,
    board,
    playerById,
    preDraftSlotSet,
    tieBreakByKey,
    nextPickNumber,
    availablePlayers.length,
  );

  const derivedPhase =
    config.phase === 'drafting' && turn.isComplete ? 'complete' : config.phase;

  return {
    phase: derivedPhase,
    board,
    takenPlayerIds,
    availablePlayers,
    teamScores,
    currentRound: turn.currentRound,
    currentRoundOrder: turn.currentRoundOrder,
    upcomingTeamIds: turn.upcomingTeamIds,
    nextTurn: turn.nextTurn,
    pendingTie: turn.pendingTie,
    isComplete: turn.isComplete,
    lastLivePick,
    canUndo: lastLivePick !== null,
    integrityIssues,
  };
}

export interface PickValidationResult {
  ok: boolean;
  reason?: string;
}

/**
 * Pure pre-flight validator before submitting a live pick write to Firestore.
 */
export function validateLivePick(
  derived: DerivedDraftState,
  playerId: string,
): PickValidationResult {
  if (derived.integrityIssues.length > 0) {
    return {
      ok: false,
      reason: `Board has integrity issues (${derived.integrityIssues[0]}). Undo or resolve before making new picks.`,
    };
  }
  if (derived.phase !== 'drafting') {
    return { ok: false, reason: `Cannot make live pick in phase "${derived.phase}".` };
  }
  if (derived.pendingTie) {
    return { ok: false, reason: 'A score tie must be resolved before the next pick.' };
  }
  if (!derived.nextTurn) {
    return { ok: false, reason: 'No active turn remaining (draft is complete).' };
  }
  if (derived.takenPlayerIds.has(playerId)) {
    return { ok: false, reason: 'Player has already been drafted.' };
  }
  if (!derived.availablePlayers.some((p) => p.id === playerId)) {
    return { ok: false, reason: 'Player does not exist in this division.' };
  }
  return { ok: true };
}

/**
 * Pure pre-flight guard before transitioning a division from `review` to `drafting`.
 * Prevents locking the draft when setup edits (e.g., lowering `rounds`, removing a team,
 * or orphaned pre-draft slots) left any integrity issues.
 */
export function validateStartDraft(
  config: DivisionConfig,
  derived: DerivedDraftState,
): PickValidationResult {
  if (config.phase !== 'review') {
    return { ok: false, reason: `Cannot start draft from phase "${config.phase}"; expected "review".` };
  }
  if (config.teams.length === 0) {
    return { ok: false, reason: 'Cannot start draft without at least one team.' };
  }
  if (!Number.isInteger(config.rounds) || config.rounds <= 0) {
    return { ok: false, reason: 'Cannot start draft without at least one round.' };
  }
  if (derived.integrityIssues.length > 0) {
    return {
      ok: false,
      reason: `Cannot start draft with integrity issues (${derived.integrityIssues[0]}). Resolve pre-draft assignments first.`,
    };
  }
  return { ok: true };
}
