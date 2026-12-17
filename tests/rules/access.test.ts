import { assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  ADMIN, as, clearFirestore, COACH, COMMISH, DIV, divisionData, EVALUATOR, futureExpire, player, seed, setupEnv, STRANGER, ts,
} from './helpers';

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await setupEnv();
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await clearFirestore(env);
});

const DAY = 24 * 60 * 60 * 1000;
const P = (id: string) => `divisions/${DIV}/players/${id}`;
const M = (email: string) => `divisions/${DIV}/members/${email}`;

describe('sign-in and reads (SPEC §1.3, §5)', () => {
  it('denies unauthenticated, unverified and non-member reads', async () => {
    await seed(env);
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore() as never, P('p1'))));
    await assertFails(getDoc(doc(as(env, COMMISH, false), P('p1'))));
    await assertFails(getDoc(doc(as(env, STRANGER), P('p1'))));
    await assertFails(getDoc(doc(as(env, STRANGER), `divisions/${DIV}`)));
  });

  it('evaluator-only members cannot read players (SPEC §1.3)', async () => {
    await seed(env);
    await assertFails(getDoc(doc(as(env, EVALUATOR), P('p1'))));
    await assertSucceeds(getDoc(doc(as(env, EVALUATOR), M(EVALUATOR)))); // own member doc
    await assertFails(getDoc(doc(as(env, EVALUATOR), M(COACH))));
  });

  it('coaches read players (incl. specialNeeds) only once opened or drafting (D14, D19)', async () => {
    await seed(env, { coachesCanView: false });
    await assertFails(getDoc(doc(as(env, COACH), P('p1'))));
    await clearFirestore(env);
    await seed(env, { coachesCanView: true });
    await assertSucceeds(getDoc(doc(as(env, COACH), P('p1'))));
    await clearFirestore(env);
    await seed(env, { coachesCanView: false, phase: 'drafting' });
    await assertSucceeds(getDoc(doc(as(env, COACH), P('p1'))));
    await assertFails(getDoc(doc(as(env, COACH), M(COMMISH)))); // members stay private
  });

  it('coaches have no access in setup (Stage 1), even if coachesCanView was left on (SPEC §4D)', async () => {
    await seed(env, { phase: 'setup', coachesCanView: true });
    await assertFails(getDoc(doc(as(env, COACH), P('p1'))));
    await assertFails(getDoc(doc(as(env, COACH), `divisions/${DIV}`)));
    await assertSucceeds(getDoc(doc(as(env, COMMISH), P('p1'))));
  });

  it('commissioners and super admins read everything in the division', async () => {
    await seed(env, { coachesCanView: false });
    await assertSucceeds(getDoc(doc(as(env, COMMISH), P('p1'))));
    await assertSucceeds(getDoc(doc(as(env, ADMIN), P('p1'))));
    await assertSucceeds(getDoc(doc(as(env, COMMISH), M(COACH))));
  });
});

describe("members with ['commissioner', 'coach'] (D16, D17, D23)", () => {
  beforeEach(() => seed(env));
  const member = (email: string, roles: string[], extra: Record<string, unknown> = {}) => ({
    email, name: 'X', roles, expireAt: futureExpire(), ...extra,
  });

  it('a commissioner adds coaches and evaluators but never commissioners', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(setDoc(doc(db, M('new@example.com')), member('new@example.com', ['coach'], { teamId: 't2' })));
    await assertSucceeds(setDoc(doc(db, M('ev@example.com')), member('ev@example.com', ['evaluator'])));
    await assertFails(setDoc(doc(db, M('co@example.com')), member('co@example.com', ['commissioner'])));
    await assertFails(updateDoc(doc(db, M(COACH)), { roles: ['coach', 'commissioner'] }));
  });

  it('a commissioner edits their own coach role but cannot drop or delete commissioner', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(updateDoc(doc(db, M(COMMISH)), { roles: ['commissioner'], teamId: 't2' }));
    await assertFails(updateDoc(doc(db, M(COMMISH)), { roles: ['coach'] }));
    await assertFails(deleteDoc(doc(db, M(COMMISH))));
    await assertSucceeds(deleteDoc(doc(db, M(COACH))));
  });

  it('only super admins add or remove commissioner', async () => {
    const db = as(env, ADMIN);
    await assertSucceeds(setDoc(doc(db, M('backup@example.com')), member('backup@example.com', ['commissioner'])));
    await assertSucceeds(updateDoc(doc(db, M(COMMISH)), { roles: ['coach'] }));
    await assertSucceeds(deleteDoc(doc(db, M('backup@example.com'))));
  });

  it('members stamp their own sign-in time and nothing else', async () => {
    await assertSucceeds(updateDoc(doc(as(env, COACH), M(COACH)), { signedInAt: Date.now() }));
    await assertFails(updateDoc(doc(as(env, COACH), M(COACH)), { roles: ['coach', 'commissioner'] }));
    await assertFails(updateDoc(doc(as(env, COACH), M(COACH)), { teamId: 't1' }));
  });

  it('rejects malformed member docs', async () => {
    const db = as(env, ADMIN);
    await assertFails(setDoc(doc(db, M('Upper@example.com')), member('Upper@example.com', ['coach'])));
    await assertFails(setDoc(doc(db, M('a@example.com')), member('b@example.com', ['coach'])));
    await assertFails(setDoc(doc(db, M('a@example.com')), member('a@example.com', ['owner'])));
    await assertFails(setDoc(doc(db, M('a@example.com')), member('a@example.com', [])));
  });
});

