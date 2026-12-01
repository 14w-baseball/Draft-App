import {
  BoardEntry,
  DerivedDraftState,
  DivisionConfig,
  LivePick,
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
 * all pre-draft assignments for that team + all live picks made in rounds < `round`.
 */
function getTeamScoreEnteringRound(
  teamId: string,
  round: number,
  preDraftPicks: readonly PreDraftPick[],
  livePicks: readonly LivePick[],
  playerById: ReadonlyMap<string, Player>,
): number {
  let total = 0;
  for (const p of preDraftPicks) {
    if (p.teamId === teamId) {
      total += playerById.get(p.playerId)?.overall ?? 0;
    }
  }
  for (const p of livePicks) {
    if (p.teamId === teamId && p.round < round) {
      total += playerById.get(p.playerId)?.overall ?? 0;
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
  preDraftPicks: readonly PreDraftPick[],
  livePicks: readonly LivePick[],
  playerById: ReadonlyMap<string, Player>,
  preDraftSlotSet: ReadonlySet<string>,
  tieBreakByKey: ReadonlyMap<string, TieBreakResolution>,
): { order: string[]; pendingTie: PendingTie | null } {
  // Only teams without a pre-draft pick in this round participate in live picks for this round
  const participating = config.teams.filter(
    (team) => !preDraftSlotSet.has(makeSlotKey(round, team.id)),
  );

  if (participating.length === 0) {
    return { order: [], pendingTie: null };
  }

  const scored = participating
    .map((team) => ({
      teamId: team.id,
      score: getTeamScoreEnteringRound(team.id, round, preDraftPicks, livePicks, playerById),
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

    const groupKey = makeTieBreakGroupKey(group.teamIds);
    const tieKey = makeTieBreakKey(round, group.teamIds);
    const explicit = tieBreakByKey.get(tieKey);

    if (isValidTieResolution(explicit, group.teamIds)) {
      order.push(...explicit.orderedTeamIds);
      continue;
    }

    if (config.tieBreakMode === 'live_flip') {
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

    // Default: deterministic seeded order (every tied team gets its own turn)
    order.push(...seededTieOrder(group.teamIds, config.tieBreakSeed, round));
  }

  return { order, pendingTie: null };
}

/**
 * Pure, deterministic draft state machine.
 *
 * Derives the full board, team cumulative scores, available players, current round,
 * turn order, next team on the clock, pending tie-breaks, undo state, and completion
 * directly from the division config, player pool, pre-draft picks, numbered live picks,
 * and any persisted tie-break resolutions.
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

  const sortedLivePicks = [...livePicks].sort((a, b) => a.n - b.n);
  const lastLivePick =
    sortedLivePicks.length > 0 ? sortedLivePicks[sortedLivePicks.length - 1] : null;
  const nextPickNumber = lastLivePick ? lastLivePick.n + 1 : 1;

  const board: Record<string, BoardEntry> = {};
  const takenPlayerIds = new Set<string>();
  const preDraftSlotSet = new Set<string>();

  for (const p of preDraftPicks) {
    const slotKey = makeSlotKey(p.round, p.teamId);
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

  for (const p of sortedLivePicks) {
    const slotKey = makeSlotKey(p.round, p.teamId);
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

  // Current total cumulative score across all filled slots per team
  const teamScores: Record<string, number> = {};
  for (const team of config.teams) {
    teamScores[team.id] = 0;
  }
  for (const entry of Object.values(board)) {
    const overall = playerById.get(entry.playerId)?.overall ?? 0;
    teamScores[entry.teamId] = roundScore((teamScores[entry.teamId] ?? 0) + overall);
  }

  // Remaining available players sorted by overall descending, with projectedRound divided by teams.length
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

  const tieBreakByKey = new Map<string, TieBreakResolution>();
  for (const tb of tieBreaks) {
    tieBreakByKey.set(tb.key, tb);
  }

  // Find the first round with an open slot
  if (config.teams.length === 0 || config.rounds <= 0) {
    return {
      phase: config.phase,
      board,
      takenPlayerIds,
      availablePlayers,
      teamScores,
      currentRound: null,
      currentRoundOrder: [],
      upcomingTeamIds: [],
      nextTurn: null,
      pendingTie: null,
      isComplete: false,
      lastLivePick,
      canUndo: lastLivePick !== null,
    };
  }

  for (let round = 1; round <= config.rounds; round++) {
    // Skip rounds where every team already has a pre-draft or live pick
    if (config.teams.every((team) => Boolean(board[makeSlotKey(round, team.id)]))) {
      continue;
    }

    const { order, pendingTie } = resolveRoundOrder(
      round,
      config,
      preDraftPicks,
      sortedLivePicks,
      playerById,
      preDraftSlotSet,
      tieBreakByKey,
    );

    if (pendingTie) {
      // Check if any team before the tie still needs to pick
      const remainingBeforeTie = order.filter((tid) => !board[makeSlotKey(round, tid)]);
      if (remainingBeforeTie.length > 0) {
        const nextTeamId = remainingBeforeTie[0];
        return {
          phase: config.phase,
          board,
          takenPlayerIds,
          availablePlayers,
          teamScores,
          currentRound: round,
          currentRoundOrder: order,
          upcomingTeamIds: remainingBeforeTie,
          nextTurn:
            availablePlayers.length > 0
              ? {
                  nextPickNumber,
                  round,
                  teamId: nextTeamId,
                  slotKey: makeSlotKey(round, nextTeamId),
                }
              : null,
          pendingTie: null,
          isComplete: availablePlayers.length === 0,
          lastLivePick,
          canUndo: lastLivePick !== null,
        };
      }

      // If no available players left, draft is complete without needing a tie-break
      if (availablePlayers.length === 0) {
        return {
          phase: config.phase === 'drafting' ? 'complete' : config.phase,
          board,
          takenPlayerIds,
          availablePlayers,
          teamScores,
          currentRound: null,
          currentRoundOrder: [],
          upcomingTeamIds: [],
          nextTurn: null,
          pendingTie: null,
          isComplete: true,
          lastLivePick,
          canUndo: lastLivePick !== null,
        };
      }

      return {
        phase: config.phase,
        board,
        takenPlayerIds,
        availablePlayers,
        teamScores,
        currentRound: round,
        currentRoundOrder: order,
        upcomingTeamIds: [],
        nextTurn: null,
        pendingTie,
        isComplete: false,
        lastLivePick,
        canUndo: lastLivePick !== null,
      };
    }

    const remainingInRound = order.filter((tid) => !board[makeSlotKey(round, tid)]);
    if (remainingInRound.length > 0) {
      if (availablePlayers.length === 0) {
        return {
          phase: config.phase === 'drafting' ? 'complete' : config.phase,
          board,
          takenPlayerIds,
          availablePlayers,
          teamScores,
          currentRound: null,
          currentRoundOrder: [],
          upcomingTeamIds: [],
          nextTurn: null,
          pendingTie: null,
          isComplete: true,
          lastLivePick,
          canUndo: lastLivePick !== null,
        };
      }

      const nextTeamId = remainingInRound[0];
      return {
        phase: config.phase,
        board,
        takenPlayerIds,
        availablePlayers,
        teamScores,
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
        lastLivePick,
        canUndo: lastLivePick !== null,
      };
    }
  }

  // All rounds filled
  return {
    phase: config.phase === 'drafting' ? 'complete' : config.phase,
    board,
    takenPlayerIds,
    availablePlayers,
    teamScores,
    currentRound: null,
    currentRoundOrder: [],
    upcomingTeamIds: [],
    nextTurn: null,
    pendingTie: null,
    isComplete: true,
    lastLivePick,
    canUndo: lastLivePick !== null,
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
