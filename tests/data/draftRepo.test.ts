import { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, Firestore, getDoc, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DivisionConfig } from '../../src/v2/core';
import { loadRoleChoices, stampSignedIn } from '../../src/v2/data/authRepo';
import { computeExpireAt, divisionToDoc, playerToDoc } from '../../src/v2/data/convert';
import { Actor, createDraftCommands, DivisionData, DivisionSnapshot, subscribeDivision } from '../../src/v2/data/draftRepo';
import { createLeagueCommands, LeagueSnapshot, subscribeLeague } from '../../src/v2/data/leagueRepo';
import { buildAaaFixture, MOCK_AAA_ID, MOCK_COACH, MOCK_COMMISSIONER, MOCK_SUPER_ADMIN } from '../../src/v2/state/mock/fixtures';
import { as, setupEnv } from '../rules/helpers';

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await setupEnv();
});
afterAll(async () => {
  await env.cleanup();
});

const DAY = 86_400_000;
const NOW = Date.now();
const COMMISH: Actor = { email: MOCK_COMMISSIONER, isSuperAdmin: false, isCommissioner: true, isCoach: true };
const BACKUP: Actor = { email: 'backup@example.com', isSuperAdmin: false, isCommissioner: true, isCoach: false };
const ADMIN: Actor = { email: MOCK_SUPER_ADMIN, isSuperAdmin: true, isCommissioner: false, isCoach: false };
const COACH: Actor = { email: MOCK_COACH, isSuperAdmin: false, isCommissioner: false, isCoach: true };

/** 4 teams × 17 rounds (68 players incl. twins p-021/p-065), draft in 3 days. */
function fixture(phase: DivisionConfig['phase'] = 'review') {
  const f = buildAaaFixture({ phase, teamCount: 4, rounds: 17, now: NOW });
  return f;
}

async function seed(phase: DivisionConfig['phase'] = 'review'): Promise<void> {
  const f = fixture(phase);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(db, 'config/app'), {
      superAdminEmails: [MOCK_SUPER_ADMIN],
      activeSeasonId: '2027_SPRING',
      seasons: [{ id: '2027_SPRING', year: 2027, type: 'SPRING', label: 'Spring 2027' }],
    });
    await setDoc(doc(db, `divisions/${MOCK_AAA_ID}`), divisionToDoc(f.config));
    const expireAt = computeExpireAt(f.config);
    let batch = writeBatch(db);
    for (const p of f.players) batch.set(doc(db, `divisions/${MOCK_AAA_ID}/players/${p.id}`), playerToDoc(p, expireAt));
    for (const m of [...f.members, { email: BACKUP.email, name: 'Backup', roles: ['commissioner'] as const }]) {
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/members/${m.email}`), { ...m, expireAt });
    }
    await batch.commit();
    batch = writeBatch(db);
    for (const x of f.suggestions) batch.set(doc(db, `divisions/${MOCK_AAA_ID}/roundSuggestions/${x.id}`), { ...x, expireAt });
    for (const p of f.preDraft) {
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/preDraft/${p.slotKey}`), { ...p, expireAt });
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/taken/${p.playerId}`), { playerId: p.playerId, source: 'pre_draft', slotKey: p.slotKey, expireAt });
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/slots/${p.slotKey}`), { slotKey: p.slotKey, round: p.round, teamId: p.teamId, source: 'pre_draft', expireAt });
    }
    await batch.commit();
  });
}

/** Subscribes until the first loaded (or failed) snapshot. */
function load(db: Firestore, actor: Actor): Promise<DivisionSnapshot> {
  return new Promise((resolve) => {
    let unsub: (() => void) | null = null;
    let done = false;
    unsub = subscribeDivision(db, MOCK_AAA_ID, actor, (s) => {
      if (done || s.loading) return;
      if (s.data && s.fromCache) return; // wait for the server
      done = true;
      queueMicrotask(() => unsub?.());
      resolve(s);
    });
  });
}