describe('coach lock: coachLockAt + no live picks (D20)', () => {
  const suggestion = (id: string, coachEmail = COACH) => ({
    id, playerId: 'p1', suggestedRound: 2, note: 'quick', coachEmail, status: 'open', at: Date.now(), expireAt: futureExpire(),
  });
  const S = (id: string) => `divisions/${DIV}/roundSuggestions/${id}`;

  it('allows a coach suggestion before the lock, only as themselves', async () => {
    await seed(env);
    await assertSucceeds(setDoc(doc(as(env, COACH), S('s1')), suggestion('s1')));
    await assertFails(setDoc(doc(as(env, COACH), S('s2')), suggestion('s2', COMMISH)));
    await assertFails(setDoc(doc(as(env, COACH), S('s3')), { ...suggestion('s3'), suggestedRound: 9 }));
    await assertFails(setDoc(doc(as(env, EVALUATOR), S('s4')), suggestion('s4', EVALUATOR)));
  });

  it('denies at/after coachLockAt', async () => {
    await seed(env, { draftInMs: DAY - 1000 }); // lock was a second ago
    await assertFails(setDoc(doc(as(env, COACH), S('s1')), suggestion('s1')));
  });

  it('denies when locked early with "Lock now"', async () => {
    await seed(env, { coachLockedEarly: true });
    await assertFails(setDoc(doc(as(env, COACH), S('s1')), suggestion('s1')));
  });

  it('denies during an emergency stop with live picks, even before the lock', async () => {
    await seed(env, { phase: 'review', livePicks: true });
    await assertFails(setDoc(doc(as(env, COACH), S('s1')), suggestion('s1')));
  });

  it('coaches read and delete only their own; commissioners triage', async () => {
    await seed(env);
    await assertSucceeds(setDoc(doc(as(env, COACH), S('s1')), suggestion('s1')));
    await assertSucceeds(setDoc(doc(as(env, COMMISH), S('s2')), suggestion('s2', COMMISH))); // commissioner who coaches
    await assertFails(getDoc(doc(as(env, COACH), S('s2'))));
    await assertFails(deleteDoc(doc(as(env, COACH), S('s2'))));
    await assertSucceeds(updateDoc(doc(as(env, COMMISH), S('s1')), { status: 'resolved' }));
    await assertFails(updateDoc(doc(as(env, COACH), S('s1')), { status: 'dismissed' }));
  });

  it('commissioners delete suggestions only before the draft and before live picks (SPEC §3)', async () => {
    const add = () =>
      env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore() as never, S('s1')), suggestion('s1')));
    await seed(env);
    await add();
    await assertSucceeds(deleteDoc(doc(as(env, COMMISH), S('s1'))));

    await clearFirestore(env);
    await seed(env, { phase: 'drafting' });
    await add();
    await assertFails(deleteDoc(doc(as(env, COMMISH), S('s1'))));
    await assertFails(deleteDoc(doc(as(env, ADMIN), S('s1'))));

    await clearFirestore(env);
    await seed(env, { phase: 'review', livePicks: true }); // emergency stop
    await add();
    await assertFails(deleteDoc(doc(as(env, COMMISH), S('s1'))));
    await assertFails(updateDoc(doc(as(env, COMMISH), S('s1')), { status: 'dismissed' }));
  });

  it('never locks commissioners: player edits still allowed after coachLockAt, before drafting', async () => {
    await seed(env, { draftInMs: DAY - 1000, coachLockedEarly: true });
    await assertSucceeds(updateDoc(doc(as(env, COMMISH), P('p1')), { notes: 'late fix', powerH: 4 }));
  });
});

