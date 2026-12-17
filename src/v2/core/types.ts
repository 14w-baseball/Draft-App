export type DayOfWeek = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';

export type DivisionId = 'aa' | 'aaa' | 'majors' | 'pony';

export type SeasonType = 'SPRING' | 'FALL';

export type StoredDraftPhase = 'setup' | 'review' | 'drafting';

export type DraftPhase = StoredDraftPhase | 'complete';

export type MemberRole = 'super_admin' | 'commissioner' | 'coach' | 'evaluator';

/** Roles stored on `divisions/{id}/members/{email}` (super admins live in `config/app`). */
export type DivisionRole = Exclude<MemberRole, 'super_admin'>;

export interface DivisionMember {
  email: string; // lowercase; also the doc ID
  name: string;
  roles: DivisionRole[]; // multi-role (D16), e.g. ['commissioner', 'coach']
  teamId?: string;
  signedInAt?: number;
}

/** A coach entered as a person in Teams & coaches (D17). */
export interface Coach {
  firstName: string;
  lastName: string;
  email: string;
}

export interface Team {
  id: string; // UUID
  /** 1-based position; the UI shows "Team {slotIndex}" until a post-draft name is set (D17). */
  slotIndex: number;
  practiceDay: DayOfWeek;
  coaches: Coach[];
}

/** A 1–5 rating, or `null` when the skill was never rated. */
export type Rating = number | null;

export interface SkillWeights {
  hitting: number;
  fielding: number;
  throwing: number;
  baserunning: number;
  pitching: number;
}

export interface DivisionScoringProfile {
  weights: SkillWeights;
  hasPitching: boolean;
  hasCatching: boolean;
  newToDivisionPenalty: number;
}

/** Stored player document. Ratings, rank and Min-Max are always derived (see `scorePool`). */
export interface Player {
  id: string; // UUID, immutable; breaks rating ties
  name: string;
  unavailableDays: DayOfWeek[];
  availabilityRaw: string;
  powerH: Rating;
  contactH: Rating;
  infieldF: Rating;
  outfieldF: Rating;
  accuracyT: Rating;
  powerT: Rating;
  speedB: Rating;
  aggrB: Rating;
  /** e.g. "Pitched", "Can Pitch, But Did Not Pitch", "Cannot Pitch", "No", or "" when unknown. */
  pitcherStatus: string;
  speedP: Rating;
  strikesP: Rating;
  isCatcher: boolean;
  awareness?: string;
  maturity?: string;
  newToDivision: boolean;
  /** Commissioner re-rank (D11, D13); raw ratings never change. */
  commishAdjustment?: number;
  adjustmentReason?: string;
  adjustmentBy?: string;
  /** Players sharing a non-empty `siblingGroupId` are siblings (D9). */
  siblingGroupId?: string;
  potentialFieldPosition: string;
  potentialDraftPick: string;
  notes: string;
  specialNeeds: string;
  scoreSource?: string;
  /** Season whose eval ratings are in effect, e.g. "2026_SPRING"; the newest imported season wins. */
  evalSeasonId?: string;
  /**
   * Set by the season's enrollment upload (`planEnrollment`): `false` keeps the player's data
   * but leaves them out of the draft pool. Unset everywhere until enrollment is uploaded.
   */
  enrolled?: boolean;
  /** Eval players the commissioner said are not this enrolled kid (dismissed name checks). */
  notSameAs?: string[];
  /** Kids the commissioner marked "Not related" in Check siblings; never suggested as siblings again. */
  notSiblingOf?: string[];
}

/** A player with every derived score. Computed fresh from the full pool; never stored. */
export interface ScoredPlayer extends Player {
  /** Weighted rating minus the new-to-division penalty; `null` when no skill is rated. */
  rawOverall: number | null;
  /** `rawOverall + commishAdjustment`, or `commishAdjustment` when an unscored player was moved; `null` when unplaced. */
  effectiveRating: number | null;
  /** Min-Max in [0, 1] over the pool's unadjusted range; `null` when unplaced. */
  normalizedScore: number | null;
  /** 0-based rank in the full pool (effective rating desc, unplaced last A–Z by last name, ties by `id`). */
  fullPoolRank: number;
  /** `floor(fullPoolRank / teams) + 1`. Frozen once ratings freeze at Start draft. */
  fullPoolProjectedRound: number;
  /** Pitching division and pitching is unrated (D18). */
  needsPitchingEval: boolean;
}