/** Commands bound to a snapshot that is re-read before each call (a live screen). */
async function screen(actor: Actor) {
  const db = as(env, actor.email);
  let data: DivisionData | null = (await load(db, actor)).data;
  const cmd = createDraftCommands(db, MOCK_AAA_ID, actor, () => data);
  return {
    db,
    cmd,
    refresh: async () => {
      data = (await load(db, actor)).data;
      return data!;
    },
    get data() {
      return data!;
    },
  };
}

beforeEach(async () => {
  await env.clearFirestore();
});

describe('subscribeDivision', () => {
  it('gives managers everything and coaches only their own suggestions; hides the board until opened', async () => {
    await seed('review');
    const c = await load(as(env, MOCK_COMMISSIONER), COMMISH);
    expect(c.error).toBeNull();
    expect(c.data?.players).toHaveLength(68);
    expect(c.data?.members.length).toBeGreaterThan(3);
    expect(c.data?.suggestions).toHaveLength(2);
    expect(c.data?.config.draftAt).toBeTypeOf('number');

    const coach = await load(as(env, MOCK_COACH), COACH);
    expect(coach.data?.members).toEqual([]);
    expect(coach.data?.suggestions.every((s) => s.coachEmail === MOCK_COACH)).toBe(true);

    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore() as never, `divisions/${MOCK_AAA_ID}`), { coachesCanView: false }, { merge: true }),
    );
    const closed = await load(as(env, MOCK_COACH), COACH);
    expect(closed.error).toBe('Your commissioner has not opened the board to coaches yet.');
  });
});