describe('TTL expireAt guard (D15)', () => {
  beforeEach(() => seed(env));

  it('denies past or under-a-year expireAt on create', async () => {
    const db = as(env, COMMISH);
    await assertFails(setDoc(doc(db, P('n1')), player('n1', { expireAt: ts(-DAY) })));
    await assertFails(setDoc(doc(db, P('n2')), player('n2', { expireAt: ts(300 * DAY) })));
    await assertFails(setDoc(doc(db, P('n3')), { id: 'n3', name: 'No expiry' }));
    await assertSucceeds(setDoc(doc(db, P('n4')), player('n4')));
  });

  it('denies past or under-a-year expireAt on update (division and subcollection)', async () => {
    const db = as(env, COMMISH);
    await assertFails(updateDoc(doc(db, P('p1')), { expireAt: ts(-DAY) }));
    await assertFails(updateDoc(doc(db, P('p1')), { expireAt: ts(100 * DAY) }));
    await assertFails(updateDoc(doc(db, `divisions/${DIV}`), { expireAt: ts(100 * DAY) }));
    await assertSucceeds(updateDoc(doc(db, `divisions/${DIV}`), { expireAt: futureExpire() }));
  });
});

describe('division config and phase changes (D10, D17, D20)', () => {
  const D = `divisions/${DIV}`;

  it('only super admins create divisions, with the ID convention', async () => {
    const data = { ...divisionData({ phase: 'setup' }), id: '2027_FALL_majors', seasonType: 'FALL', division: 'majors' };
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore() as never, 'config/app'), { superAdminEmails: [ADMIN] }));
    await assertFails(setDoc(doc(as(env, COMMISH), 'divisions/2027_FALL_majors'), data));
    await assertFails(setDoc(doc(as(env, ADMIN), 'divisions/2027_FALL_pony'), data));
    await assertFails(setDoc(doc(as(env, ADMIN), 'divisions/2027_FALL_majors'), { ...data, phase: 'drafting' }));
    await assertFails(setDoc(doc(as(env, ADMIN), 'divisions/2027_FALL_majors'), { ...data, rounds: 0 }));
    await assertSucceeds(setDoc(doc(as(env, ADMIN), 'divisions/2027_FALL_majors'), data));
  });

  it('keeps coachLockAt exactly 24h before draftAt', async () => {
    await seed(env);
    const db = as(env, COMMISH);
    const draftAt = ts(5 * DAY);
    await assertFails(updateDoc(doc(db, D), { draftAt }));
    await assertFails(updateDoc(doc(db, D), { draftAt, coachLockAt: Timestamp.fromMillis(draftAt.toMillis() - 2 * DAY) }));
    await assertSucceeds(updateDoc(doc(db, D), { draftAt, coachLockAt: Timestamp.fromMillis(draftAt.toMillis() - DAY) }));
    await assertSucceeds(updateDoc(doc(db, D), { draftAt: null, coachLockAt: null }));
  });

  it('set-up stage (Next): commissioners store 1, 2 or 3 before the draft; coaches cannot (M)', async () => {
    await seed(env, { phase: 'setup' });
    const db = as(env, COMMISH);
    await assertSucceeds(updateDoc(doc(db, D), { setupStep: 2 }));
    await assertSucceeds(updateDoc(doc(db, D), { setupStep: 3 }));
    await assertFails(updateDoc(doc(db, D), { setupStep: 4 }));
    await assertFails(updateDoc(doc(db, D), { setupStep: '2' }));
    await assertFails(updateDoc(doc(as(env, COACH), D), { setupStep: 1 }));
  });

  it('review → drafting changes only phase and playersFrozenAt', async () => {
    await seed(env);
    const db = as(env, COMMISH);
    await assertFails(updateDoc(doc(db, D), { phase: 'drafting', playersFrozenAt: Date.now(), rounds: 5 }));
    await assertFails(updateDoc(doc(as(env, COACH), D), { phase: 'drafting', playersFrozenAt: Date.now() }));
    await assertFails(updateDoc(doc(db, D), { phase: 'drafting', playersFrozenAt: 'now' }));
    await assertSucceeds(updateDoc(doc(db, D), { phase: 'drafting', playersFrozenAt: Date.now() }));
  });

  it('drafting → review: commissioner while no live picks', async () => {
    await seed(env, { phase: 'drafting' });
    await assertFails(updateDoc(doc(as(env, COMMISH), D), { phase: 'review', coachesCanView: false }));
    await assertSucceeds(updateDoc(doc(as(env, COMMISH), D), { phase: 'review' }));
  });

  it('drafting → review once picks/1 exists: super admin only', async () => {
    await seed(env, { phase: 'drafting', livePicks: true });
    await assertFails(updateDoc(doc(as(env, COMMISH), D), { phase: 'review' }));
    await assertSucceeds(updateDoc(doc(as(env, ADMIN), D), { phase: 'review' }));
  });

  it('mid-draft and after an emergency stop: team names only (D17)', async () => {
    await seed(env, { phase: 'drafting', livePicks: true });
    const db = as(env, COMMISH);
    await assertSucceeds(updateDoc(doc(db, D), { teamNames: { t1: 'Cardinals' } }));
    await assertFails(updateDoc(doc(db, D), { rounds: 6 }));
    await assertFails(updateDoc(doc(db, D), { tieBreakSeed: 'new' }));
    await assertFails(updateDoc(doc(db, D), { coachesCanView: false }));
    await assertSucceeds(updateDoc(doc(as(env, ADMIN), D), { phase: 'review' }));
    await assertFails(updateDoc(doc(db, D), { teams: [] })); // still frozen after the stop
    await assertSucceeds(updateDoc(doc(db, D), { teamNames: { t1: 'Cubs' } }));
  });

  it('drafting: the commissioner starts a round from the round card (openedRound only, 2..rounds) (M)', async () => {
    await seed(env, { phase: 'drafting', livePicks: true });
    const db = as(env, COMMISH);
    await assertSucceeds(updateDoc(doc(db, D), { openedRound: 2 }));
    await assertFails(updateDoc(doc(db, D), { openedRound: 2, coachesCanView: false }));
    await assertFails(updateDoc(doc(db, D), { openedRound: 1 }));
    await assertFails(updateDoc(doc(db, D), { openedRound: 5 })); // seeded with 4 rounds
    await assertFails(updateDoc(doc(db, D), { openedRound: '3' }));
    await assertFails(updateDoc(doc(as(env, COACH), D), { openedRound: 3 }));
    await env.clearFirestore();
    await seed(env, { phase: 'review' });
    await assertFails(updateDoc(doc(as(env, COMMISH), D), { openedRound: 2, phase: 'drafting' }));
  });

  it('players: frozen while drafting; only 7 order-neutral fields after a stop', async () => {
    await seed(env, { phase: 'drafting' });
    await assertFails(updateDoc(doc(as(env, COMMISH), P('p1')), { notes: 'x' }));
    await clearFirestore(env);
    await seed(env, { phase: 'review', livePicks: true });
    const db = as(env, COMMISH);
    await assertSucceeds(updateDoc(doc(db, P('p2')), { name: 'Renamed', notes: 'ok', specialNeeds: 'x' }));
    await assertFails(updateDoc(doc(db, P('p2')), { powerH: 5 }));
    await assertFails(updateDoc(doc(db, P('p2')), { commishAdjustment: 1 }));
    await assertFails(setDoc(doc(db, P('n1')), player('n1')));
    await assertFails(deleteDoc(doc(db, P('p2'))));
  });
});

