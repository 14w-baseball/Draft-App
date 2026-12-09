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
  DivisionBackupInput,
  DivisionConfig,
  DivisionId,
  DivisionMember,
  DivisionStage,
  RoundSuggestion,
  Team,
} from '../core';
import type {
  CommandResult,
  DraftCommands,
  LeagueCommands,
  PlayerPatch,
  RoleChoice,
  SeasonSummary,
  SignedInUser,
  TeamsInput,
} from '../core';

export type {
  CommandResult,
  DraftCommands,
  LeagueCommands,
  PlayerPatch,
  RoleChoice,
  SeasonSummary,
  SignedInUser,
  TeamsInput,
};

/** Per-command progress, for disabling buttons and showing errors next to them. */
export interface CommandState {
  pending: boolean;
  /** The last failure's `reason`, cleared when the command next succeeds. */
  error: string | null;
}

// ---------------------------------------------------------------------------
// useAuth (D24)
// ---------------------------------------------------------------------------

/**
 * - `loading`: auth state not known yet.
 * - `signed_out`: show the sign-in panel.
 * - `email_link_sent`: show "Check your email" for `emailLinkSentTo`.
 * - `confirm_email`: a sign-in link was opened on a device that didn't request it; ask for
 *   the email it was sent to and call `confirmEmailLink(email)`.
 * - `not_set_up`: signed in, but no division role and not a league admin ("You're not set up yet").
 * - `choose_role`: more than one choice; ask every time (D24).
 * - `ready`: `active` is set; route to its screen.
 */
export type AuthStatus =
  | 'loading'
  | 'signed_out'
  | 'email_link_sent'
  | 'confirm_email'
  | 'not_set_up'
  | 'choose_role'
  | 'ready';

export interface UseAuthResult {
  status: AuthStatus;
  user: SignedInUser | null;
  /** Every role the user holds, League HQ first. */
  choices: RoleChoice[];
  /** Set automatically when there is exactly one choice (D24). */
  active: RoleChoice | null;
  emailLinkSentTo: string | null;
  /** Season, e.g. "Spring 2027". Empty until signed in on Firestore (`config/app` needs sign-in). */
  seasonLabel: string;
  /**
   * A message for the sign-in panel that no button caused, e.g. "That sign-in link has
   * expired or was already used. Request a new one." Cleared by the next sign-in action.
   */
  notice: string | null;
  signInWithGoogle(): Promise<CommandResult>;
  sendEmailLink(email: string): Promise<CommandResult>;
  /** "Use a different email": back to `signed_out` from `email_link_sent`. */
  cancelEmailLink(): void;
  /** Finishes a sign-in link opened on another device (`confirm_email`). */
  confirmEmailLink(email: string): Promise<CommandResult>;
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
  /**
   * The stored records exactly as saved (who made each pick and when, flagged picks
   * included), for `divisionBackupJson`. Never rebuild a backup from `derived.board`.
   * Members and suggestions are limited to what this viewer may read.
   */
  backup: DivisionBackupInput | null;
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

export interface CommissionerSummary {
  name: string;
  email: string;
  /** `✓ Signed in` when true, `Not signed in yet` when false. */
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