/** The three set-up stages a commissioner steps through with Next (M). */
export type SetupStep = 1 | 2 | 3;

export interface DivisionConfig {
  id: string; // e.g. "2027_SPRING_aaa"
  seasonYear: number;
  seasonType: SeasonType;
  division: DivisionId;
  /** Defaults to the division's standard profile when absent. */
  scoringProfile?: DivisionScoringProfile;
  teams: Team[];
  /** Post-draft display names, `teamId -> name` (D17). */
  teamNames?: Record<string, string>;
  rounds: number;
  /** Stored phase in Firestore (`complete` is always derived by `deriveDraft`). */
  phase: StoredDraftPhase;
  coachesCanView: boolean;
  /** Draft date/time, epoch ms (D20). */
  draftAt?: number | null;
  /** Always `draftAt - 24h` (D20). Locks coaches only. */
  coachLockAt?: number | null;
  /** "Lock now" pressed by a commissioner (D20). */
  coachLockedEarly?: boolean;
  /**
   * The last round the commissioner started with the round card's Start Round N (M).
   * Missing means Round 1 (Start draft starts it).
   */
  openedRound?: number;
  /**
   * Set-up stage the commissioner has moved to with Next (M): 1 Teams & coaches, 2 Player
   * details, 3 Draft board. Missing on older divisions: 1 in `setup`, 3 in `review`.
   */
  setupStep?: SetupStep;
  tradesOpen?: boolean;
  /** Seeds deterministic tie-breaks; re-rollable before Start draft (D1). */
  tieBreakSeed: string;
  /**
   * The last upload of each sheet (M): keyed by eval season id (e.g. "2027_SPRING") or
   * `"enrollment"`. File name and counts only, never the sheet's contents.
   */
  uploads?: Record<string, UploadRecord>;
  playersFrozenAt?: number | null;
  seasonEnd?: number | null;
  expireAt?: number | null;
}

/** One sheet upload shown on Player details (M). */
export interface UploadRecord {
  fileName: string;
  /** Players in the sheet (evals) or enrolled in this division (enrollment). */
  count: number;
  at: number;
  by: string;
}

/**
 * A pre-draft roster assignment (e.g., coach's child) editable during setup/review
 * and frozen once live drafting starts.
 */
export interface PreDraftPick {
  slotKey: string; // `${round}-${teamId}`
  round: number;
  teamId: string;
  playerId: string;
  by: string;
  at: number;
}

/**
 * An immutable, sequentially numbered live draft pick stored at `picks/{n}`.
 * Auto-slotted siblings are ordinary picks written in the same batch as their
 * trigger, directly after it, with `linkedToPick` set to the trigger's `n`.
 */
export interface LivePick {
  n: number; // 1, 2, 3...
  round: number;
  teamId: string;
  playerId: string;
  linkedToPick?: number;
  by: string;
  at: number;
  conflictOverride?: boolean;
}

/**
 * Slot-uniqueness lock stored at `slots/{round}-{teamId}` to prevent double-filling
 * a board slot or drafting into a pre-draft slot.
 */
export interface SlotLock {
  slotKey: string; // `${round}-${teamId}`
  round: number;
  teamId: string;
  source: 'pre_draft' | 'live';
  pickNumber?: number;
}

/**
 * Unified view of any filled board slot (pre-draft or live).
 */
export interface BoardEntry {
  source: 'pre_draft' | 'live';
  slotKey: string; // `${round}-${teamId}`
  round: number;
  teamId: string;
  playerId: string;
  pickNumber?: number;
  /** Set on auto-slotted sibling picks. */
  linkedToPick?: number;
  conflictOverride?: boolean;
}

