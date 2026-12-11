/**
 * Pure helper for Coach's Kid auto-suggest (D17, SPEC §4F.4).
 *
 * Matches coaches' last names and email local-parts against unplaced players' names,
 * and groups siblings sharing a `siblingGroupId` so a coach's children are suggested
 * together onto the same team during Board set up.
 */
import { makeSlotKey, type BoardEntry, type ScoredPlayer, type Team } from '../../core';

export interface CoachKidSuggestion {
  teamId: string;
  teamSlotIndex: number;
  coachLabel: string;
  matchedBy: string;
  /** Primary matched player + any unplaced siblings sharing `siblingGroupId`, in rank order. */
  players: Array<{
    player: ScoredPlayer;
    suggestedRound: number;
    slotKey: string;
    isSiblingOfMatch: boolean;
    /** Why this player matched: the coach's last name, "coach email", or '' for a sibling. */
    matchedOn: string;
  }>;
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z]/g, '');
}

function playerLastNameTokens(name: string): string[] {
  const parts = name
    .trim()
    .split(/\s+/)
    .map(normalizeToken)
    .filter((t) => t.length >= 2);
  if (parts.length <= 1) return parts;
  // Include last token (and second-to-last if trailing suffix like Jr/II/III).
  const last = parts[parts.length - 1];
  const suffixes = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
  if (suffixes.has(last) && parts.length >= 3) {
    return [parts[parts.length - 2]];
  }
  return [last];
}

function emailTokens(email: string): string[] {
  const local = email.trim().toLowerCase().split('@')[0] ?? '';
  return local
    .split(/[._\-+0-9]+/)
    .map(normalizeToken)
    .filter((t) => t.length >= 3);
}

/** Finds the nearest open round on `teamId` starting at `preferred` (clamped to `1..rounds`). */
function findOpenRound(
  teamId: string,
  preferred: number,
  rounds: number,
  board: Readonly<Record<string, BoardEntry>>,
  claimed: ReadonlySet<string>,
): number | null {
  const target = Math.max(1, Math.min(rounds, preferred));
  const open = (r: number) => r >= 1 && r <= rounds && !board[makeSlotKey(r, teamId)] && !claimed.has(makeSlotKey(r, teamId));
  if (open(target)) return target;
  for (let delta = 1; delta <= rounds; delta++) {
    if (open(target + delta)) return target + delta;
    if (open(target - delta)) return target - delta;
  }
  return null;
}

/**
 * Suggests likely coach's kids (and their siblings) for pre-draft placement.
 * Players already on the board (`takenPlayerIds`) are omitted.
 */
export function suggestCoachKids(
  pool: readonly ScoredPlayer[],
  teams: readonly Team[],
  rounds: number,
  board: Readonly<Record<string, BoardEntry>>,
  takenPlayerIds: ReadonlySet<string>,
): CoachKidSuggestion[] {
  if (rounds < 1 || teams.length === 0) return [];

  const available = pool.filter((p) => !takenPlayerIds.has(p.id));
  const suggestions: CoachKidSuggestion[] = [];

  for (const team of [...teams].sort((a, b) => a.slotIndex - b.slotIndex)) {
    const coachLastNames = team.coaches
      .map((c) => ({ raw: c.lastName.trim(), norm: normalizeToken(c.lastName), emailToks: emailTokens(c.email) }))
      .filter((c) => c.norm.length >= 2 || c.emailToks.length > 0);
    if (coachLastNames.length === 0) continue;

    const matchedIds = new Set<string>();
    const matchReasons: string[] = [];
    const matchedOn = new Map<string, string>();

    for (const player of available) {
      const pLasts = playerLastNameTokens(player.name);
      if (pLasts.length === 0) continue;

      for (const c of coachLastNames) {
        if (c.norm.length >= 2 && pLasts.includes(c.norm)) {
          matchedIds.add(player.id);
          matchReasons.push(`last name "${c.raw}"`);
          matchedOn.set(player.id, c.raw);
          break;
        }
        if (pLasts.some((pl) => pl.length >= 3 && c.emailToks.includes(pl))) {
          matchedIds.add(player.id);
          matchReasons.push(`coach email`);
          matchedOn.set(player.id, 'coach email');
          break;
        }
      }
    }

    if (matchedIds.size === 0) continue;

    // Expand to include any available siblings sharing a siblingGroupId (SPEC §4F.4).
    const siblingGroups = new Set<string>();
    for (const p of available) {
      if (matchedIds.has(p.id) && p.siblingGroupId?.trim()) {
        siblingGroups.add(p.siblingGroupId.trim());
      }
    }

    const groupPlayers = available.filter(
      (p) => matchedIds.has(p.id) || (!!p.siblingGroupId?.trim() && siblingGroups.has(p.siblingGroupId.trim())),
    );

    const claimed = new Set<string>();
    const placements: CoachKidSuggestion['players'] = [];
    for (const player of groupPlayers) {
      const round = findOpenRound(team.id, player.fullPoolProjectedRound, rounds, board, claimed);
      if (round === null) continue;
      const slotKey = makeSlotKey(round, team.id);
      claimed.add(slotKey);
      placements.push({
        player,
        suggestedRound: round,
        slotKey,
        isSiblingOfMatch: !matchedIds.has(player.id),
        matchedOn: matchedOn.get(player.id) ?? '',
      });
    }

    if (placements.length > 0) {
      const coachLabel = team.coaches.map((c) => c.lastName.trim()).filter(Boolean).join('/') || `Team ${team.slotIndex}`;
      const uniqueReasons = [...new Set(matchReasons)];
      suggestions.push({
        teamId: team.id,
        teamSlotIndex: team.slotIndex,
        coachLabel,
        matchedBy: uniqueReasons.join(', '),
        players: placements,
      });
    }
  }

  return suggestions;
}