describe('pre-draft triple lock', () => {
  const pre = (slotKey: string, playerId: string) => ({
    slotKey, round: Number(slotKey.split('-')[0]), teamId: slotKey.split('-')[1], playerId, by: COMMISH, at: Date.now(), expireAt: futureExpire(),
  });

  it('creates preDraft + taken + slots together, and never without them', async () => {
    await seed(env);
    const db = as(env, COMMISH);
    const write = (withSlot: boolean) => {
      const b = writeBatch(db);
      b.set(doc(db, `divisions/${DIV}/preDraft/2-t1`), pre('2-t1', 'p2'));
      b.set(doc(db, `divisions/${DIV}/taken/p2`), { playerId: 'p2', source: 'pre_draft', slotKey: '2-t1', expireAt: futureExpire() });
      if (withSlot) b.set(doc(db, `divisions/${DIV}/slots/2-t1`), { slotKey: '2-t1', round: 2, teamId: 't1', source: 'pre_draft', expireAt: futureExpire() });
      return b.commit();
    };
    await assertFails(write(false));
    await assertSucceeds(write(true));
    await assertFails(deleteDoc(doc(db, P('p2')))); // no player delete while placed

    const undo = writeBatch(db);
    undo.delete(doc(db, `divisions/${DIV}/preDraft/2-t1`));
    undo.delete(doc(db, `divisions/${DIV}/taken/p2`));
    undo.delete(doc(db, `divisions/${DIV}/slots/2-t1`));
    await assertSucceeds(undo.commit());
    await assertSucceeds(deleteDoc(doc(db, P('p2'))));
  });

  it('denies pre-draft locks that carry a pickNumber', async () => {
    await seed(env);
    const db = as(env, COMMISH);
    const b = writeBatch(db);
    b.set(doc(db, `divisions/${DIV}/preDraft/1-t1`), pre('1-t1', 'p2'));
    b.set(doc(db, `divisions/${DIV}/taken/p2`), { playerId: 'p2', source: 'pre_draft', slotKey: '1-t1', pickNumber: 1, expireAt: futureExpire() });
    b.set(doc(db, `divisions/${DIV}/slots/1-t1`), { slotKey: '1-t1', round: 1, teamId: 't1', source: 'pre_draft', expireAt: futureExpire() });
    await assertFails(b.commit());
    const c = writeBatch(db);
    c.set(doc(db, `divisions/${DIV}/preDraft/1-t1`), pre('1-t1', 'p2'));
    c.set(doc(db, `divisions/${DIV}/taken/p2`), { playerId: 'p2', source: 'pre_draft', slotKey: '1-t1', expireAt: futureExpire() });
    c.set(doc(db, `divisions/${DIV}/slots/1-t1`), { slotKey: '1-t1', round: 1, teamId: 't1', source: 'pre_draft', pickNumber: 1, expireAt: futureExpire() });
    await assertFails(c.commit());
  });

  it('a live pick cannot reuse pre-draft locks, even ones carrying pickNumber', async () => {
    await seed(env, { phase: 'drafting' });
    // Plant pre-draft locks with pickNumber: 1 directly (as if written before this rule existed).
    await env.withSecurityRulesDisabled(async (ctx) => {
      const raw = ctx.firestore() as never;
      await setDoc(doc(raw, `divisions/${DIV}/preDraft/1-t1`), pre('1-t1', 'p2'));
      await setDoc(doc(raw, `divisions/${DIV}/taken/p2`), { playerId: 'p2', source: 'pre_draft', slotKey: '1-t1', pickNumber: 1, expireAt: futureExpire() });
      await setDoc(doc(raw, `divisions/${DIV}/slots/1-t1`), { slotKey: '1-t1', round: 1, teamId: 't1', source: 'pre_draft', pickNumber: 1, expireAt: futureExpire() });
    });
    await assertFails(
      setDoc(doc(as(env, COMMISH), `divisions/${DIV}/picks/1`), {
        n: 1, round: 1, teamId: 't1', playerId: 'p2', by: COMMISH, at: Date.now(), expireAt: futureExpire(),
      }),
    );
  });

  it('denies a pre-draft pick for a player deleted in the same batch', async () => {
    await seed(env);
    const db = as(env, COMMISH);
    const b = writeBatch(db);
    b.delete(doc(db, P('p2')));
    b.set(doc(db, `divisions/${DIV}/preDraft/2-t1`), pre('2-t1', 'p2'));
    b.set(doc(db, `divisions/${DIV}/taken/p2`), { playerId: 'p2', source: 'pre_draft', slotKey: '2-t1', expireAt: futureExpire() });
    b.set(doc(db, `divisions/${DIV}/slots/2-t1`), { slotKey: '2-t1', round: 2, teamId: 't1', source: 'pre_draft', expireAt: futureExpire() });
    await assertFails(b.commit());
  });
});