describe('live draft through the data layer', () => {
  it('starts the draft, drafts twins as one batch, and undoes them together', async () => {
    await seed('review');
    const s = await screen(COMMISH);
    expect((await s.cmd.startDraft()).ok).toBe(true);
    await s.refresh();
    const res = await s.cmd.makePick('p-021');
    expect(res).toMatchObject({ ok: true });
    const data = await s.refresh();
    expect(data.picks.map((p) => [p.n, p.playerId, p.linkedToPick])).toEqual([
      [1, 'p-021', undefined],
      [2, 'p-065', 1],
    ]);
    // expireAt is stamped on every written doc (D15).
    const taken = await getDoc(doc(s.db, `divisions/${MOCK_AAA_ID}/taken/p-065`));
    expect(taken.data()?.expireAt.toMillis()).toBeGreaterThan(NOW + 365 * DAY);

    expect((await s.cmd.undoLastPick()).ok).toBe(true);
    expect((await s.refresh()).picks).toEqual([]);
  });

  it('two commissioners pick at once from the same screen state: exactly one wins', async () => {
    await seed('drafting');
    const a = await screen(COMMISH);
    const b = await screen(BACKUP);
    const [ra, rb] = await Promise.all([a.cmd.makePick('p-001'), b.cmd.makePick('p-002')]);
    expect([ra.ok, rb.ok].filter(Boolean)).toHaveLength(1);
    const loser = ra.ok ? rb : ra;
    expect(loser.reason).toMatch(/Another pick was saved first/);
    expect((await a.refresh()).picks).toHaveLength(1);
  });

  it('rejects a pick from a stale screen, then succeeds after refreshing', async () => {
    await seed('drafting');
    const a = await screen(COMMISH);
    const stale = await screen(BACKUP);
    expect((await a.cmd.makePick('p-001')).ok).toBe(true);
    const res = await stale.cmd.makePick('p-002'); // still thinks pick 1 is next
    expect(res.ok).toBe(false);
    await stale.refresh();
    expect((await stale.cmd.makePick('p-002')).ok).toBe(true);
    expect((await a.refresh()).picks.map((p) => p.n)).toEqual([1, 2]);
  });

  it('coaches cannot pick; Start draft is blocked while players are unscored', async () => {
    await seed('review');
    const coach = await screen(COACH);
    expect((await coach.cmd.makePick('p-001')).ok).toBe(false);

    const s = await screen(COMMISH);
    await s.cmd.updatePlayer('p-010', { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' });
    await s.refresh();
    const res = await s.cmd.startDraft();
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/no scores yet/);
  });

  it('only a league admin stops the draft once picks exist; team names stay editable', async () => {
    await seed('drafting');
    const s = await screen(COMMISH);
    await s.cmd.makePick('p-001');
    await s.refresh();
    expect((await s.cmd.stopDraft()).ok).toBe(false);
    expect((await s.cmd.updateTeamNames({ 'team-1': 'Cardinals' })).ok).toBe(true);
    const admin = await screen(ADMIN);
    expect((await admin.cmd.stopDraft()).ok).toBe(true);
  });
});

describe('board set up through the data layer', () => {
  it('pre-draft assign + remove, draft date + lock, phase moves, seed re-roll', async () => {
    await seed('review');
    const s = await screen(COMMISH);
    expect((await s.cmd.assignPreDraft(3, 'team-1', 'p-050')).ok).toBe(true);
    await s.refresh();
    expect(s.data.preDraft.some((p) => p.slotKey === '3-team-1')).toBe(true);
    expect((await s.cmd.removePreDraft('3-team-1')).ok).toBe(true);

    const draftAt = NOW + 5 * DAY;
    expect((await s.cmd.setDraftAt(draftAt)).ok).toBe(true);
    await s.refresh();
    expect(s.data.config.coachLockAt).toBe(draftAt - DAY);
    expect((await s.cmd.setPhase('setup')).ok).toBe(true);
    expect((await s.cmd.rerollTieBreakSeed()).ok).toBe(true);
    await s.refresh();
    expect(s.data.config.tieBreakSeed).not.toBe('mock-seed-1');
  });

  it('saveTeams syncs coach members and keeps the commissioner role', async () => {
    await seed('review');
    const s = await screen(COMMISH);
    const teams = s.data.config.teams.map((t) =>
      t.id === 'team-1' ? { ...t, coaches: [{ firstName: 'New', lastName: 'Coach', email: ' New.Coach@Example.com ' }] } : t,
    );
    expect((await s.cmd.saveTeams({ teams, rounds: 17 })).ok).toBe(true);
    const data = await s.refresh();
    expect(data.members.find((m) => m.email === MOCK_COMMISSIONER)?.roles).toEqual(['commissioner']);
    expect(data.members.find((m) => m.email === 'new.coach@example.com')).toMatchObject({ roles: ['coach'], teamId: 'team-1' });
    expect(data.members.some((m) => m.email === 'coach1b@example.com')).toBe(false); // removed coach-only member

    const blank = teams.map((t) => (t.id === 'team-2' ? { ...t, coaches: [{ firstName: 'No', lastName: 'Email', email: '' }] } : t));
    expect(await s.cmd.saveTeams({ teams: blank, rounds: 17 })).toMatchObject({ ok: false, reason: 'Every coach needs an email address.' });
    const typo = teams.map((t) => (t.id === 'team-2' ? { ...t, coaches: [{ firstName: 'Bad', lastName: 'Email', email: 'bad@' }] } : t));
    expect(await s.cmd.saveTeams({ teams: typo, rounds: 17 })).toMatchObject({ ok: false, reason: '"bad@" is not a valid coach email.' });
  });

  it('imports a full division of players in one call, and records adjustments', async () => {
    await seed('setup');
    const s = await screen(COMMISH);
    const big = buildAaaFixture({ teamCount: 12, rounds: 10, now: NOW }).players.map((p) => ({ ...p, id: `imp-${p.id}` }));
    expect((await s.cmd.importPlayers(big)).ok).toBe(true);
    await s.refresh();
    expect(s.data.players).toHaveLength(68 + 120);
    expect((await s.cmd.setPlayerAdjustment('p-005', 0.5, 'Fall ball')).ok).toBe(true);
    await s.refresh();
    expect(s.data.players.find((p) => p.id === 'p-005')).toMatchObject({ commishAdjustment: 0.5, adjustmentBy: MOCK_COMMISSIONER });
    expect((await s.cmd.setPlayerAdjustment('p-005', null)).ok).toBe(true);
    await s.refresh();
    expect(s.data.players.find((p) => p.id === 'p-005')?.commishAdjustment).toBeUndefined();
  });

  it('coach suggestions: submit and delete their own while open', async () => {
    await seed('review');
    const coach = await screen(COACH);
    expect((await coach.cmd.submitRoundSuggestion('p-040', 2, 'quick')).ok).toBe(true);
    const mine = (await coach.refresh()).suggestions.find((x) => x.playerId === 'p-040')!;
    expect(mine).toMatchObject({ coachEmail: MOCK_COACH, status: 'open', note: 'quick' });
    expect((await coach.cmd.deleteRoundSuggestion(mine.id)).ok).toBe(true);
    expect(await coach.cmd.submitRoundSuggestion('p-040', 2, 'x'.repeat(501))).toMatchObject({
      ok: false,
      reason: 'Keep the note to 500 characters or fewer.',
    });
  });

  it('commissioners resolve suggestions without touching the stored expireAt', async () => {
    await seed('review');
    // A stored expireAt that differs from what computeExpireAt would give today.
    const stored = Timestamp.fromMillis(NOW + 900 * DAY);
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore() as unknown as Firestore, `divisions/${MOCK_AAA_ID}/roundSuggestions/s-1`), { expireAt: stored });
    });
    const s = await screen(COMMISH);
    expect((await s.cmd.resolveRoundSuggestion('s-1', 'resolved')).ok).toBe(true);
    const after = await getDoc(doc(s.db, `divisions/${MOCK_AAA_ID}/roundSuggestions/s-1`));
    expect(after.data()).toMatchObject({ status: 'resolved' });
    expect((after.data()?.expireAt as Timestamp).toMillis()).toBe(stored.toMillis());
  });
});

