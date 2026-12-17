/**
 * The Firestore-backed stores behind `useDraft` / `useLeagueHQ`, on the emulator with the
 * real v2 rules: what screens see, sibling picks + group undo, integrity issues blocking
 * picks, and draft-night offline behaviour (queued pick replays; a pick that lost the race
 * while offline is refused and rolled back).
 */
import { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { disableNetwork, doc, enableNetwork, Firestore, setDoc, terminate, Timestamp } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DIVISION_ORDER } from '../../src/v2/core';
import { createDivisionStore, DivisionStore } from '../../src/v2/state/firestore/divisionStore';
import { createLeagueStore, LeagueStore } from '../../src/v2/state/firestore/leagueStore';
import { MOCK_AAA_ID, MOCK_COACH, MOCK_COMMISSIONER, MOCK_SUPER_ADMIN } from '../../src/v2/state/mock/fixtures';
import { makeViewer } from '../../src/v2/state/views';
import type { DraftSnapshot, LeagueSnapshot } from '../../src/v2/state/views';
import { as, setupEnv } from '../rules/helpers';
import { BACKUP, DAY, NOW, seed } from './seed';

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await setupEnv();
});
afterAll(async () => {
  await env.cleanup();
});
/** Firestore clients opened by the current test; shut down before the next reset. */
const opened: Firestore[] = [];
beforeEach(async () => {
  await Promise.all(opened.splice(0).map((db) => terminate(modular(db))));
  // The emulator can answer a reset with HTTP 500 while it is still closing the streams of
  // clients the previous test took offline and back ("Stream is already completed" in
  // firestore-debug.log). That is emulator teardown, not app behaviour: retry the reset.
  for (let attempt = 1; ; attempt++) {
    try {
      await env.clearFirestore();
      return;
    } catch (e) {
      if (attempt === 5) throw e;
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
});

/** Modular network calls need the SDK instance behind the test wrapper. */
const modular = (db: Firestore): Firestore => ((db as unknown as { _delegate?: Firestore })._delegate ?? db);

const commissioner = makeViewer(MOCK_COMMISSIONER, false, { roles: ['commissioner', 'coach'], teamId: 'team-1' });
const backup = makeViewer(BACKUP.email, false, { roles: ['commissioner'] });
const coach = makeViewer(MOCK_COACH, false, { roles: ['coach'], teamId: 'team-3' });

interface Open<S> {
  store: { subscribe(l: () => void): () => void; getSnapshot(): S };
  close(): void;
  /** Resolves with the first snapshot (now or later) that matches. */
  until(pred: (s: S) => boolean, label?: string): Promise<S>;
}

function open<S>(store: { subscribe(l: () => void): () => void; getSnapshot(): S }): Open<S> {
  const waiters = new Set<() => void>();
  const unsub = store.subscribe(() => waiters.forEach((w) => w()));
  return {
    store,
    close: unsub,
    until: (pred, label = 'condition') =>
      new Promise<S>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`timed out waiting for ${label}`));
        }, 10_000);
        const check = () => {
          const s = store.getSnapshot();
          if (!pred(s)) return;
          clearTimeout(timer);
          waiters.delete(check);
          resolve(s);
        };
        waiters.add(check);
        check();
      }),
  };
}

const live = (s: DraftSnapshot) => !s.loading && !s.offline && !!s.derived;

function division(email: string, viewer: ReturnType<typeof makeViewer>) {
  const db = as(env, email);
  opened.push(db);
  const store: DivisionStore = createDivisionStore(db, MOCK_AAA_ID, viewer, { now: () => Date.now() });
  return { ...open<DraftSnapshot>(store), db, store };
}

