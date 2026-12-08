/**
 * Pure exports (SPEC §1.4, §4.E): the draft-night safety net. No I/O; screens turn the
 * strings into downloads.
 *
 * - `draftBoardCsv`: the board grid (teams as columns, rounds as rows) plus Total, Player
 *   Count and Avg Min-Max per team.
 * - `teamRostersCsv`: one row per placed player, grouped by team.
 * - `playerDetailsCsv`: the collated player list with every rating and derived score.
 * - `divisionBackupJson` / `parseDivisionBackup`: a full division backup that round-trips.
 */
import { formatDays } from './days';
import { teamDisplayName } from './deriveDraft';
import type {
  BoardEntry,
  DerivedDraftState,
  DivisionConfig,
  DivisionMember,
  LivePick,
  Player,
  PreDraftPick,
  RoundSuggestion,
  ScoredPlayer,
  Team,
} from './types';

// ---------------------------------------------------------------------------
// CSV helpers
// ---------------------------------------------------------------------------

type Cell = string | number | boolean | null | undefined;

/**
 * One CSV field. Text starting with `= + - @` (or tab/CR) gets a leading `'` so a
 * spreadsheet never runs it as a formula; numbers are written as-is.
 */
export function csvField(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  let s = value;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: readonly (readonly Cell[])[]): string {
  return rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}

const fixed = (n: number | null | undefined, digits = 4) =>
  typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(digits)) : null;

function teamsInOrder(config: DivisionConfig): Team[] {
  return [...config.teams].sort((a, b) => a.slotIndex - b.slotIndex);
}

function playerIndex(derived: DerivedDraftState): Map<string, ScoredPlayer> {
  return new Map(derived.pool.map((p) => [p.id, p]));
}

function placementOf(derived: DerivedDraftState): Map<string, BoardEntry> {
  return new Map(Object.values(derived.board).map((e) => [e.playerId, e]));
}

function howPlaced(e: BoardEntry): string {
  if (e.source === 'pre_draft') return 'Pre-draft';
  return e.linkedToPick ? `Sibling of pick ${e.linkedToPick}` : 'Live pick';
}

// ---------------------------------------------------------------------------
// Draft board & rosters
// ---------------------------------------------------------------------------

/** The board as the commissioner sees it, plus per-team totals (names only in the grid). */
export function draftBoardCsv(config: DivisionConfig, derived: DerivedDraftState): string {
  const teams = teamsInOrder(config);
  const players = playerIndex(derived);
  const rows: Cell[][] = [
    ['', ...teams.map((t) => teamDisplayName(config, t))],
    ['Coaches', ...teams.map((t) => t.coaches.map((c) => c.lastName).join('/'))],
    ['Practice', ...teams.map((t) => t.practiceDay)],
  ];
  for (let round = 1; round <= config.rounds; round++) {
    rows.push([
      `Round ${round}`,
      ...teams.map((t) => {
        const e = derived.board[`${round}-${t.id}`];
        return e ? players.get(e.playerId)?.name ?? e.playerId : '';
      }),
    ]);
  }
  rows.push(['Total Min-Max', ...teams.map((t) => fixed(derived.teamScores[t.id] ?? 0))]);
  rows.push(['Player Count', ...teams.map((t) => derived.teamPlayerCounts[t.id] ?? 0)]);
  rows.push(['Avg Min-Max', ...teams.map((t) => fixed(derived.teamAvgScores[t.id] ?? 0))]);
  return toCsv(rows);
}

/** One row per placed player, by team then round. */
export function teamRostersCsv(config: DivisionConfig, derived: DerivedDraftState): string {
  const players = playerIndex(derived);
  const rows: Cell[][] = [['Team', 'Coaches', 'Practice', 'Round', 'Pick #', 'How', 'Player', 'Min-Max', 'Unavailable']];
  for (const team of teamsInOrder(config)) {
    for (let round = 1; round <= config.rounds; round++) {
      const e = derived.board[`${round}-${team.id}`];
      if (!e) continue;
      const p = players.get(e.playerId);
      rows.push([
        teamDisplayName(config, team),
        team.coaches.map((c) => `${c.firstName} ${c.lastName}`.trim()).join('; '),
        team.practiceDay,
        round,
        e.pickNumber ?? null,
        howPlaced(e),
        p?.name ?? e.playerId,
        fixed(p?.normalizedScore),
        p ? formatDays(p.unavailableDays) : '',
      ]);
    }
  }
  return toCsv(rows);
}

// ---------------------------------------------------------------------------
// Collated player details
// ---------------------------------------------------------------------------

