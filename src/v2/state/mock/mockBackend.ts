/**
 * In-memory stand-in for Firestore + Auth, implementing every command in `contracts.ts`
 * with the same permission rules the S2 Firestore rules will enforce (simplified). Screens
 * and hook tests run against it until the real data layer lands.
 */
import {
  coachKidMoves,
  tooManyCoachesReason,
  type CoachKidPlacement,
  blankTeams,
  coachesCanSuggest,
  computeCoachLockAt,
  deriveDraft,
  DerivedDraftState,
  DIVISION_LABELS,
  DIVISION_ORDER,
  DivisionConfig,
  DivisionId,
  DivisionMember,
  divisionDocId,
  makeSlotKey,
  MemberRole,
  planLivePick,
  planSiblingPicks,
  roundAwaitingStart,
  Player,
  RoundSuggestion,
  SeasonType,
  seasonId as makeSeasonId,
  seasonLabel,
  resolveDivisionSetup,
  setupStepBlocker,
  validateStartDraft,
} from '../../core';
import type {
  CommandResult,
  DivisionCard,
  DraftCommands,
  LeagueCommands,
  PlayerPatch,
  RoleChoice,
  SeasonSummary,
  SignedInUser,
  TeamsInput,
  Viewer,
} from '../contracts';
import {
  AuthSnapshot,
  buildDivisionCard,
  buildDraftView,
  DraftSnapshot,
  emptyDraftView,
  LeagueSnapshot,
  makeViewer,
  resolveAuth,
  teamLabel,
} from '../views';
import { buildAaaFixture, MOCK_AAA_ID, MOCK_COMMISSIONER, MOCK_SEASON_ID, MOCK_SUPER_ADMIN, MockDivisionData } from './fixtures';

export type { AuthSnapshot, DraftSnapshot, LeagueSnapshot } from '../views';

/** The 7 order-neutral player fields editable during an emergency stop (SPEC §3). */
const STOP_EDITABLE_FIELDS = new Set<string>([
  'name', 'notes', 'specialNeeds', 'unavailableDays', 'availabilityRaw', 'potentialFieldPosition', 'potentialDraftPick',
]);

const ok = (warnings: string[] = []): CommandResult => ({ ok: true, warnings });
const fail = (reason: string): CommandResult => ({ ok: false, reason, warnings: [] });

export interface MockBackendOptions {
  /** Clock for picks, locks and suggestions. Defaults to `Date.now`. */
  now?: () => number;
  /** Who "Sign in with Google" signs in as. Defaults to the commissioner. */
  googleAccount?: string;
  superAdmins?: string[];
  divisions?: MockDivisionData[];
  seasons?: SeasonSummary[];
  activeSeasonId?: string;
  /** Simulated network delay for commands, in ms (0 = resolve on the next tick). */
  latencyMs?: number;
}

export class MockBackend {
  private listeners = new Set<() => void>();
  private version = 0;
  private cache = new Map<string, { version: number; value: unknown }>();

  readonly now: () => number;
  googleAccount: string;
  private latencyMs: number;

  private user: SignedInUser | null = null;
  private emailLinkSentTo: string | null = null;
  /** The link's email, when the link was opened "on another device" (dev helper). */
  private pendingLinkEmail: string | null = null;
  private notice: string | null = null;
  private activeChoice: RoleChoice | null = null;
  private superAdmins: string[];
  private seasons: SeasonSummary[];
  private activeSeasonId: string | null;
  private divisions = new Map<string, MockDivisionData>();
  private offline = false;
  private idCounter = 0;

  constructor(options: MockBackendOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.googleAccount = options.googleAccount ?? MOCK_COMMISSIONER;
    this.latencyMs = options.latencyMs ?? 0;
    this.superAdmins = (options.superAdmins ?? [MOCK_SUPER_ADMIN]).map((e) => e.toLowerCase());
    this.seasons = options.seasons ?? [{ id: MOCK_SEASON_ID, year: 2027, type: 'SPRING', label: seasonLabel(2027, 'SPRING') }];
    this.activeSeasonId = options.activeSeasonId ?? this.seasons[0]?.id ?? null;
    for (const d of options.divisions ?? [buildAaaFixture({ now: this.now() })]) this.divisions.set(d.config.id, structuredClone(d));
  }

