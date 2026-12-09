/**
 * Coaches' kids follow the ranking (M, PR B). A coach's kid is placed on their parent's team
 * only; their round is always their current projected round. When the commissioner re-ranks
 * (or scores change), the placements move with it. Pure.
 */
import { makeSlotKey } from './deriveDraft';
import type { PreDraftPick, ScoredPlayer } from './types';

export interface CoachKidPlacement {
  playerId: string;
  teamId: string;
}

export interface PlannedCoachKid extends CoachKidPlacement {
  round: number;
  slotKey: string;
}

/**
 * The round each coach's kid belongs in: their projected round (clamped to the board). When
 * two kids on one team project to the same round, the higher-ranked keeps it and the other
 * takes the nearest open round on that team, later rounds first. Kids that fit nowhere are
 * left out (more kids than rounds on one team).
 */
export function planCoachKidRounds(
  pool: readonly ScoredPlayer[],
  placements: readonly CoachKidPlacement[],
  rounds: number,
): PlannedCoachKid[] {
  const byId = new Map(pool.map((p) => [p.id, p]));
  const ordered = placements
    .filter((k) => byId.has(k.playerId))
    .sort((a, b) => byId.get(a.playerId)!.fullPoolRank - byId.get(b.playerId)!.fullPoolRank);
  const used = new Set<string>();
  const out: PlannedCoachKid[] = [];
  for (const k of ordered) {
    const preferred = Math.max(1, Math.min(rounds, byId.get(k.playerId)!.fullPoolProjectedRound));
    const round = nearestOpenRound(preferred, rounds, (r) => used.has(makeSlotKey(r, k.teamId)));
    if (round === null) continue;
    const slotKey = makeSlotKey(round, k.teamId);
    used.add(slotKey);
    out.push({ ...k, round, slotKey });
  }
  return out;
}

function nearestOpenRound(preferred: number, rounds: number, taken: (r: number) => boolean): number | null {
  if (!taken(preferred)) return preferred;
  for (let d = 1; d < rounds; d++) {
    if (preferred + d <= rounds && !taken(preferred + d)) return preferred + d;
    if (preferred - d >= 1 && !taken(preferred - d)) return preferred - d;
  }
  return null;
}

export interface CoachKidMoves {
  /** Current placements to take off the board (moving, or no longer fitting). */
  remove: PreDraftPick[];
  /** Placements to write (moved kids at their new round, plus any new kids). */
  add: PlannedCoachKid[];
  /** Kids with no open round left on their team; they end up off the board. */
  unplaced: CoachKidPlacement[];
}

/**
 * What to change so the board matches `planCoachKidRounds` for the current placements plus
 * `newKids`. Kids already in the right round are untouched.
 */
export function coachKidMoves(
  pool: readonly ScoredPlayer[],
  current: readonly PreDraftPick[],
  rounds: number,
  newKids: readonly CoachKidPlacement[] = [],
): CoachKidMoves {
  // One placement per kid: a kid already on the board, or listed twice, keeps the first.
  const seen = new Set(current.map((c) => c.playerId));
  const fresh = newKids.filter((k) => !seen.has(k.playerId) && (seen.add(k.playerId), true));
  const wanted = [...current.map((c) => ({ playerId: c.playerId, teamId: c.teamId })), ...fresh];
  const plan = planCoachKidRounds(pool, wanted, rounds);
  const planned = new Map(plan.map((p) => [p.playerId, p]));
  const remove = current.filter((c) => planned.get(c.playerId)?.slotKey !== c.slotKey);
  const currentKeys = new Map(current.map((c) => [c.playerId, c.slotKey]));
  const add = plan.filter((p) => currentKeys.get(p.playerId) !== p.slotKey);
  // Kids no longer in the pool (not enrolled) just come off the board; they aren't "unplaced".
  const inPool = new Set(pool.map((p) => p.id));
  const unplaced = wanted.filter((k) => !planned.has(k.playerId) && inPool.has(k.playerId));
  return { remove, add, unplaced };
}
