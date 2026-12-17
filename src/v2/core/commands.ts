/**
 * Command contracts shared by `data/` (which implements them) and `state/` (which exposes
 * them to screens). Pure types, no framework. `state/contracts.ts` re-exports them.
 *
 * Commands never throw: they resolve to a `CommandResult`, and `ok: false` carries a
 * human-readable `reason` the screen can show as-is. Timestamps are epoch milliseconds.
 */
import type { CoachKidPlacement } from './coachKids';
import type {
  DivisionId,
  MemberRole,
  Player,
  RoundSuggestionStatus,
  SeasonType,
  Team,
  ValidationResult,
  SetupStep,
} from './types';

/** What every command resolves to: blocking `reason` when `ok` is false, plus non-blocking warnings. */
export type CommandResult = ValidationResult;

export interface SignedInUser {
  /** Lowercase. */
  email: string;
  displayName: string;
}

/** One place the user can go after sign-in: League HQ, or a role in one division. */
export interface RoleChoice {
  role: MemberRole;
  /** Absent for `super_admin` (League HQ). */
  divisionId?: string;
  /** e.g. "AAA · Spring 2027". Absent for `super_admin`. */
  divisionLabel?: string;
  /** Set for coaches. */
  teamId?: string;
  /** Coach role card subtitle, e.g. "Team 1 · Subramanian/Jones". */
  teamLabel?: string;
}

/**
 * Fields a commissioner may edit on a player from Player Details. A key set to `undefined`
 * clears that optional field (e.g. `{ siblingGroupId: undefined }` removes the sibling link);
 * a key that is absent is left unchanged.
 */
export type PlayerPatch = Partial<
  Omit<Player, 'id' | 'commishAdjustment' | 'adjustmentReason' | 'adjustmentBy'>
>;

/** Teams & coaches as the setup screen saves them; members are synced to match (D17). */
export interface TeamsInput {
  teams: Team[];
  rounds: number;
}

/** Each team has at most two coaches (M). */
export const MAX_COACHES_PER_TEAM = 2;
/** The most rounds the setup screen offers. */
export const MAX_ROUNDS = 30;

/** Why a team list can't be saved for its coach count, or null. */
export function tooManyCoachesReason(teams: readonly Team[]): string | null {
  const t = teams.find((x) => x.coaches.length > MAX_COACHES_PER_TEAM);
  return t ? `Team ${t.slotIndex} has ${t.coaches.length} coaches; a team can have at most ${MAX_COACHES_PER_TEAM}.` : null;
}

export interface MakePickOptions {
  /** The commissioner confirmed a practice-day conflict for this turn. */
  conflictOverride?: boolean;
  /** Refuse unless this is still the pick on the clock. */
  expectedPickNumber?: number;
}

export interface DraftCommands {
  // Live draft (commissioner / super admin)
  /**
   * Drafts to the team on the clock; may also place up to 2 siblings (D9). Warnings list skipped siblings.
   * Pass `expectedPickNumber` (`derived.nextTurn.nextPickNumber` when the screen opened the pick) so a
   * click can't land on the next team if the turn moved on meanwhile.
   */
  makePick(playerId: string, options?: MakePickOptions): Promise<CommandResult>;
  /**
   * Sibling card's "Draft to team" (M): places the newest pick's waiting siblings on that team.
   * Pass `triggerPickNumber` (the pick the card was opened for) so a stale card can't misfire.
   */
  draftSiblings(triggerPickNumber?: number): Promise<CommandResult>;
  /** Undoes the last pick and any siblings placed with it, together. */
  undoLastPick(): Promise<CommandResult>;
  /** `review → drafting`, gated by `validateStartDraft` (D10, D18). */
  startDraft(): Promise<CommandResult>;
  /** `drafting → review`: commissioner while no live picks; super admin only after (SPEC §3). */
  stopDraft(): Promise<CommandResult>;
  /** Round card's Start Round N (M): marks `round` (the round now on the clock) as started. */
  startRound(round: number): Promise<CommandResult>;
  /** Post-draft names (D17); allowed during and after the draft. */
  updateTeamNames(names: Record<string, string>): Promise<CommandResult>;

