import { parseDays } from './days';
import { DayOfWeek, Player } from './types';

export interface RawPlayerInput {
  id?: string;
  name: string;
  availabilityRaw?: string;
  unavailableDays?: DayOfWeek[];
  powerH: number;
  contactH: number;
  infieldF: number;
  outfieldF: number;
  accuracyT: number;
  powerT: number;
  speedB: number;
  aggrB: number;
  pitcherStatus?: string;
  speedP: number;
  strikesP: number;
  isCatcher?: boolean | string;
  awareness?: string;
  maturity?: string;
  newToDivision?: boolean | string;
  potentialFieldPosition?: string;
  potentialDraftPick?: string;
  notes?: string;
  specialNeeds?: string;
  providedScore?: number;
}

function isTruthyFlag(val: boolean | string | undefined, extraKeyword?: string): boolean {
  if (typeof val === 'boolean') return val;
  if (!val) return false;
  const lower = val.trim().toLowerCase();
  if (lower === 'yes' || lower === 'true' || lower === 'y' || lower === '1') return true;
  if (extraKeyword && lower.includes(extraKeyword)) return true;
  return false;
}

/**
 * Computes a player's overall score using the 14th Ward league weighting:
 * - Uses `providedScore` if > 0; otherwise 30% hitting, 20% fielding, 10% throwing,
 *   10% baserunning, 30% pitching (non-pitchers default to 1 for speed/strikes).
 * - Subtracts 1.0 if the player is new to the division.
 */
export function calculateOverall(player: RawPlayerInput): number {
  let score = 0;

  if (player.providedScore !== undefined && player.providedScore > 0) {
    score = player.providedScore;
  } else {
    const hAvg = (player.powerH + player.contactH) / 2;
    const fAvg = (player.infieldF + player.outfieldF) / 2;
    const tAvg = (player.accuracyT + player.powerT) / 2;
    const bAvg = (player.speedB + player.aggrB) / 2;

    const pitcherStatus = (player.pitcherStatus ?? '').toLowerCase();
    const isPitcher =
      pitcherStatus.includes('pitch') ||
      pitcherStatus.includes('yes') ||
      player.speedP > 0 ||
      player.strikesP > 0;

    const speedP = isPitcher && player.speedP > 0 ? player.speedP : 1;
    const strikesP = isPitcher && player.strikesP > 0 ? player.strikesP : 1;
    const pAvg = (speedP + strikesP) / 2;

    score = hAvg * 0.3 + fAvg * 0.2 + tAvg * 0.1 + bAvg * 0.1 + pAvg * 0.3;
  }

  if (isTruthyFlag(player.newToDivision, 'new to')) {
    score -= 1;
  }

  return Math.round(score * 100) / 100;
}

export interface ProcessPlayersOptions {
  /** Number of teams in the division (divisor for projectedRound). */
  teamCount: number;
  /** Optional existing players to preserve stable UUIDs across re-imports by normalized name. */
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
 * Normalizes raw player inputs into draft-ready Player records with stable UUIDs,
 * calculated overall/normalized scores, parsed unavailable day enums, and projected rounds
 * computed using `teamCount` (never `rounds`).
 */
export function processPlayers(
  rawPlayers: readonly RawPlayerInput[],
  options: ProcessPlayersOptions,
): Player[] {
  if (rawPlayers.length === 0) return [];

  const generateId = options.generateId ?? defaultGenerateId;
  const divisor = Math.max(1, Math.floor(options.teamCount));

  // Build lookup of existing player IDs by normalized name (only if unambiguous)
  const existingByName = new Map<string, string | null>();
  for (const existing of options.existingPlayers ?? []) {
    const key = normalizeNameKey(existing.name);
    if (existingByName.has(key)) {
      // Duplicate names in existing list -> do not auto-match ambiguously
      existingByName.set(key, null);
    } else {
      existingByName.set(key, existing.id);
    }
  }

  const usedIds = new Set<string>();

  const withOverall = rawPlayers.map((raw) => {
    const name = raw.name.trim() || 'Unnamed Player';
    const nameKey = normalizeNameKey(name);
    const matchedId = existingByName.get(nameKey);

    let id = raw.id ?? (matchedId && !usedIds.has(matchedId) ? matchedId : generateId());
    while (usedIds.has(id)) {
      id = generateId();
    }
    usedIds.add(id);

    const availabilityRaw = raw.availabilityRaw?.trim() || 'None';
    const unavailableDays = raw.unavailableDays ?? parseDays(availabilityRaw);

    return {
      id,
      name,
      unavailableDays,
      availabilityRaw,
      powerH: raw.powerH,
      contactH: raw.contactH,
      infieldF: raw.infieldF,
      outfieldF: raw.outfieldF,
      accuracyT: raw.accuracyT,
      powerT: raw.powerT,
      speedB: raw.speedB,
      aggrB: raw.aggrB,
      pitcherStatus: raw.pitcherStatus?.trim() || 'No',
      speedP: raw.speedP,
      strikesP: raw.strikesP,
      isCatcher: isTruthyFlag(raw.isCatcher, 'catch'),
      awareness: raw.awareness?.trim() || 'Low',
      maturity: raw.maturity?.trim() || 'Low',
      overall: calculateOverall(raw),
      normalizedScore: 0,
      projectedRound: 1,
      newToDivision: isTruthyFlag(raw.newToDivision, 'new to'),
      potentialFieldPosition: raw.potentialFieldPosition?.trim() || '',
      potentialDraftPick: raw.potentialDraftPick?.trim() || '',
      notes: raw.notes?.trim() || '',
      specialNeeds: raw.specialNeeds?.trim() || '',
    } satisfies Player;
  });

  const scores = withOverall.map((p) => p.overall);
  const max = Math.max(...scores);
  const min = Math.min(...scores);
  const range = max - min || 1;

  const sorted = withOverall
    .map((p) => ({
      ...p,
      normalizedScore: Math.round(((p.overall - min) / range) * 10000) / 10000,
    }))
    .sort((a, b) => {
      if (b.overall !== a.overall) return b.overall - a.overall;
      return a.name.localeCompare(b.name);
    });

  return sorted.map((p, idx) => ({
    ...p,
    projectedRound: Math.floor(idx / divisor) + 1,
  }));
}
