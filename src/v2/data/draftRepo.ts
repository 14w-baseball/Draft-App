/**
 * Firestore access for one division: a combined live subscription and every
 * `DraftCommands` operation. Planning (turn order, siblings, validation) comes from
 * `core/`; the Firestore rules are the final authority on every write.
 */
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  DocumentData,
  Firestore,
  FirestoreError,
  onSnapshot,
  query,
  QuerySnapshot,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  coachesCanSuggest,
  tooManyCoachesReason,
  coachKidMoves,
  CoachKidPlacement,
  computeCoachLockAt,
  deriveDraft,
  DerivedDraftState,
  DivisionConfig,
  DivisionMember,
  LivePick,
  makeSlotKey,
  planLivePick,
  planSiblingPicks,
  roundAwaitingStart,
  Player,
  PreDraftPick,
  RoundSuggestion,
  setupStepBlocker,
  validateStartDraft,
} from '../core';
import type { CommandResult, DraftCommands, PlayerPatch, TeamsInput } from '../core';
import {
  clean,
  computeExpireAt,
  divisionFromDoc,
  memberFromDoc,
  pickFromDoc,
  playerFromDoc,
  playerToDoc,
  preDraftFromDoc,
  suggestionFromDoc,
  toTimestamp,
} from './convert';

/** Who is acting, as resolved at sign-in. */
export interface Actor {
  email: string;
  isSuperAdmin: boolean;
  isCommissioner: boolean;
  isCoach: boolean;
}

export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export const canManage = (a: Actor) => a.isSuperAdmin || a.isCommissioner;

export interface DivisionData {
  config: DivisionConfig;
  players: Player[];
  preDraft: PreDraftPick[];
  picks: LivePick[];
  /** Managers only; `[]` for coaches. */
  members: DivisionMember[];
  /** Managers: all; coaches: their own. */
  suggestions: RoundSuggestion[];
}

export interface DivisionSnapshot {
  loading: boolean;
  error: string | null;
  data: DivisionData | null;
  /** Some data came from the local cache (offline or not yet confirmed). */
  fromCache: boolean;
  hasPendingWrites: boolean;
}

const ok = (warnings: string[] = []): CommandResult => ({ ok: true, warnings });
const fail = (reason: string): CommandResult => ({ ok: false, reason, warnings: [] });

/** Plain-language messages for Firestore failures. */
export function friendlyError(e: unknown, context = ''): string {
  const code = (e as FirestoreError | undefined)?.code;
  switch (code) {
    case 'permission-denied':
      return context || 'That change was refused. The board may have just changed; check it and try again.';
    case 'unavailable':
      return 'Cannot reach the server. Check your connection and try again.';
    case 'already-exists':
      return context || 'That was already saved by someone else.';
    default:
      return e instanceof Error ? e.message : String(e);
  }
}

// ---------------------------------------------------------------------------
// Subscription
// ---------------------------------------------------------------------------

/**
 * Listens to everything a screen needs for one division and calls `onChange` with one
 * combined snapshot. Coaches get no member list and only their own suggestions.
 */