  // Board set up (commissioner / super admin, before live picks)
  /** Review (`setup`) ↔ Board set up (`review`). Starting the draft is `startDraft`. */
  setPhase(phase: 'setup' | 'review'): Promise<CommandResult>;
  saveTeams(input: TeamsInput): Promise<CommandResult>;
  assignPreDraft(round: number, teamId: string, playerId: string): Promise<CommandResult>;
  /**
   * Places coaches' kids on their parent's team. Their round is always their projected round
   * (`planCoachKidRounds`): `importPlayers`, `updatePlayer`, `deletePlayer` and
   * `setPlayerAdjustment` move placed kids along when the ranking changes (M).
   */
  placeCoachKids(kids: CoachKidPlacement[]): Promise<CommandResult>;
  removePreDraft(slotKey: string): Promise<CommandResult>;
  rerollTieBreakSeed(): Promise<CommandResult>;
  /** Sets `draftAt` and `coachLockAt = draftAt - 24h`; `null` clears both (D20). */
  setDraftAt(draftAt: number | null): Promise<CommandResult>;
  setCoachLockedEarly(locked: boolean): Promise<CommandResult>;
  /** Next ›: moves the tracker to set-up stage `step` once the stage before is done (M). */
  setSetupStep(step: SetupStep): Promise<CommandResult>;
  /** Opening needs a draft date (the lock is 24h before it); it also moves `setup → review`. */
  setCoachesCanView(canView: boolean): Promise<CommandResult>;

  // Players (commissioner / super admin, before live picks)
  /** Upserts by `player.id`: same ID replaces, new ID adds; players not listed are kept. */
  importPlayers(players: Player[]): Promise<CommandResult>;
  /** Records an applied sheet upload for Player details (M); `key` is an eval season id or "enrollment". */
  recordUpload(key: string, fileName: string, count: number): Promise<CommandResult>;
  updatePlayer(playerId: string, patch: PlayerPatch): Promise<CommandResult>;
  deletePlayer(playerId: string): Promise<CommandResult>;
  /** Drag-to-rerank / Move to Round (D13); `null` clears the adjustment (Undo). */
  setPlayerAdjustment(playerId: string, adjustment: number | null, reason?: string): Promise<CommandResult>;

  // Coach review (D20)
  submitRoundSuggestion(playerId: string, suggestedRound: number, note?: string): Promise<CommandResult>;
  deleteRoundSuggestion(id: string): Promise<CommandResult>;
  /** Commissioner triage in the Most-Flagged inbox. */
  resolveRoundSuggestion(id: string, status: Exclude<RoundSuggestionStatus, 'open'>): Promise<CommandResult>;
}

export interface SeasonSummary {
  /** e.g. "2027_SPRING". */
  id: string;
  year: number;
  type: SeasonType;
  /** e.g. "Spring 2027". */
  label: string;
  /**
   * Draft night for every division this season (epoch ms), set in League HQ. Each division
   * copies it into its own `draftAt` / `coachLockAt` (D20), so the rules and coach lock
   * work per division unchanged.
   */
  draftAt?: number | null;
}

/** What League HQ sets up when it creates a division. */
export interface CreateDivisionOptions {
  /** Blank teams to create (Team 1 … Team N), each with no coaches yet. Default 0. */
  teamCount?: number;
  /** Default 10. */
  rounds?: number;
  commissioner?: { name: string; email: string };
}

/** Bounds for League HQ's team count (a division always has at least 2 teams to draft). */
export const MAX_TEAMS = 30;

export interface LeagueCommands {
  createSeason(year: number, type: SeasonType): Promise<CommandResult>;
  setActiveSeason(seasonId: string): Promise<CommandResult>;
  /** Copies the season's draft date into the new division; see {@link CreateDivisionOptions}. */
  createDivision(division: DivisionId, options?: CreateDivisionOptions): Promise<CommandResult>;
  /**
   * Sets the season's draft date (`null` clears it) and copies it to each of the season's
   * divisions that hasn't started drafting. Divisions it couldn't update are named in `warnings`.
   */
  setSeasonDraftAt(seasonId: string, draftAt: number | null): Promise<CommandResult>;
  addCommissioner(divisionId: string, name: string, email: string): Promise<CommandResult>;
  removeCommissioner(divisionId: string, email: string): Promise<CommandResult>;
  addLeagueAdmin(email: string): Promise<CommandResult>;
  removeLeagueAdmin(email: string): Promise<CommandResult>;
}