export interface NextTurn {
  nextPickNumber: number;
  round: number;
  teamId: string;
  slotKey: string;
}

/** A sibling placement that will be written alongside a live pick. */
export interface SiblingPlacement {
  playerId: string;
  round: number;
  teamId: string;
  slotKey: string;
}

export interface SiblingAutoSlotResult {
  placements: SiblingPlacement[];
  /** Siblings left in the pool, with why (no open future round, or more than 2). */
  warnings: string[];
}

export interface DerivedDraftState {
  /** Derived phase (`complete` when `config.phase === 'drafting'` and `isComplete === true`). */
  phase: DraftPhase;
  /** Every player with derived scores, in full-pool rank order. */
  pool: ScoredPlayer[];
  /** Unadjusted rating range used for Min-Max (`null` when nobody is rated). */
  rawMin: number | null;
  rawMax: number | null;
  /** Map of `${round}-${teamId}` -> BoardEntry */
  board: Record<string, BoardEntry>;
  /** Set of all drafted/assigned player IDs */
  takenPlayerIds: Set<string>;
  /** Remaining players in full-pool rank order. */
  availablePlayers: ScoredPlayer[];
  /** Total Min-Max per team across the board. */
  teamScores: Record<string, number>;
  teamPlayerCounts: Record<string, number>;
  /** `teamScores / teamPlayerCounts` (0 when the team has nobody yet). */
  teamAvgScores: Record<string, number>;
  /** Round currently being drafted (or null if complete / no teams / no rounds) */
  currentRound: number | null;
  /** Teams picking live in `currentRound`, in order. */
  currentRoundOrder: string[];
  /** Teams still to pick in `currentRound`, starting with `nextTurn.teamId`. */
  upcomingTeamIds: string[];
  /** Next team on the clock, or null when complete. */
  nextTurn: NextTurn | null;
  /** True when every slot is filled or no players remain. */
  isComplete: boolean;
  /** Most recent live pick (highest `n`). */
  lastLivePick: LivePick | null;
  /** The last trigger pick plus its linked sibling picks, deleted together on undo. */
  undoGroup: LivePick[];
  canUndo: boolean;
  /** Replay and data problems. Any entry blocks further picks until undone or fixed. */
  integrityIssues: string[];
  /**
   * The last pick drafted a player whose siblings still wait for the commissioner's
   * "Draft to team" on the sibling card (M). No other pick can be made until they are placed.
   * `nextTurn` and the round order already count these slots as filled.
   */
  pendingSiblings: PendingSiblings | null;
}

export interface PendingSiblings {
  triggerPickNumber: number;
  triggerPlayerId: string;
  teamId: string;
  placements: SiblingPlacement[];
}

export interface ValidationResult {
  ok: boolean;
  reason?: string;
  /** Non-blocking notices for the commissioner. */
  warnings: string[];
}

/** Everything a client needs to write one live pick batch. */
export interface LivePickPlan extends ValidationResult {
  /** The trigger pick only; its siblings follow from the sibling card (`planSiblingPicks`). */
  picks: LivePick[];
}

export type RoundSuggestionStatus = 'open' | 'resolved' | 'dismissed';

/** A coach's "Suggest Round" flag on a player (D20), stored at `roundSuggestions/{id}`. */
export interface RoundSuggestion {
  id: string;
  playerId: string;
  suggestedRound: number;
  note?: string;
  coachEmail: string;
  status: RoundSuggestionStatus;
  at: number;
}

/** The six stages shown on League HQ and the stage tracker on every division page (M). */
export type DivisionStageKey =
  | 'teams_setup'
  | 'player_setup'
  | 'board_setup'
  | 'open_to_coaches'
  | 'locked_for_coaches'
  | 'draft';

export interface DivisionStage {
  key: DivisionStageKey;
  /** 1–6, for the progress bar. */
  step: number;
  label: string;
  /** One word for tight spaces (League HQ cards). */
  short: string;
}
