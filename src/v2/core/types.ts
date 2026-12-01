export type DayOfWeek = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';

export type DivisionId = 'aa' | 'aaa' | 'majors' | 'pony';

export type SeasonType = 'SPRING' | 'FALL';

export type StoredDraftPhase = 'setup' | 'review' | 'drafting';

export type DraftPhase = StoredDraftPhase | 'complete';

export type TieBreakMode = 'seeded' | 'live_flip';

export type MemberRole = 'super_admin' | 'commissioner' | 'coach';

export interface DivisionMember {
  email: string;
  name: string;
  role: Exclude<MemberRole, 'super_admin'>;
  teamId?: string;
}

export interface Team {
  id: string; // UUID
  name: string;
  coaches: string;
  practiceDays: DayOfWeek[];
  coachEmails: string[];
}

export interface Player {
  id: string; // UUID
  name: string;
  unavailableDays: DayOfWeek[];
  availabilityRaw: string;
  powerH: number;
  contactH: number;
  infieldF: number;
  outfieldF: number;
  accuracyT: number;
  powerT: number;
  speedB: number;
  aggrB: number;
  pitcherStatus: string;
  speedP: number;
  strikesP: number;
  isCatcher: boolean;
  awareness: string;
  maturity: string;
  overall: number;
  normalizedScore: number;
  projectedRound: number;
  newToDivision: boolean;
  potentialFieldPosition: string;
  potentialDraftPick: string;
  notes: string;
  specialNeeds: string;
}

export interface DivisionConfig {
  id: string; // e.g., "2026_SPRING_MAJORS"
  seasonYear: number;
  seasonType: SeasonType;
  division: DivisionId;
  rounds: number;
  /** Stored phase in Firestore (`complete` is always derived by `deriveDraft`). */
  phase: StoredDraftPhase;
  coachesCanView: boolean;
  tieBreakSeed: string;
  tieBreakMode: TieBreakMode;
  teams: Team[];
  playersFrozenAt?: number | null;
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
 */
export interface LivePick {
  n: number; // 1, 2, 3...
  round: number;
  teamId: string;
  playerId: string;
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
  conflictOverride?: boolean;
}

/**
 * Persisted resolution for a score tie in a specific round (used in `live_flip` mode
 * or when a commissioner overrides seeded order).
 */
export interface TieBreakResolution {
  key: string; // `${round}_${groupKey}`
  round: number;
  groupKey: string; // sorted tied teamIds joined by ','
  orderedTeamIds: string[];
  method: 'seeded' | 'coin_flip' | 'manual';
  resolvedBy?: string;
  resolvedAt?: number;
}

export interface PendingTie {
  key: string; // `${round}_${groupKey}`
  round: number;
  groupKey: string;
  score: number;
  tiedTeamIds: string[];
}

export interface NextTurn {
  nextPickNumber: number;
  round: number;
  teamId: string;
  slotKey: string;
}

export interface DerivedDraftState {
  /** Derived phase (`complete` when `config.phase === 'drafting'` and `isComplete === true`). */
  phase: DraftPhase;
  /** Map of `${round}-${teamId}` -> BoardEntry */
  board: Record<string, BoardEntry>;
  /** Set of all drafted/assigned player IDs */
  takenPlayerIds: Set<string>;
  /** Remaining undrafted players sorted by overall desc, with live projectedRound */
  availablePlayers: Player[];
  /** Current total overall score per team (all valid pre-draft + live picks on board) */
  teamScores: Record<string, number>;
  /** Round currently being drafted (or null if complete / no teams / no rounds) */
  currentRound: number | null;
  /** Ordered teamIds participating in live picks for currentRound (tied groups expanded when resolved) */
  currentRoundOrder: string[];
  /** Teams still remaining to pick in currentRound (starting with nextTurn.teamId) */
  upcomingTeamIds: string[];
  /** Next team on the clock, or null if waiting on a live tie-break or complete */
  nextTurn: NextTurn | null;
  /** Unresolved tie requiring commissioner action in `live_flip` mode */
  pendingTie: PendingTie | null;
  /** True when all rounds/slots are filled or no available players remain */
  isComplete: boolean;
  /** Most recent live pick (highest `n`), used for undo */
  lastLivePick: LivePick | null;
  /** True if a live pick exists and can be undone */
  canUndo: boolean;
  /** Any board/pick inconsistencies detected during replay (blocks further picks until resolved/undone) */
  integrityIssues: string[];
}