export function subscribeDivision(
  db: Firestore,
  divisionId: string,
  actor: Actor,
  onChange: (snap: DivisionSnapshot) => void,
): Unsubscribe {
  const base = `divisions/${divisionId}`;
  const manage = canManage(actor);
  type Key = 'config' | 'players' | 'preDraft' | 'picks' | 'members' | 'suggestions';
  const needed: Key[] = ['config', 'players', 'preDraft', 'picks'];
  if (manage) needed.push('members');
  if (manage || actor.isCoach) needed.push('suggestions');

  const parts: Partial<DivisionData> = { members: [], suggestions: [] };
  const loaded = new Set<Key>();
  const cache = new Map<Key, { fromCache: boolean; pending: boolean }>();
  let error: string | null = null;
  let missing = false;

  const emit = () => {
    if (error) return onChange({ loading: false, error, data: null, fromCache: false, hasPendingWrites: false });
    if (missing) return onChange({ loading: false, error: 'Division not found.', data: null, fromCache: false, hasPendingWrites: false });
    if (!needed.every((k) => loaded.has(k))) {
      return onChange({ loading: true, error: null, data: null, fromCache: false, hasPendingWrites: false });
    }
    const meta = [...cache.values()];
    onChange({
      loading: false,
      error: null,
      data: parts as DivisionData,
      fromCache: meta.some((m) => m.fromCache),
      hasPendingWrites: meta.some((m) => m.pending),
    });
  };
  const onError = (e: FirestoreError) => {
    error =
      e.code === 'permission-denied'
        ? actor.isCoach && !manage
          ? 'Your commissioner has not opened the board to coaches yet.'
          : 'You do not have access to this division.'
        : friendlyError(e);
    emit();
  };
  const list = <T>(key: Key, snap: QuerySnapshot<DocumentData>, map: (d: DocumentData) => T) => {
    (parts as Record<string, unknown>)[key] = snap.docs.map((d) => map(d.data()));
    loaded.add(key);
    cache.set(key, { fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
    emit();
  };
  const opts = { includeMetadataChanges: true };

  const unsubs: Unsubscribe[] = [
    onSnapshot(
      doc(db, base),
      opts,
      (snap) => {
        missing = !snap.exists();
        if (snap.exists()) parts.config = divisionFromDoc(snap.id, snap.data());
        loaded.add('config');
        cache.set('config', { fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        emit();
      },
      onError,
    ),
    onSnapshot(collection(db, `${base}/players`), opts, (s) => list('players', s, playerFromDoc), onError),
    onSnapshot(collection(db, `${base}/preDraft`), opts, (s) => list('preDraft', s, preDraftFromDoc), onError),
    onSnapshot(
      collection(db, `${base}/picks`),
      opts,
      (s) => {
        list('picks', s, pickFromDoc);
      },
      onError,
    ),
  ];
  if (manage) {
    unsubs.push(onSnapshot(collection(db, `${base}/members`), opts, (s) => list('members', s, memberFromDoc), onError));
    unsubs.push(onSnapshot(collection(db, `${base}/roundSuggestions`), opts, (s) => list('suggestions', s, suggestionFromDoc), onError));
  } else if (actor.isCoach) {
    const mine = query(collection(db, `${base}/roundSuggestions`), where('coachEmail', '==', actor.email));
    unsubs.push(onSnapshot(mine, opts, (s) => list('suggestions', s, suggestionFromDoc), onError));
  }
  emit();
  return () => unsubs.forEach((u) => u());
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** The 7 order-neutral player fields editable during an emergency stop (SPEC §3). */
const STOP_EDITABLE_FIELDS = new Set([
  'name', 'notes', 'specialNeeds', 'unavailableDays', 'availabilityRaw', 'potentialFieldPosition', 'potentialDraftPick',
]);

const BATCH_LIMIT = 400;
/**
 * Coaches' kids per write batch. Each kid's preDraft/taken/slots rules read several documents,
 * and Firestore refuses a batch whose rules read more than about 20, so a whole division's
 * kids in one batch was denied (M: "unable to assign coaches' kids").
 */
const COACH_KIDS_PER_BATCH = 2;

function randomSeed(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Every draft command, writing to Firestore. `getData` returns the latest subscribed
 * snapshot; planning uses it, and the rules reject anything stale.
 */
export function createDraftCommands(
  db: Firestore,
  divisionId: string,
  actor: Actor,
  getData: () => DivisionData | null,
  now: () => number = () => Date.now(),
): DraftCommands {
  const base = `divisions/${divisionId}`;
  const ref = (path: string) => doc(db, `${base}/${path}`);
  const divisionRef = doc(db, base);

  const derive = (d: DivisionData): DerivedDraftState => deriveDraft(d.config, d.players, d.preDraft, d.picks);

  /**
   * Coaches' kids follow the ranking (M). Given the players as they are *after* a change (so
   * this never waits on the listener), moves each coach's kid to their projected round on
   * their team, and places `newKids`. Two commits: the access rules don't let one batch
   * delete and re-create the same `taken/{playerId}` lock.
   */
  const syncCoachKids = async (
    d: DivisionData,
    players: Player[],
    newKids: CoachKidPlacement[] = [],
  ): Promise<string[]> => {
    if (d.picks.length > 0 || d.config.phase === 'drafting') return [];
    const pool = deriveDraft(d.config, players, d.preDraft, d.picks).pool;
    const { remove, add, unplaced } = coachKidMoves(pool, d.preDraft, d.config.rounds, newKids);
    const warnings = unplaced.map(
      (k) => `${players.find((p) => p.id === k.playerId)?.name ?? k.playerId} doesn't fit on that team's board: every round is taken.`,
    );
    if (remove.length === 0 && add.length === 0) return warnings;
    // All removals land before any additions, so a kid can move into a slot another kid left.
    for (let i = 0; i < remove.length; i += COACH_KIDS_PER_BATCH) {
      const batch = writeBatch(db);
      for (const r of remove.slice(i, i + COACH_KIDS_PER_BATCH)) {
        batch.delete(ref(`preDraft/${r.slotKey}`));
        batch.delete(ref(`taken/${r.playerId}`));
        batch.delete(ref(`slots/${r.slotKey}`));
      }
      await batch.commit();
    }
    const expireAt = computeExpireAt(d.config, now());
    for (let i = 0; i < add.length; i += COACH_KIDS_PER_BATCH) {
      const batch = writeBatch(db);
      for (const a of add.slice(i, i + COACH_KIDS_PER_BATCH)) {
        batch.set(ref(`preDraft/${a.slotKey}`), { slotKey: a.slotKey, round: a.round, teamId: a.teamId, playerId: a.playerId, by: actor.email, at: now(), expireAt });
        batch.set(ref(`taken/${a.playerId}`), { playerId: a.playerId, source: 'pre_draft', slotKey: a.slotKey, expireAt });
        batch.set(ref(`slots/${a.slotKey}`), { slotKey: a.slotKey, round: a.round, teamId: a.teamId, source: 'pre_draft', expireAt });
      }
      await batch.commit();
    }
    return warnings;
  };
  const withPlayer = (d: DivisionData, playerId: string, patch: Partial<Player>, cleared: string[] = []): Player[] =>
    d.players.map((p) => {
      if (p.id !== playerId) return p;
      const next = { ...p, ...patch } as Record<string, unknown>;
      for (const k of cleared) delete next[k];
      return next as unknown as Player;
    });

  /** Loads data, checks the role, and turns thrown errors into a `CommandResult`. */
  const run = async (
    needManage: boolean,
    fn: (d: DivisionData) => Promise<CommandResult>,
    deniedMessage?: string,
  ): Promise<CommandResult> => {
    const d = getData();
    if (!d) return fail('The division is still loading.');
    if (needManage && !canManage(actor)) return fail('Only a commissioner or league admin can do that.');
    try {
      return await fn(d);
    } catch (e) {
      return fail(friendlyError(e, deniedMessage));
    }
  };
  const beforeDraft = (fn: (d: DivisionData) => Promise<CommandResult>) =>
    run(true, async (d) => {
      if (d.config.phase === 'drafting') return fail('The draft has started; this is frozen.');
      if (d.picks.length > 0) return fail('Live picks exist; this stays frozen.');
      return fn(d);
    });
  /** Set-up updates also refresh `expireAt` (allowed only before live picks). */
  const updateDivision = (d: DivisionData, fields: Record<string, unknown>) =>
    updateDoc(divisionRef, { ...fields, expireAt: computeExpireAt(d.config, now()) });

  return {
    // ---------------------------- live draft ----------------------------
    makePick: (playerId, options = {}) =>
      run(
        true,
        async (d) => {
          if (d.config.tradesOpen) return fail('Trades are open; close them before drafting.');
          const plan = planLivePick(d.config, derive(d), playerId, {
            by: actor.email,
            at: now(),
            conflictOverride: options.conflictOverride,
            expectedPickNumber: options.expectedPickNumber,
          });
          if (!plan.ok) return { ok: false, reason: plan.reason, warnings: plan.warnings };
          const expireAt = computeExpireAt(d.config, now());
          const batch = writeBatch(db);
          for (const p of plan.picks) {
            const slotKey = makeSlotKey(p.round, p.teamId);
            batch.set(ref(`picks/${p.n}`), clean({ ...p, expireAt }));
            batch.set(ref(`taken/${p.playerId}`), { playerId: p.playerId, source: 'live', pickNumber: p.n, slotKey, expireAt });
            batch.set(ref(`slots/${slotKey}`), { slotKey, round: p.round, teamId: p.teamId, source: 'live', pickNumber: p.n, expireAt });
          }
          await batch.commit();
          return ok(plan.warnings);
        },
        'Another pick was saved first. The board has updated; check who is on the clock and try again.',
      ),

    draftSiblings: (triggerPickNumber) =>
      run(
        true,
        async (d) => {
          if (d.config.tradesOpen) return fail('Trades are open; close them before drafting.');
          const plan = planSiblingPicks(derive(d), { by: actor.email, at: now(), triggerPickNumber });
          if (!plan.ok) return { ok: false, reason: plan.reason, warnings: plan.warnings };
          const expireAt = computeExpireAt(d.config, now());
          const batch = writeBatch(db);
          for (const p of plan.picks) {
            const slotKey = makeSlotKey(p.round, p.teamId);
            batch.set(ref(`picks/${p.n}`), clean({ ...p, expireAt }));
            batch.set(ref(`taken/${p.playerId}`), { playerId: p.playerId, source: 'live', pickNumber: p.n, slotKey, expireAt });
            batch.set(ref(`slots/${slotKey}`), { slotKey, round: p.round, teamId: p.teamId, source: 'live', pickNumber: p.n, expireAt });
          }
          await batch.commit();
          return ok();
        },
        'The board changed before the sibling was saved. Check the board and try again.',
      ),

    undoLastPick: () =>
      run(true, async (d) => {
        if (d.config.phase !== 'drafting') return fail('Undo works only while the draft is running.');
        if (d.config.tradesOpen) return fail('Trades are open; close them before undoing picks.');
        const group = derive(d).undoGroup;
        if (group.length === 0) return fail('There is no live pick to undo.');
        const batch = writeBatch(db);
        for (const p of group) {
          batch.delete(ref(`picks/${p.n}`));
          batch.delete(ref(`taken/${p.playerId}`));
          batch.delete(ref(`slots/${makeSlotKey(p.round, p.teamId)}`));
        }
        await batch.commit();
        return ok();
      }, 'The board changed before the undo was saved. Check the last pick and try again.'),

    startDraft: () =>
      run(true, async (d) => {
        const check = validateStartDraft(d.config, derive(d));
        if (!check.ok) return check;
        await updateDoc(divisionRef, { phase: 'drafting', playersFrozenAt: now() });
        return ok(check.warnings);
      }),

    stopDraft: () =>
      run(true, async (d) => {
        if (d.config.phase !== 'drafting') return fail('The draft is not running.');
        if (d.picks.length > 0 && !actor.isSuperAdmin) return fail('Picks exist; only a league admin can stop the draft now.');
        await updateDoc(divisionRef, { phase: 'review' });
        return ok();
      }),

    startRound: (round) =>
      run(true, async (d) => {
        if (d.config.phase !== 'drafting') return fail('The draft is not running.');
        const waiting = roundAwaitingStart(d.config, derive(d));
        if (waiting === null) return ok();
        if (waiting !== round) return fail(`Round ${waiting} is next, not Round ${round}.`);
        await updateDoc(divisionRef, { openedRound: round });
        return ok();
      }),

    updateTeamNames: (names) =>
      run(true, async (d) => {
        const known = new Set(d.config.teams.map((t) => t.id));
        const unknown = Object.keys(names).filter((id) => !known.has(id));
        if (unknown.length) return fail(`Unknown team: ${unknown.join(', ')}.`);
        const teamNames: Record<string, string> = {};
        for (const [id, name] of Object.entries({ ...d.config.teamNames, ...names })) if (name.trim()) teamNames[id] = name.trim();
        await updateDoc(divisionRef, { teamNames });
        return ok();
      }),

    // ---------------------------- board set up ----------------------------
    setPhase: (phase) =>
      beforeDraft(async (d) => {
        if (phase !== 'setup' && phase !== 'review') return fail('Use Start draft to begin the draft.');
        await updateDivision(d, { phase });
        return ok();
      }),

    saveTeams: (input: TeamsInput) =>
      beforeDraft(async (d) => {
        if (!Number.isInteger(input.rounds) || input.rounds < 1) return fail('Rounds must be a whole number of at least 1.');
        const coachLimit = tooManyCoachesReason(input.teams);
        if (coachLimit) return fail(coachLimit);
        const ids = new Set(input.teams.map((t) => t.id));
        if (ids.size !== input.teams.length) return fail('Two teams share an ID.');
        const teams = input.teams.map((t) => ({
          ...t,
          coaches: t.coaches.map((c) => ({ firstName: c.firstName.trim(), lastName: c.lastName.trim(), email: c.email.trim().toLowerCase() })),
        }));
        const emails = teams.flatMap((t) => t.coaches.map((c) => c.email));
        const badEmail = emails.find((e) => !isEmail(e));
        if (badEmail !== undefined) return fail(badEmail ? `"${badEmail}" is not a valid coach email.` : 'Every coach needs an email address.');
        if (new Set(emails).size !== emails.length) return fail('A coach is listed on more than one team.');
        if (d.preDraft.some((p) => !ids.has(p.teamId) || p.round > input.rounds)) {
          return fail('Remove pre-draft picks on deleted teams or rounds first.');
        }
        const expireAt = computeExpireAt(d.config, now());
        const batch = writeBatch(db);
        batch.update(divisionRef, { teams, rounds: input.rounds, expireAt });
        for (const op of syncCoachMembers(d.members, teams)) {
          if (op.kind === 'delete') batch.delete(ref(`members/${op.email}`));
          else batch.set(ref(`members/${op.member.email}`), clean({ ...op.member, expireAt }));
        }
        await batch.commit();
        return ok();
      }),

    assignPreDraft: (round, teamId, playerId) =>
      beforeDraft(async (d) => {
        const derived = derive(d);
        if (!d.config.teams.some((t) => t.id === teamId)) return fail('Unknown team.');
        if (!Number.isInteger(round) || round < 1 || round > d.config.rounds) return fail('That round is not on the board.');
        if (!d.players.some((p) => p.id === playerId)) return fail('Unknown player.');
        const slotKey = makeSlotKey(round, teamId);
        if (derived.board[slotKey]) return fail('That slot is already filled.');
        if (derived.takenPlayerIds.has(playerId)) return fail('That player is already placed.');
        const expireAt = computeExpireAt(d.config, now());
        const batch = writeBatch(db);
        batch.set(ref(`preDraft/${slotKey}`), { slotKey, round, teamId, playerId, by: actor.email, at: now(), expireAt });
        batch.set(ref(`taken/${playerId}`), { playerId, source: 'pre_draft', slotKey, expireAt });
        batch.set(ref(`slots/${slotKey}`), { slotKey, round, teamId, source: 'pre_draft', expireAt });
        await batch.commit();
        return ok();
      }),

    placeCoachKids: (kids) =>
      beforeDraft(async (d) => {
        const derived = derive(d);
        for (const k of kids) {
          if (!d.config.teams.some((t) => t.id === k.teamId)) return fail('Unknown team.');
          if (!d.players.some((p) => p.id === k.playerId)) return fail('Unknown player.');
        }
        const fresh = kids.filter((k) => !derived.takenPlayerIds.has(k.playerId));
        return ok(await syncCoachKids(d, d.players, fresh));
      }),

    removePreDraft: (slotKey) =>
      beforeDraft(async (d) => {
        const entry = d.preDraft.find((p) => p.slotKey === slotKey);
        if (!entry) return fail('No pre-draft pick in that slot.');
        const batch = writeBatch(db);
        batch.delete(ref(`preDraft/${slotKey}`));
        batch.delete(ref(`taken/${entry.playerId}`));
        batch.delete(ref(`slots/${slotKey}`));
        await batch.commit();
        return ok();
      }),

    rerollTieBreakSeed: () =>
      beforeDraft(async (d) => {
        await updateDivision(d, { tieBreakSeed: randomSeed() });
        return ok();
      }),

    setDraftAt: (draftAt) =>
      beforeDraft(async (d) => {
        if (draftAt !== null && !Number.isFinite(draftAt)) return fail('Pick a valid date and time.');
        await updateDivision(d, {
          draftAt: toTimestamp(draftAt),
          coachLockAt: draftAt === null ? null : toTimestamp(computeCoachLockAt(draftAt)),
        });
        return ok();
      }),

    setCoachLockedEarly: (locked) =>
      beforeDraft(async (d) => {
        await updateDivision(d, { coachLockedEarly: locked });
        return ok();
      }),

    setSetupStep: (step) =>
      beforeDraft(async (d) => {
        const blocker = setupStepBlocker(step, d.config, derive(d).pool);
        if (blocker) return fail(blocker);
        await updateDivision(d, { setupStep: step });
        return ok();
      }),

    setCoachesCanView: (canView) =>
      beforeDraft(async (d) => {
        if (canView && typeof d.config.draftAt !== 'number') return fail('Set the draft date and time first.');
        await updateDivision(d, {
          coachesCanView: canView,
          // Opening to coaches finishes set-up, so the stored stage says 3 (agy #50).
          ...(canView ? { setupStep: 3 } : {}),
          ...(canView && d.config.phase === 'setup' ? { phase: 'review' } : {}),
        });
        return ok();
      }),

    // ---------------------------- players ----------------------------
    importPlayers: (players: Player[]) =>
      beforeDraft(async (d) => {
        const expireAt = computeExpireAt(d.config, now());
        for (let i = 0; i < players.length; i += BATCH_LIMIT) {
          const batch = writeBatch(db);
          for (const p of players.slice(i, i + BATCH_LIMIT)) batch.set(ref(`players/${p.id}`), playerToDoc(p, expireAt));
          await batch.commit();
        }
        const incoming = new Map(players.map((p) => [p.id, p]));
        const after = [...d.players.map((p) => incoming.get(p.id) ?? p), ...players.filter((p) => !d.players.some((x) => x.id === p.id))];
        return ok(await syncCoachKids(d, after));
      }),

    recordUpload: (key, fileName, count) =>
      beforeDraft(async (d) => {
        if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) return fail('Unknown sheet.');
        await updateDivision(d, { [`uploads.${key}`]: { fileName: fileName.slice(0, 200), count, at: now(), by: actor.email } });
        return ok();
      }),

    updatePlayer: (playerId, patch: PlayerPatch) =>
      run(true, async (d) => {
        if (!d.players.some((p) => p.id === playerId)) return fail('Unknown player.');
        if (d.config.phase === 'drafting') return fail('The draft has started; players are frozen.');
        // A key present with `undefined` clears that optional field (e.g. "no sibling group").
        const cleared = Object.keys(patch).filter((k) => k !== 'id' && (patch as Record<string, unknown>)[k] === undefined);
        const fields: Record<string, unknown> = clean({ ...(patch as Record<string, unknown>) });
        delete fields.id;
        for (const k of cleared) fields[k] = deleteField();
        if (d.picks.length > 0) {
          const blocked = Object.keys(fields).filter((k) => !STOP_EDITABLE_FIELDS.has(k));
          if (blocked.length) return fail(`Live picks exist; only names, notes and availability can change (not ${blocked.join(', ')}).`);
        } else {
          fields.expireAt = computeExpireAt(d.config, now());
        }
        await updateDoc(ref(`players/${playerId}`), fields as DocumentData);
        const patchFields = clean({ ...(patch as Record<string, unknown>) }) as Partial<Player>;
        return ok(await syncCoachKids(d, withPlayer(d, playerId, patchFields, cleared)));
      }),

    deletePlayer: (playerId) =>
      beforeDraft(async (d) => {
        if (derive(d).takenPlayerIds.has(playerId)) return fail('Remove the player from the board first.');
        await deleteDoc(ref(`players/${playerId}`));
        return ok(await syncCoachKids(d, d.players.filter((p) => p.id !== playerId)));
      }),

    setPlayerAdjustment: (playerId, adjustment, reason) =>
      beforeDraft(async (d) => {
        if (!d.players.some((p) => p.id === playerId)) return fail('Unknown player.');
        if (adjustment !== null && !Number.isFinite(adjustment)) return fail('Adjustment must be a number.');
        const expireAt = computeExpireAt(d.config, now());
        const clear = adjustment === null || adjustment === 0;
        await updateDoc(ref(`players/${playerId}`), {
          commishAdjustment: clear ? deleteField() : adjustment,
          adjustmentBy: clear ? deleteField() : actor.email,
          adjustmentReason: !clear && reason?.trim() ? reason.trim() : deleteField(),
          expireAt,
        });
        const after = clear
          ? withPlayer(d, playerId, {}, ['commishAdjustment', 'adjustmentBy', 'adjustmentReason'])
          : withPlayer(d, playerId, { commishAdjustment: adjustment, adjustmentBy: actor.email, adjustmentReason: reason?.trim() || undefined });
        return ok(await syncCoachKids(d, after));
      }),

    // ---------------------------- coach review ----------------------------
    submitRoundSuggestion: (playerId, suggestedRound, note) =>
      run(false, async (d) => {
        if (!actor.isCoach) return fail('Only coaches suggest rounds.');
        if (!coachesCanSuggest(d.config, now(), d.picks.length > 0)) return fail('Suggestions are closed.');
        if (!Number.isInteger(suggestedRound) || suggestedRound < 1 || suggestedRound > d.config.rounds) {
          return fail('That round is not on the board.');
        }
        if ((note?.trim().length ?? 0) > 500) return fail('Keep the note to 500 characters or fewer.');
        const r = doc(collection(db, `${base}/roundSuggestions`));
        await setDoc(
          r,
          clean({
            id: r.id,
            playerId,
            suggestedRound,
            note: note?.trim() ? note.trim() : undefined,
            coachEmail: actor.email,
            status: 'open',
            at: now(),
            expireAt: computeExpireAt(d.config, now()),
          }),
        );
        return ok();
      }, 'Suggestions are closed.'),

    deleteRoundSuggestion: (id) =>
      run(false, async (d) => {
        const s = d.suggestions.find((x) => x.id === id);
        if (!s) return fail('Suggestion not found.');
        if (!canManage(actor) && s.coachEmail !== actor.email) return fail('You can only remove your own suggestions.');
        await deleteDoc(ref(`roundSuggestions/${id}`));
        return ok();
      }, 'Suggestions are closed.'),

    resolveRoundSuggestion: (id, status) =>
      beforeDraft(async (d) => {
        if (!d.suggestions.some((x) => x.id === id)) return fail('Suggestion not found.');
        // Rules allow only `status` to change here; the doc keeps the expireAt it was created with.
        await updateDoc(ref(`roundSuggestions/${id}`), { status });
        return ok();
      }),
  };
}

export type MemberOp = { kind: 'set'; member: DivisionMember } | { kind: 'delete'; email: string };

/**
 * Members follow Teams & coaches (D17): add or remove 'coach' and `teamId`, keep every other
 * role. A member left with no roles is deleted. Returns only the writes that change something.
 */
export function syncCoachMembers(members: readonly DivisionMember[], teams: DivisionConfig['teams']): MemberOp[] {
  const coachTeam = new Map<string, { teamId: string; name: string }>();
  for (const t of teams) {
    for (const c of t.coaches) coachTeam.set(c.email, { teamId: t.id, name: `${c.firstName} ${c.lastName}`.trim() });
  }
  const ops: MemberOp[] = [];
  const same = (a: DivisionMember, b: DivisionMember) =>
    a.name === b.name && a.teamId === b.teamId && a.roles.length === b.roles.length && a.roles.every((r) => b.roles.includes(r));
  for (const m of members) {
    const coach = coachTeam.get(m.email);
    const others = m.roles.filter((r) => r !== 'coach');
    if (coach) {
      const next: DivisionMember = { ...m, name: coach.name || m.name, roles: [...others, 'coach'], teamId: coach.teamId };
      if (!same(m, next)) ops.push({ kind: 'set', member: next });
      coachTeam.delete(m.email);
    } else if (m.roles.includes('coach')) {
      if (others.length === 0) ops.push({ kind: 'delete', email: m.email });
      else {
        const { teamId: _t, ...rest } = m;
        void _t;
        ops.push({ kind: 'set', member: { ...rest, roles: others } });
      }
    }
  }
  for (const [email, c] of coachTeam) ops.push({ kind: 'set', member: { email, name: c.name, roles: ['coach'], teamId: c.teamId } });
  return ops;
}