describe('division store (useDraft)', () => {
  it('commissioner: board, columns and viewer; start, twins via the sibling card, then undo as one group', async () => {
    await seed(env, 'review');
    const d = division(MOCK_COMMISSIONER, commissioner);
    const s = await d.until(live, 'first live snapshot');
    expect(s.columns.map((c) => c.displayName)).toEqual(['Team 1', 'Team 2', 'Team 3', 'Team 4']);
    expect(s.columns[0].coachLastNames).toBe('Subramanian/Jones');
    expect(s.viewer).toMatchObject({ canManage: true, isCoach: true, teamId: 'team-1' });
    expect(s.members.length).toBeGreaterThan(0);
    expect(s.roundSuggestions).toHaveLength(2);
    expect(s.stage?.key).toBe('open_to_coaches');

    expect((await d.store.commands.startDraft()).ok).toBe(true);
    await d.until((x) => x.config?.phase === 'drafting', 'drafting');
    const pick = await d.store.commands.makePick('p-021');
    expect(pick.ok).toBe(true);
    await d.until((x) => x.derived?.pendingSiblings?.triggerPickNumber === 1 && !x.hasPendingWrites, 'sibling waiting');
    expect((await d.store.commands.draftSiblings(1)).ok).toBe(true);
    const after = await d.until((x) => (x.derived?.undoGroup.length ?? 0) === 2 && !x.hasPendingWrites, 'twins placed');
    expect(after.derived!.undoGroup.map((p) => p.playerId).sort()).toEqual(['p-021', 'p-065']);
    expect((await d.store.commands.undoLastPick()).ok).toBe(true);
    await d.until((x) => x.derived?.lastLivePick === null, 'undone');
    d.close();
  });

  it('coach: own team highlighted, own suggestions only, can suggest while open', async () => {
    await seed(env, 'review');
    const d = division(MOCK_COACH, coach);
    const s = await d.until(live, 'coach snapshot');
    expect(s.viewer).toMatchObject({ canManage: false, isCoach: true, teamId: 'team-3' });
    expect(s.members).toEqual([]);
    expect(s.roundSuggestions.every((x) => x.coachEmail === MOCK_COACH)).toBe(true);
    expect(s.canSuggest).toBe(true);
    expect((await d.store.commands.makePick('p-001')).ok).toBe(false);
    d.close();
  });

  it('an integrity issue in the pick log blocks further picks', async () => {
    await seed(env, 'drafting');
    await env.withSecurityRulesDisabled(async (ctx) => {
      // A pick for a player that is not in the division (e.g. deleted by hand in the console).
      await setDoc(doc(ctx.firestore() as unknown as Firestore, `divisions/${MOCK_AAA_ID}/picks/1`), {
        n: 1, round: 1, teamId: 'team-1', playerId: 'ghost', by: MOCK_COMMISSIONER, at: NOW,
        expireAt: Timestamp.fromMillis(NOW + 900 * DAY),
      });
    });
    const d = division(MOCK_COMMISSIONER, commissioner);
    const s = await d.until((x) => live(x) && (x.derived?.integrityIssues.length ?? 0) > 0, 'integrity issue');
    expect(s.derived!.integrityIssues[0]).toMatch(/ghost/);
    // The backup keeps the flagged pick exactly as stored (no expireAt), so nothing is lost.
    expect(s.backup!.picks).toEqual([{ n: 1, round: 1, teamId: 'team-1', playerId: 'ghost', by: MOCK_COMMISSIONER, at: NOW }]);
    const r = await d.store.commands.makePick('p-001');
    expect(r.ok).toBe(false);
    d.close();
  });

  it('offline: a pick made without a connection shows as pending, then replays when back', async () => {
    await seed(env, 'drafting');
    const a = division(MOCK_COMMISSIONER, commissioner);
    const b = division(BACKUP.email, backup);
    await a.until(live, 'A live');
    await b.until(live, 'B live');

    await disableNetwork(modular(a.db));
    const queued = a.store.commands.makePick('p-001');
    const pending = await a.until((x) => x.hasPendingWrites && x.offline, 'A pending + offline');
    expect(pending.derived!.lastLivePick?.playerId).toBe('p-001'); // shown straight away
    expect(b.store.getSnapshot().derived!.lastLivePick).toBeNull(); // not on the server yet

    await enableNetwork(modular(a.db));
    expect((await queued).ok).toBe(true);
    await a.until((x) => live(x) && !x.hasPendingWrites, 'A synced');
    await b.until((x) => x.derived?.lastLivePick?.playerId === 'p-001', 'B sees the pick');
    a.close();
    b.close();
  });

  it('offline: a pick that lost the race while offline is refused and rolled back', async () => {
    await seed(env, 'drafting');
    const a = division(MOCK_COMMISSIONER, commissioner);
    const b = division(BACKUP.email, backup);
    await a.until(live, 'A live');
    await b.until(live, 'B live');

    await disableNetwork(modular(a.db));
    const queued = a.store.commands.makePick('p-001');
    await a.until((x) => x.hasPendingWrites, 'A pending');
    expect((await b.store.commands.makePick('p-002')).ok).toBe(true); // same slot, online: wins

    await enableNetwork(modular(a.db));
    const r = await queued;
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/Another pick was saved first/);
    const s = await a.until((x) => live(x) && !x.hasPendingWrites && x.derived?.lastLivePick?.playerId === 'p-002', 'A rolled back');
    expect(s.derived!.takenPlayerIds.has('p-001')).toBe(false);
    a.close();
    b.close();
  });
});

describe('league store (useLeagueHQ)', () => {
  it('one card per division; AAA summarised from live data', async () => {
    await seed(env, 'review');
    const store: LeagueStore = createLeagueStore(as(env, MOCK_SUPER_ADMIN), MOCK_SUPER_ADMIN);
    const l = open<LeagueSnapshot>(store);
    const s = await l.until((x) => !x.loading && x.divisions.find((d) => d.division === 'aaa')?.rosterSize === 68 && x.divisions.find((d) => d.division === 'aaa')!.commissioners.length === 2 && x.divisions.find((d) => d.division === 'aaa')!.topOpenItem !== null, 'league');
    expect(s.divisions.map((d) => d.division)).toEqual(DIVISION_ORDER);
    const aaa = s.divisions.find((d) => d.division === 'aaa')!;
    expect(aaa).toMatchObject({ exists: true, teamCount: 4, divisionLabel: 'AAA' });
    expect(aaa.commissioners.map((c) => c.email).sort()).toEqual([BACKUP.email, MOCK_COMMISSIONER].sort());
    expect(aaa.topOpenItem).toBe('2 coach suggestions waiting');
    expect(s.divisions.filter((d) => !d.exists)).toHaveLength(3);
    expect((await store.commands.createDivision('majors')).ok).toBe(true);
    await l.until((x) => x.divisions.find((d) => d.division === 'majors')?.exists === true, 'majors created');
    l.close();
  });
});
