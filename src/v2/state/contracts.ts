/**
 * The contract between the `state/` hooks (Claude) and the `ui/` screens (agy).
 *
 * Screens get hooks from `useAppHooks()` (see `AppHooks.tsx`), never by importing a
 * hook module directly, so the same screens run on the in-memory mock (`mock/`) today
 * and on Firestore once S2 lands, with no screen changes.
 *
 * Rules every implementation follows:
 * - Commands never throw. They resolve to a `CommandResult`; `ok: false` carries a
 *   human-readable `reason` the screen can show as-is.
 * - Every derived number (scores, ranks, turn order, completion) comes from `core/`
 *   via `derived`; screens never recompute it.
 * - Timestamps are epoch milliseconds.
 */
import type {
  DayOfWeek,
  DerivedDraftState,
  DivisionConfig,
  DivisionId,
  DivisionMember,
  DivisionStage,
  MemberRole,
  Player,
  RoundSuggestion,
  RoundSuggestionStatus,
  SeasonType,
  Team,
  ValidationResult,
} from '../core';

/** What every command resolves to: blocking `reason` when `ok` is false, plus non-blocking warnings. */
export type CommandResult = ValidationResult;

/** Per-command progress, for disabling buttons and showing errors next to them. */
export interface CommandState {
  pending: boolean;
  /** The last failure's `reason`, cleared when the command next succeeds. */
  error: string | null;
}

// ---------------------------------------------------------------------------
// useAuth (D24)
// ---------------------------------------------------------------------------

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
 * - `loading`: auth state not known yet.
 * - `signed_out`: show the sign-in panel.
 * - `email_link_sent`: show "Check your email" for `emailLinkSentTo`.
 * - `not_set_up`: signed in, but no division role and not a league admin ("You're not set up yet").
 * - `choose_role`: more than one choice; ask every time (D24).
 * - `ready`: `active` is set; route to its screen.
 */
export type AuthStatus = 'loading' | 'signed_out' | 'email_link_sent' | 'not_set_up' | 'choose_role' | 'ready';

export interface UseAuthResult {
  status: AuthStatus;
  user: SignedInUser | null;
  /** Every role the user holds, League HQ first. */
  choices: RoleChoice[];
  /** Set automatically when there is exactly one choice (D24). */
  active: RoleChoice | null;
  emailLinkSentTo: string | null;
  /** Season shown on the sign-in panel, e.g. "Spring 2027". */
  seasonLabel: string;
  signInWithGoogle(): Promise<CommandResult>;
  sendEmailLink(email: string): Promise<CommandResult>;
  /** "Use a different email": back to `signed_out` from `email_link_sent`. */
  cancelEmailLink(): void;
  chooseRole(choice: RoleChoice): void;
  /** Back to the chooser; only offered when `choices.length > 1`. */
  switchRole(): void;
  signOut(): Promise<CommandResult>;
  /** Status of the most recent auth action only; cleared by the next action or `cancelEmailLink`. */
  command: CommandState;
}

// ---------------------------------------------------------------------------
// useDraft — one division (Review, Board set up, Coach review, live draft)
// ---------------------------------------------------------------------------

export interface Viewer {
  email: string;
  isSuperAdmin: boolean;
  isCommissioner: boolean;
  isCoach: boolean;
  /** The coach's team, highlighted on the board (D22). */
  teamId: string | null;
  /** Commissioner or super admin: may edit, draft and undo. */
  canManage: boolean;
}

/** One team as the board header shows it (D17). */
export interface TeamColumn {
  team: Team;
  /** `teamNames[team.id]` or "Team {slotIndex}". */
  displayName: string;
  /** e.g. "Subramanian/Jones". */
  coachLastNames: string;
  practiceDay: DayOfWeek;
}

/** Fields a commissioner may edit on a player from Player Details. */
export type PlayerPatch = Partial<
  Omit<Player, 'id' | 'commishAdjustment' | 'adjustmentReason' | 'adjustmentBy'>
>;

/** Teams & coaches as the setup screen saves them; members are synced to match (D17). */
export interface TeamsInput {
  teams: Team[];
  rounds: number;
}

export interface DraftCommands {
  // Live draft (commissioner / super admin)
  /** Drafts to the team on the clock; may also place up to 2 siblings (D9). Warnings list skipped siblings. */
  makePick(playerId: string, options?: { conflictOverride?: boolean }): Promise<CommandResult>;
  /** Undoes the last pick and any siblings placed with it, together. */
  undoLastPick(): Promise<CommandResult>;
  /** `review → drafting`, gated by `validateStartDraft` (D10, D18). */
  startDraft(): Promise<CommandResult>;
  /** `drafting → review`: commissioner while no live picks; super admin only after (SPEC §3). */
  stopDraft(): Promise<CommandResult>;
  /** Post-draft names (D17); allowed during and after the draft. */
  updateTeamNames(names: Record<string, string>): Promise<CommandResult>;