describe('sign-in roles and League HQ', () => {
  it('finds every role for a multi-role email and stamps sign-in', async () => {
    await seed('review');
    const db = as(env, MOCK_COMMISSIONER);
    const choices = await loadRoleChoices(db, MOCK_COMMISSIONER);
    expect(choices.map((c) => c.role)).toEqual(['commissioner', 'coach']);
    expect(choices[1]).toMatchObject({ teamId: 'team-1', teamLabel: 'Team 1 · Subramanian/Jones', divisionLabel: 'AAA · Spring 2027' });
    await stampSignedIn(db, MOCK_COMMISSIONER, choices, NOW);
    const me = await getDoc(doc(db, `divisions/${MOCK_AAA_ID}/members/${MOCK_COMMISSIONER}`));
    expect(me.data()?.signedInAt).toBe(NOW);

    const adminChoices = await loadRoleChoices(as(env, MOCK_SUPER_ADMIN), MOCK_SUPER_ADMIN);
    expect(adminChoices[0]).toEqual({ role: 'super_admin' });
  });

  it('league admins create a division and add a commissioner; others are refused', async () => {
    await seed('review');
    const db = as(env, MOCK_SUPER_ADMIN);
    let latest: LeagueSnapshot | null = null;
    const unsub = subscribeLeague(db, (s) => {
      latest = s;
    });
    await expect.poll(() => (latest as LeagueSnapshot | null)?.divisions.aaa?.players.length).toBe(68);
    const cmd = createLeagueCommands(db, MOCK_SUPER_ADMIN, () => latest);
    expect((await cmd.createDivision('majors')).ok).toBe(true);
    const majors = await getDoc(doc(db, 'divisions/2027_SPRING_majors'));
    expect((majors.data()?.seasonEnd as Timestamp).toMillis()).toBe(Date.UTC(2027, 6, 31, 23, 59, 59));
    expect((await cmd.addCommissioner('2027_SPRING_majors', 'Maj Commish', 'Maj@Example.com')).ok).toBe(true);
    await expect.poll(() => (latest as LeagueSnapshot | null)?.divisions.majors?.members.map((m) => m.roles)).toEqual([['commissioner']]);
    expect((await cmd.createSeason(2027, 'FALL')).ok).toBe(true);
    unsub();

    const notAdmin = createLeagueCommands(as(env, MOCK_COMMISSIONER), MOCK_COMMISSIONER, () => latest);
    expect((await notAdmin.createDivision('pony')).ok).toBe(false);
  });
});