  // -------------------------------------------------------------------------
  // Subscription plumbing (for useSyncExternalStore)
  // -------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private changed(): void {
    this.version++;
    for (const l of [...this.listeners]) l();
  }

  private cached<T>(key: string, build: () => T): T {
    const hit = this.cache.get(key);
    if (hit && hit.version === this.version) return hit.value as T;
    const value = build();
    this.cache.set(key, { version: this.version, value });
    return value;
  }

  private async settle<T>(value: T): Promise<T> {
    await new Promise((r) => setTimeout(r, this.latencyMs));
    return value;
  }

  // -------------------------------------------------------------------------
  // Dev / test helpers (not part of the contract)
  // -------------------------------------------------------------------------

  /** Signs in directly as `email` (skips Google / the email link). */
  signInAs(email: string | null): void {
    const clean = email?.trim().toLowerCase();
    const known = clean
      ? [...this.divisions.values()].flatMap((d) => d.members).find((m) => m.email === clean)?.name
      : undefined;
    this.user = clean ? { email: clean, displayName: known ?? clean.split('@')[0] } : null;
    this.emailLinkSentTo = null;
    this.activeChoice = null;
    this.changed();
  }

  /** Opens the pending email link as if on another device: the screen must ask for the email. */
  openEmailLinkElsewhere(): void {
    if (!this.emailLinkSentTo) return;
    this.pendingLinkEmail = this.emailLinkSentTo;
    this.emailLinkSentTo = null;
    this.changed();
  }

  /** Opens an expired / already-used sign-in link: back to sign-in with the reason. */
  openExpiredEmailLink(): void {
    this.emailLinkSentTo = null;
    this.pendingLinkEmail = null;
    this.notice = 'That sign-in link has expired or was already used. Request a new one.';
    this.changed();
  }

  /** Completes the pending email link, as if the user clicked it. */
  completeEmailLink(): void {
    if (!this.emailLinkSentTo) return;
    this.signInAs(this.emailLinkSentTo);
    this.stampSignedIn();
  }

  setOffline(offline: boolean): void {
    this.offline = offline;
    this.changed();
  }

  /** Re-evaluates time-based state (coach lock) after the clock moves. */
  tick(): void {
    this.changed();
  }

  division(divisionId: string): MockDivisionData | undefined {
    return this.divisions.get(divisionId);
  }

  // -------------------------------------------------------------------------
  // Roles
  // -------------------------------------------------------------------------

  private isSuperAdmin(): boolean {
    return !!this.user && this.superAdmins.includes(this.user.email);
  }

  private member(d: MockDivisionData): DivisionMember | undefined {
    return this.user ? d.members.find((m) => m.email === this.user!.email) : undefined;
  }

  private viewerFor(d: MockDivisionData | undefined): Viewer {
    return makeViewer(this.user?.email ?? '', this.isSuperAdmin(), d ? this.member(d) : undefined);
  }

  private choices(): RoleChoice[] {
    if (!this.user) return [];
    const out: RoleChoice[] = [];
    if (this.isSuperAdmin()) out.push({ role: 'super_admin' });
    const order: MemberRole[] = ['commissioner', 'coach', 'evaluator'];
    for (const d of this.divisions.values()) {
      if (this.activeSeasonId && !d.config.id.startsWith(`${this.activeSeasonId}_`)) continue;
      const m = this.member(d);
      if (!m) continue;
      const divisionLabel = `${DIVISION_LABELS[d.config.division]} · ${seasonLabel(d.config.seasonYear, d.config.seasonType)}`;
      for (const role of order) {
        if (!(m.roles as MemberRole[]).includes(role)) continue;
        const choice: RoleChoice = { role, divisionId: d.config.id, divisionLabel };
        const team = role === 'coach' ? d.config.teams.find((t) => t.id === m.teamId) : undefined;
        if (team) {
          choice.teamId = team.id;
          choice.teamLabel = teamLabel(d.config, team);
        }
        out.push(choice);
      }
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------

  authSnapshot = (): AuthSnapshot =>
    this.cached('auth', () => {
      const choices = this.choices();
      const { status, active } = resolveAuth({
        signedIn: !!this.user,
        emailLinkSentTo: this.emailLinkSentTo,
        needsEmailConfirm: this.pendingLinkEmail !== null,
        choices,
        activeChoice: this.activeChoice,
      });
      const season = this.seasons.find((s) => s.id === this.activeSeasonId);
      return {
        status,
        user: this.user,
        choices,
        active,
        emailLinkSentTo: this.emailLinkSentTo,
        notice: this.notice,
        seasonLabel: season?.label ?? '',
      };
    });

  draftSnapshot = (divisionId: string): DraftSnapshot =>
    this.cached(`draft:${divisionId}`, () => {
      const d = this.divisions.get(divisionId);
      const viewer = this.viewerFor(d);
      const empty: DraftSnapshot = emptyDraftView(viewer, { offline: this.offline });
      if (!this.user) return { ...empty, error: 'Sign in to see this division.' };
      if (!d) return { ...empty, error: 'Division not found.' };
      if (!viewer.canManage) {
        if (!viewer.isCoach) return { ...empty, error: 'You do not have access to this division.' };
        if (!d.config.coachesCanView && d.config.phase !== 'drafting') {
          return { ...empty, error: 'Your commissioner has not opened the board to coaches yet.' };
        }
      }
      return buildDraftView(d, viewer, this.now(), { offline: this.offline, hasPendingWrites: false });
    });

  leagueSnapshot = (): LeagueSnapshot =>
    this.cached('league', () => {
      const base: LeagueSnapshot = {
        loading: false,
        error: null,
        seasons: this.seasons,
        activeSeasonId: this.activeSeasonId,
        divisions: [],
        leagueAdmins: [],
      };
      if (!this.isSuperAdmin()) return { ...base, seasons: [], activeSeasonId: null, error: 'League HQ is for league admins.' };
      const divisions: DivisionCard[] = this.activeSeasonId
        ? DIVISION_ORDER.map((division) => this.divisionCard(this.activeSeasonId!, division))
        : [];
      return { ...base, divisions, leagueAdmins: [...this.superAdmins] };
    });

  private derive(d: MockDivisionData): DerivedDraftState {
    return deriveDraft(d.config, d.players, d.preDraft, d.picks);
  }
  /** Same as `draftRepo`: coaches' kids follow the ranking (M). Mutates `d.preDraft`. */
  private syncCoachKids(d: MockDivisionData, by: string, newKids: CoachKidPlacement[] = []): string[] {
    if (d.picks.length > 0 || d.config.phase === 'drafting') return [];
    const { remove, add, unplaced } = coachKidMoves(this.derive(d).pool, d.preDraft, d.config.rounds, newKids);
    const removed = new Set(remove.map((r) => r.slotKey));
    d.preDraft = [
      ...d.preDraft.filter((p) => !removed.has(p.slotKey)),
      ...add.map((a) => ({ slotKey: a.slotKey, round: a.round, teamId: a.teamId, playerId: a.playerId, by, at: this.now() })),
    ];
    return unplaced.map((k) => `${d.players.find((p) => p.id === k.playerId)?.name ?? k.playerId} doesn't fit on that team's board: every round is taken.`);
  }


  private divisionCard(season: string, division: DivisionId): DivisionCard {
    return buildDivisionCard(season, division, this.divisions.get(divisionDocId(season, division)), this.now());
  }

  // -------------------------------------------------------------------------
  // Auth commands
  // -------------------------------------------------------------------------

  readonly auth = {
    signInWithGoogle: async (): Promise<CommandResult> => {
      this.notice = null;
      this.signInAs(this.googleAccount);
      this.stampSignedIn();
      return this.settle(ok());
    },
    sendEmailLink: async (email: string): Promise<CommandResult> => {
      const clean = email.trim().toLowerCase();
      this.notice = null;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return this.settle(fail('Enter a valid email address.'));
      this.user = null;
      this.emailLinkSentTo = clean;
      this.changed();
      return this.settle(ok());
    },
    cancelEmailLink: (): void => {
      this.emailLinkSentTo = null;
      this.pendingLinkEmail = null;
      this.notice = null;
      this.changed();
    },
    confirmEmailLink: async (email: string): Promise<CommandResult> => {
      const clean = email.trim().toLowerCase();
      if (!this.pendingLinkEmail) return this.settle(fail('Open the sign-in link from your email first.'));
      if (clean !== this.pendingLinkEmail) return this.settle(fail('That is not the email this link was sent to.'));
      this.pendingLinkEmail = null;
      this.signInAs(clean);
      this.stampSignedIn();
      return this.settle(ok());
    },
    chooseRole: (choice: RoleChoice): void => {
      this.activeChoice = choice;
      this.changed();
    },
    switchRole: (): void => {
      this.activeChoice = null;
      this.changed();
    },
    signOut: async (): Promise<CommandResult> => {
      this.signInAs(null);
      return this.settle(ok());
    },
  };

  private stampSignedIn(): void {
    if (!this.user) return;
    for (const d of this.divisions.values()) {
      const m = this.member(d);
      if (m) m.signedInAt = this.now();
    }
    this.changed();
  }

  // -------------------------------------------------------------------------
  // Draft commands (one division)
  // -------------------------------------------------------------------------

  draftCommands(divisionId: string): DraftCommands {
    const run = (fn: (d: MockDivisionData, v: Viewer) => CommandResult): Promise<CommandResult> => {
      const d = this.divisions.get(divisionId);
      if (!this.user) return this.settle(fail('Sign in first.'));
      if (!d) return this.settle(fail('Division not found.'));
      const result = fn(d, this.viewerFor(d));
      if (result.ok) this.changed();
      return this.settle(result);
    };
    const manage = (fn: (d: MockDivisionData, v: Viewer) => CommandResult) =>
      run((d, v) => (v.canManage ? fn(d, v) : fail('Only a commissioner or league admin can do that.')));
    /** Board set-up and player edits: before the draft starts and before any live pick (SPEC §3). */
    const beforeDraft = (fn: (d: MockDivisionData, v: Viewer) => CommandResult) =>
      manage((d, v) => {
        if (d.config.phase === 'drafting') return fail('The draft has started; this is frozen.');
        if (d.picks.length > 0) return fail('Live picks exist; this stays frozen.');
        return fn(d, v);
      });

    return {
      makePick: (playerId, options = {}) =>
        manage((d, v) => {
          if (d.config.tradesOpen) return fail('Trades are open; close them before drafting.');
          const plan = planLivePick(d.config, this.derive(d), playerId, {
            by: v.email,
            at: this.now(),
            conflictOverride: options.conflictOverride,
            expectedPickNumber: options.expectedPickNumber,
          });
          if (!plan.ok) return { ok: false, reason: plan.reason, warnings: plan.warnings };
          d.picks.push(...plan.picks);
          return ok(plan.warnings);
        }),

      draftSiblings: (triggerPickNumber) =>
        manage((d, v) => {
          if (d.config.tradesOpen) return fail('Trades are open; close them before drafting.');
          const plan = planSiblingPicks(this.derive(d), { by: v.email, at: this.now(), triggerPickNumber });
          if (!plan.ok) return { ok: false, reason: plan.reason, warnings: plan.warnings };
          d.picks.push(...plan.picks);
          return ok();
        }),

      undoLastPick: () =>
        manage((d) => {
          if (d.config.phase !== 'drafting') return fail('Undo works only while the draft is running.');
          if (d.config.tradesOpen) return fail('Trades are open; close them before undoing picks.');
          const group = this.derive(d).undoGroup;
          if (group.length === 0) return fail('There is no live pick to undo.');
          const remove = new Set(group.map((p) => p.n));
          d.picks = d.picks.filter((p) => !remove.has(p.n));
          return ok();
        }),

      startDraft: () =>
        manage((d) => {
          const check = validateStartDraft(d.config, this.derive(d));
          if (!check.ok) return check;
          d.config = { ...d.config, phase: 'drafting', playersFrozenAt: this.now() };
          return ok(check.warnings);
        }),

      stopDraft: () =>
        manage((d, v) => {
          if (d.config.phase !== 'drafting') return fail('The draft is not running.');
          if (d.picks.length > 0 && !v.isSuperAdmin) return fail('Picks exist; only a league admin can stop the draft now.');
          d.config = { ...d.config, phase: 'review' };
          return ok();
        }),

      startRound: (round) =>
        manage((d) => {
          if (d.config.phase !== 'drafting') return fail('The draft is not running.');
          const waiting = roundAwaitingStart(d.config, this.derive(d));
          if (waiting === null) return ok();
          if (waiting !== round) return fail(`Round ${waiting} is next, not Round ${round}.`);
          d.config = { ...d.config, openedRound: round };
          return ok();
        }),

      updateTeamNames: (names) =>
        manage((d) => {
          const known = new Set(d.config.teams.map((t) => t.id));
          const unknown = Object.keys(names).filter((id) => !known.has(id));
          if (unknown.length) return fail(`Unknown team: ${unknown.join(', ')}.`);
          const teamNames: Record<string, string> = {};
          for (const [id, name] of Object.entries({ ...d.config.teamNames, ...names })) {
            if (name.trim()) teamNames[id] = name.trim();
          }
          d.config = { ...d.config, teamNames };
          return ok();
        }),

      saveTeams: (input: TeamsInput) =>
        beforeDraft((d) => {
          if (!Number.isInteger(input.rounds) || input.rounds < 1) return fail('Rounds must be a whole number of at least 1.');
          const coachLimit = tooManyCoachesReason(input.teams);
          if (coachLimit) return fail(coachLimit);
          const ids = new Set(input.teams.map((t) => t.id));
          if (ids.size !== input.teams.length) return fail('Two teams share an ID.');
          const emails = input.teams.flatMap((t) => t.coaches.map((c) => c.email.trim().toLowerCase()));
          if (new Set(emails).size !== emails.length) return fail('A coach is listed on more than one team.');
          if (d.preDraft.some((p) => !ids.has(p.teamId) || p.round > input.rounds)) {
            return fail('Remove pre-draft picks on deleted teams or rounds first.');
          }
          const teams = input.teams.map((t) => ({
            ...t,
            coaches: t.coaches.map((c) => ({ firstName: c.firstName.trim(), lastName: c.lastName.trim(), email: c.email.trim().toLowerCase() })),
          }));
          d.config = { ...d.config, teams, rounds: input.rounds };
          this.syncCoachMembers(d);
          return ok();
        }),

      assignPreDraft: (round, teamId, playerId) =>
        beforeDraft((d, v) => {
          const derived = this.derive(d);
          if (!d.config.teams.some((t) => t.id === teamId)) return fail('Unknown team.');
          if (!Number.isInteger(round) || round < 1 || round > d.config.rounds) return fail('That round is not on the board.');
          if (!d.players.some((p) => p.id === playerId)) return fail('Unknown player.');
          const slotKey = makeSlotKey(round, teamId);
          if (derived.board[slotKey]) return fail('That slot is already filled.');
          if (derived.takenPlayerIds.has(playerId)) return fail('That player is already placed.');
          d.preDraft.push({ slotKey, round, teamId, playerId, by: v.email, at: this.now() });
          return ok();
        }),

      placeCoachKids: (kids) =>
        beforeDraft((d, v) => {
          const taken = this.derive(d).takenPlayerIds;
          for (const k of kids) {
            if (!d.config.teams.some((t) => t.id === k.teamId)) return fail('Unknown team.');
            if (!d.players.some((p) => p.id === k.playerId)) return fail('Unknown player.');
          }
          return ok(this.syncCoachKids(d, v.email, kids.filter((k) => !taken.has(k.playerId))));
        }),

      removePreDraft: (slotKey) =>
        beforeDraft((d) => {
          const before = d.preDraft.length;
          d.preDraft = d.preDraft.filter((p) => p.slotKey !== slotKey);
          return d.preDraft.length === before ? fail('No pre-draft pick in that slot.') : ok();
        }),

      setPhase: (phase) =>
        beforeDraft((d) => {
          if (phase !== 'setup' && phase !== 'review') return fail('Use Start draft to begin the draft.');
          d.config = { ...d.config, phase };
          return ok();
        }),

      recordUpload: (key, fileName, count) =>
        beforeDraft((d, v) => {
          if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) return fail('Unknown sheet.');
          d.config = {
            ...d.config,
            uploads: { ...d.config.uploads, [key]: { fileName: fileName.slice(0, 200), count, at: this.now(), by: v.email } },
          };
          return ok();
        }),

      rerollTieBreakSeed: () =>
        beforeDraft((d) => {
          d.config = { ...d.config, tieBreakSeed: `seed-${this.now().toString(36)}-${++this.idCounter}` };
          return ok();
        }),

      setDraftAt: (draftAt) =>
        beforeDraft((d) => {
          if (draftAt !== null && !Number.isFinite(draftAt)) return fail('Pick a valid date and time.');
          d.config = { ...d.config, draftAt, coachLockAt: draftAt === null ? null : computeCoachLockAt(draftAt) };
          return ok();
        }),

      setCoachLockedEarly: (locked) =>
        beforeDraft((d) => {
          d.config = { ...d.config, coachLockedEarly: locked };
          return ok();
        }),

      setSetupStep: (step) =>
        beforeDraft((d) => {
          const blocker = setupStepBlocker(step, d.config, this.derive(d).pool);
          if (blocker) return fail(blocker);
          d.config = { ...d.config, setupStep: step };
          return ok();
        }),

      setCoachesCanView: (canView) =>
        beforeDraft((d) => {
          if (canView && typeof d.config.draftAt !== 'number') return fail('Set the draft date and time first.');
          d.config = {
            ...d.config,
            coachesCanView: canView,
            // Opening to coaches finishes set-up, so the stored stage says 3 (agy #50).
            ...(canView ? { setupStep: 3 as const } : {}),
            phase: canView && d.config.phase === 'setup' ? 'review' : d.config.phase,
          };
          return ok();
        }),

      importPlayers: (players: Player[]) =>
        beforeDraft((d, v) => {
          const byId = new Map(d.players.map((p) => [p.id, p]));
          for (const p of players) byId.set(p.id, p);
          d.players = [...byId.values()];
          return ok(this.syncCoachKids(d, v.email));
        }),

      updatePlayer: (playerId, patch: PlayerPatch) =>
        manage((d, v) => {
          const i = d.players.findIndex((p) => p.id === playerId);
          if (i < 0) return fail('Unknown player.');
          if (d.config.phase === 'drafting') return fail('The draft has started; players are frozen.');
          if (d.picks.length > 0) {
            const blocked = Object.keys(patch).filter((k) => !STOP_EDITABLE_FIELDS.has(k));
            if (blocked.length) return fail(`Live picks exist; only names, notes and availability can change (not ${blocked.join(', ')}).`);
          }
          const next: Record<string, unknown> = { ...d.players[i], ...patch };
          for (const [k, v] of Object.entries(patch)) if (v === undefined) delete next[k]; // same as Firestore deleteField()
          d.players[i] = next as unknown as (typeof d.players)[number];
          return ok(this.syncCoachKids(d, v.email));
        }),

      deletePlayer: (playerId) =>
        beforeDraft((d, v) => {
          if (this.derive(d).takenPlayerIds.has(playerId)) return fail('Remove the player from the board first.');
          const before = d.players.length;
          d.players = d.players.filter((p) => p.id !== playerId);
          return d.players.length === before ? fail('Unknown player.') : ok(this.syncCoachKids(d, v.email));
        }),

      setPlayerAdjustment: (playerId, adjustment, reason) =>
        beforeDraft((d, v) => {
          const i = d.players.findIndex((p) => p.id === playerId);
          if (i < 0) return fail('Unknown player.');
          if (adjustment !== null && !Number.isFinite(adjustment)) return fail('Adjustment must be a number.');
          const next: Player = { ...d.players[i] };
          if (adjustment === null || adjustment === 0) {
            delete next.commishAdjustment;
            delete next.adjustmentReason;
            delete next.adjustmentBy;
          } else {
            next.commishAdjustment = adjustment;
            next.adjustmentBy = v.email;
            if (reason?.trim()) next.adjustmentReason = reason.trim();
            else delete next.adjustmentReason;
          }
          d.players[i] = next;
          return ok(this.syncCoachKids(d, v.email));
        }),

      submitRoundSuggestion: (playerId, suggestedRound, note) =>
        run((d, v) => {
          if (!v.isCoach) return fail('Only coaches suggest rounds.');
          if (!coachesCanSuggest(d.config, this.now(), d.picks.length > 0)) return fail('Suggestions are closed.');
          if (!d.players.some((p) => p.id === playerId)) return fail('Unknown player.');
          if (!Number.isInteger(suggestedRound) || suggestedRound < 1 || suggestedRound > d.config.rounds) {
            return fail('That round is not on the board.');
          }
          const s: RoundSuggestion = {
            id: `s-${this.now().toString(36)}-${++this.idCounter}`,
            playerId,
            suggestedRound,
            coachEmail: v.email,
            status: 'open',
            at: this.now(),
          };
          if (note?.trim()) s.note = note.trim();
          d.suggestions.push(s);
          return ok();
        }),

      deleteRoundSuggestion: (id) =>
        run((d, v) => {
          const s = d.suggestions.find((x) => x.id === id);
          if (!s) return fail('Suggestion not found.');
          if (s.coachEmail !== v.email) return fail('You can only remove your own suggestions.');
          if (!coachesCanSuggest(d.config, this.now(), d.picks.length > 0)) return fail('Suggestions are closed.');
          d.suggestions = d.suggestions.filter((x) => x.id !== id);
          return ok();
        }),

      resolveRoundSuggestion: (id, status) =>
        beforeDraft((d) => {
          const i = d.suggestions.findIndex((x) => x.id === id);
          if (i < 0) return fail('Suggestion not found.');
          d.suggestions[i] = { ...d.suggestions[i], status };
          return ok();
        }),
    };
  }

  /** Members follow Teams & coaches (D17): add/remove 'coach' and teamId; keep other roles. */
  private syncCoachMembers(d: MockDivisionData): void {
    const coachTeam = new Map<string, { teamId: string; name: string }>();
    for (const t of d.config.teams) {
      for (const c of t.coaches) coachTeam.set(c.email.trim().toLowerCase(), { teamId: t.id, name: `${c.firstName} ${c.lastName}`.trim() });
    }
    const next: DivisionMember[] = [];
    for (const m of d.members) {
      const coach = coachTeam.get(m.email);
      const roles = m.roles.filter((r) => r !== 'coach');
      if (coach) {
        next.push({ ...m, name: coach.name || m.name, roles: [...roles, 'coach'], teamId: coach.teamId });
        coachTeam.delete(m.email);
      } else if (roles.length > 0) {
        const { teamId: _drop, ...rest } = m;
        void _drop;
        next.push({ ...rest, roles });
      }
    }
    for (const [email, c] of coachTeam) next.push({ email, name: c.name, roles: ['coach'], teamId: c.teamId });
    d.members = next;
  }

  // -------------------------------------------------------------------------
  // League HQ commands (super admin only)
  // -------------------------------------------------------------------------

  readonly league: LeagueCommands = {
    createSeason: (year: number, type: SeasonType) =>
      this.admin(() => {
        if (!Number.isInteger(year) || year < 2000 || year > 2100) return fail('Enter a valid year.');
        const id = makeSeasonId(year, type);
        if (this.seasons.some((s) => s.id === id)) return fail('That season already exists.');
        this.seasons = [...this.seasons, { id, year, type, label: seasonLabel(year, type) }].sort((a, b) => b.id.localeCompare(a.id));
        return ok();
      }),

    setActiveSeason: (season) =>
      this.admin(() => {
        if (!this.seasons.some((s) => s.id === season)) return fail('Unknown season.');
        this.activeSeasonId = season;
        return ok();
      }),

    createDivision: (division, options) =>
      this.admin(() => {
        const setup = resolveDivisionSetup(options);
        if (!setup.ok) return fail(setup.reason);
        const season = this.seasons.find((s) => s.id === this.activeSeasonId);
        if (!season) return fail('Pick a season first.');
        const id = divisionDocId(season.id, division);
        if (this.divisions.has(id)) return fail('That division already exists this season.');
        const draftAt = typeof season.draftAt === 'number' ? season.draftAt : null;
        const config: DivisionConfig = {
          id,
          seasonYear: season.year,
          seasonType: season.type,
          division,
          teams: blankTeams(setup.value.teamCount, () => `team-${++this.idCounter}`),
          rounds: setup.value.rounds,
          phase: 'setup',
          coachesCanView: false,
          tradesOpen: false,
          draftAt,
          coachLockAt: draftAt === null ? null : computeCoachLockAt(draftAt),
          tieBreakSeed: `seed-${this.now().toString(36)}-${++this.idCounter}`,
        };
        const c = setup.value.commissioner;
        const members: DivisionMember[] = c ? [{ email: c.email, name: c.name, roles: ['commissioner'] }] : [];
        this.divisions.set(id, { config, players: [], preDraft: [], picks: [], members, suggestions: [] });
        return ok();
      }),

    setSeasonDraftAt: (seasonId, draftAt) =>
      this.admin(() => {
        if (draftAt !== null && !Number.isFinite(draftAt)) return fail('Pick a valid date and time.');
        if (!this.seasons.some((s) => s.id === seasonId)) return fail('Unknown season.');
        this.seasons = this.seasons.map((s) => (s.id === seasonId ? { ...s, draftAt } : s));
        const warnings: string[] = [];
        for (const division of DIVISION_ORDER) {
          const d = this.divisions.get(divisionDocId(seasonId, division));
          if (!d) continue;
          if ((d.config.phase !== 'setup' && d.config.phase !== 'review') || d.picks.length > 0) {
            warnings.push(`${division.toUpperCase()} has started drafting, so its draft time wasn't changed.`);
            continue;
          }
          d.config = { ...d.config, draftAt, coachLockAt: draftAt === null ? null : computeCoachLockAt(draftAt) };
        }
        return { ok: true, warnings };
      }),

    addCommissioner: (divisionId, name, email) =>
      this.admin(() => {
        const d = this.divisions.get(divisionId);
        if (!d) return fail('Division not found.');
        const clean = email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return fail('Enter a valid email address.');
        if (!name.trim()) return fail('Enter a name.');
        const m = d.members.find((x) => x.email === clean);
        if (m?.roles.includes('commissioner')) return fail('Already a commissioner here.');
        if (m) m.roles = [...m.roles, 'commissioner'];
        else d.members.push({ email: clean, name: name.trim(), roles: ['commissioner'] });
        return ok();
      }),

    removeCommissioner: (divisionId, email) =>
      this.admin(() => {
        const d = this.divisions.get(divisionId);
        if (!d) return fail('Division not found.');
        const clean = email.trim().toLowerCase();
        const m = d.members.find((x) => x.email === clean);
        if (!m?.roles.includes('commissioner')) return fail('Not a commissioner here.');
        m.roles = m.roles.filter((r) => r !== 'commissioner');
        if (m.roles.length === 0) d.members = d.members.filter((x) => x.email !== clean);
        return ok();
      }),

    addLeagueAdmin: (email) =>
      this.admin(() => {
        const clean = email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return fail('Enter a valid email address.');
        if (this.superAdmins.includes(clean)) return fail('Already a league admin.');
        this.superAdmins = [...this.superAdmins, clean];
        return ok();
      }),

    removeLeagueAdmin: (email) =>
      this.admin(() => {
        const clean = email.trim().toLowerCase();
        if (!this.superAdmins.includes(clean)) return fail('Not a league admin.');
        if (this.superAdmins.length === 1) return fail('Keep at least one league admin.');
        if (clean === this.user?.email) return fail('Ask another league admin to remove you.');
        this.superAdmins = this.superAdmins.filter((e) => e !== clean);
        return ok();
      }),
  };

  private admin(fn: () => CommandResult): Promise<CommandResult> {
    if (!this.isSuperAdmin()) return this.settle(fail('Only a league admin can do that.'));
    const result = fn();
    if (result.ok) this.changed();
    return this.settle(result);
  }
}

/** A backend preloaded with the synthetic AAA division, signed in as `email` if given. */
export function createMockBackend(options: MockBackendOptions & { signedInAs?: string } = {}): MockBackend {
  const backend = new MockBackend(options);
  if (options.signedInAs) backend.signInAs(options.signedInAs);
  return backend;
}

export { MOCK_AAA_ID };