/** Every player in full-pool rank order, with raw ratings, derived scores and placement. */
export function playerDetailsCsv(config: DivisionConfig, derived: DerivedDraftState): string {
  const placed = placementOf(derived);
  const teams = new Map(config.teams.map((t) => [t.id, t]));
  const rows: Cell[][] = [
    [
      'Rank', 'Projected Round', 'Player ID', 'Name', 'New to Division', 'Overall', 'Adjustment', 'Adjusted Rating', 'Min-Max',
      'Hit Power', 'Hit Contact', 'Field IF', 'Field OF', 'Throw Accuracy', 'Throw Power', 'Run Speed', 'Run Aggression',
      'Pitcher Status', 'Pitch Speed', 'Pitch Strikes', 'Catcher', 'Awareness', 'Maturity',
      'Unavailable Days', 'Availability (as entered)', 'Sibling Group', 'Field Position', 'Potential Pick',
      'Notes', 'Special Considerations', 'Adjustment Reason', 'Team', 'Round', 'How',
    ],
  ];
  for (const p of derived.pool) {
    const e = placed.get(p.id);
    const team = e ? teams.get(e.teamId) : undefined;
    rows.push([
      p.fullPoolRank + 1, p.fullPoolProjectedRound, p.id, p.name, p.newToDivision,
      fixed(p.rawOverall), p.commishAdjustment ?? null, fixed(p.effectiveRating), fixed(p.normalizedScore),
      p.powerH, p.contactH, p.infieldF, p.outfieldF, p.accuracyT, p.powerT, p.speedB, p.aggrB,
      p.pitcherStatus, p.speedP, p.strikesP, p.isCatcher, p.awareness ?? '', p.maturity ?? '',
      formatDays(p.unavailableDays), p.availabilityRaw, p.siblingGroupId ?? '', p.potentialFieldPosition, p.potentialDraftPick,
      p.notes, p.specialNeeds, p.adjustmentReason ?? '',
      team ? teamDisplayName(config, team) : '', e?.round ?? null, e ? howPlaced(e) : '',
    ]);
  }
  return toCsv(rows);
}

// ---------------------------------------------------------------------------
// Full division JSON backup
// ---------------------------------------------------------------------------

export const BACKUP_FORMAT = '14w-draft-division-backup';
export const BACKUP_VERSION = 1;

export interface DivisionBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  /** Epoch ms. */
  exportedAt: number;
  exportedBy: string;
  config: DivisionConfig;
  players: Player[];
  preDraft: PreDraftPick[];
  picks: LivePick[];
  /** Present when a commissioner exported (coaches cannot read members). */
  members: DivisionMember[];
  suggestions: RoundSuggestion[];
}

export interface DivisionBackupInput {
  config: DivisionConfig;
  players: readonly Player[];
  preDraft: readonly PreDraftPick[];
  picks: readonly LivePick[];
  members?: readonly DivisionMember[];
  suggestions?: readonly RoundSuggestion[];
}

const byId = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);

/** A stable, pretty-printed JSON backup of everything stored for one division. */
export function divisionBackupJson(input: DivisionBackupInput, exportedBy: string, exportedAt: number): string {
  const backup: DivisionBackup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    exportedBy,
    config: input.config,
    players: [...input.players].sort(byId),
    preDraft: [...input.preDraft].sort((a, b) => a.slotKey.localeCompare(b.slotKey)),
    picks: [...input.picks].sort((a, b) => a.n - b.n),
    members: [...(input.members ?? [])].sort((a, b) => a.email.localeCompare(b.email)),
    suggestions: [...(input.suggestions ?? [])].sort(byId),
  };
  return JSON.stringify(backup, null, 2);
}

export type ParseBackupResult = { ok: true; backup: DivisionBackup } | { ok: false; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const arrayOf = (v: unknown, check: (x: Record<string, unknown>) => boolean) =>
  Array.isArray(v) && v.every((x) => isObj(x) && check(x));

/** Reads a backup back, checking its shape. Never throws. */
export function parseDivisionBackup(text: string): ParseBackupResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not valid JSON.' };
  }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) return { ok: false, reason: 'That file is not a division backup.' };
  if (raw.version !== BACKUP_VERSION) return { ok: false, reason: `Unsupported backup version ${String(raw.version)}.` };
  const c = raw.config;
  if (!isObj(c) || typeof c.id !== 'string' || !Array.isArray(c.teams) || typeof c.rounds !== 'number') {
    return { ok: false, reason: 'The backup is missing the division settings.' };
  }
  if (!arrayOf(raw.players, (p) => typeof p.id === 'string' && typeof p.name === 'string')) {
    return { ok: false, reason: 'The backup player list is damaged.' };
  }
  if (!arrayOf(raw.preDraft, (p) => typeof p.slotKey === 'string' && typeof p.playerId === 'string')) {
    return { ok: false, reason: 'The backup pre-draft list is damaged.' };
  }
  if (!arrayOf(raw.picks, (p) => typeof p.n === 'number' && typeof p.playerId === 'string')) {
    return { ok: false, reason: 'The backup pick log is damaged.' };
  }
  if (!arrayOf(raw.members ?? [], (m) => typeof m.email === 'string')) return { ok: false, reason: 'The backup member list is damaged.' };
  if (!arrayOf(raw.suggestions ?? [], (s) => typeof s.id === 'string')) return { ok: false, reason: 'The backup suggestions are damaged.' };
  return {
    ok: true,
    backup: {
      ...(raw as unknown as DivisionBackup),
      members: (raw.members as DivisionMember[] | undefined) ?? [],
      suggestions: (raw.suggestions as RoundSuggestion[] | undefined) ?? [],
    },
  };
}

/** File names like `AAA_2027_SPRING_board_2027-03-04.csv`. */
export function exportFileName(config: DivisionConfig, kind: 'board' | 'rosters' | 'players' | 'backup', at: number): string {
  const date = new Date(at).toISOString().slice(0, 10);
  const ext = kind === 'backup' ? 'json' : 'csv';
  return `${config.division.toUpperCase()}_${config.seasonYear}_${config.seasonType}_${kind}_${date}.${ext}`;
}