  // Board set up (commissioner / super admin, before live picks)
  /** Review (`setup`) ↔ Board set up (`review`). Starting the draft is `startDraft`. */
  setPhase(phase: 'setup' | 'review'): Promise<CommandResult>;
  saveTeams(input: TeamsInput): Promise<CommandResult>;
  assignPreDraft(round: number, teamId: string, playerId: string): Promise<CommandResult>;
  removePreDraft(slotKey: string): Promise<CommandResult>;
  rerollTieBreakSeed(): Promise<CommandResult>;
  /** Sets `draftAt` and `coachLockAt = draftAt - 24h`; `null` clears both (D20). */
  setDraftAt(draftAt: number | null): Promise<CommandResult>;
  setCoachLockedEarly(locked: boolean): Promise<CommandResult>;
  /** Opening needs a draft date (the lock is 24h before it); it also moves `setup → review`. */
  setCoachesCanView(canView: boolean): Promise<CommandResult>;

  // Players (commissioner / super admin, before live picks)
  /** Upserts by `player.id`: same ID replaces, new ID adds; players not listed are kept. */
  importPlayers(players: Player[]): Promise<CommandResult>;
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

export type DraftCommandName = keyof DraftCommands;

export interface UseDraftResult {
  /** True until the first snapshot arrives. */
  loading: boolean;
  /** Set when the division can't be read (missing, or no access). */
  error: string | null;
  config: DivisionConfig | null;
  /** Everything derived by `deriveDraft`: pool, board, turn, completion, integrity issues. */
  derived: DerivedDraftState | null;
  stage: DivisionStage | null;
  /** In `slotIndex` order. */
  columns: TeamColumn[];
  viewer: Viewer;
  /** Commissioners only; coaches get `[]`. */
  members: DivisionMember[];
  /** Commissioners see all; coaches see their own. */
  roundSuggestions: RoundSuggestion[];
  /** `coachesCanSuggest(...)` for this viewer right now (D20). */
  canSuggest: boolean;
  /** Offline indicator. */
  offline: boolean;
  /** Writes made offline and not yet confirmed by the server. */
  hasPendingWrites: boolean;
  commands: DraftCommands;
  status: Record<DraftCommandName, CommandState>;
}

// ---------------------------------------------------------------------------
// useLeagueHQ (D23) — super admin home
// ---------------------------------------------------------------------------

export interface SeasonSummary {
  /** e.g. "2027_SPRING". */
  id: string;
  year: number;
  type: SeasonType;
  /** e.g. "Spring 2027". */
  label: string;
}

export interface CommissionerSummary {
  name: string;
  email: string;
  /** `✓ Signed in` when true, `Invite sent` when false. */
  signedIn: boolean;
}

export interface DivisionCard {
  /** e.g. "2027_SPRING_aaa". */
  divisionId: string;
  division: DivisionId;
  /** e.g. "AAA". */
  divisionLabel: string;
  /** `false` until the division is created for this season (piloting AAA first). */
  exists: boolean;
  stage: DivisionStage | null;
  draftAt: number | null;
  coachLockAt: number | null;
  /** "Lock now" was pressed (vs. locked by time). */
  coachLockedEarly: boolean;
  rosterSize: number;
  teamCount: number;
  /** The single most important open item, e.g. "3 players need pitching scores". */
  topOpenItem: string | null;
  commissioners: CommissionerSummary[];
}

export interface LeagueCommands {
  createSeason(year: number, type: SeasonType): Promise<CommandResult>;
  setActiveSeason(seasonId: string): Promise<CommandResult>;
  createDivision(division: DivisionId): Promise<CommandResult>;
  addCommissioner(divisionId: string, name: string, email: string): Promise<CommandResult>;
  removeCommissioner(divisionId: string, email: string): Promise<CommandResult>;
  addLeagueAdmin(email: string): Promise<CommandResult>;
  removeLeagueAdmin(email: string): Promise<CommandResult>;
}

export type LeagueCommandName = keyof LeagueCommands;

export interface UseLeagueHQResult {
  loading: boolean;
  error: string | null;
  seasons: SeasonSummary[];
  activeSeasonId: string | null;
  /** AA, AAA, Majors, Pony for the active season, in that order. */
  divisions: DivisionCard[];
  leagueAdmins: string[];
  commands: LeagueCommands;
  status: Record<LeagueCommandName, CommandState>;
}

// ---------------------------------------------------------------------------
// Hook signatures, supplied through <AppHooksProvider>.
// ---------------------------------------------------------------------------

export type UseAuth = () => UseAuthResult;
export type UseDraft = (divisionId: string) => UseDraftResult;
export type UseLeagueHQ = () => UseLeagueHQResult;

export interface AppHooks {
  useAuth: UseAuth;
  useDraft: UseDraft;
  useLeagueHQ: UseLeagueHQ;
}
