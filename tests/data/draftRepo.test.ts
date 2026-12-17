import { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, Firestore, getDoc, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadRoleChoices, stampSignedIn } from '../../src/v2/data/authRepo';
import { Actor, createDraftCommands, DivisionData, DivisionSnapshot, subscribeDivision } from '../../src/v2/data/draftRepo';
import { createLeagueCommands, LeagueSnapshot, subscribeLeague } from '../../src/v2/data/leagueRepo';
import { computeAdjustmentForTargetRound, deriveDraft, planEnrollment } from '../../src/v2/core';
import { buildAaaFixture, MOCK_AAA_ID, MOCK_COACH, MOCK_COMMISSIONER, MOCK_SUPER_ADMIN } from '../../src/v2/state/mock/fixtures';
import { as, clearFirestore, setupEnv } from '../rules/helpers';
import { ADMIN, BACKUP, COACH, COMMISH, DAY, NOW, seed } from './seed';

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await setupEnv();
});
afterAll(async () => {
  await env.cleanup();
});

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
  await clearFirestore(env);
});

describe('subscribeDivision', () => {
  it('gives managers everything and coaches only their own suggestions; hides the board until opened', async () => {
    await seed(env, 'review');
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
  it('starts the draft, drafts twins (pick, then the sibling card), and undoes them together', async () => {
    await seed(env, 'review');
    const s = await screen(COMMISH);
    expect((await s.cmd.startDraft()).ok).toBe(true);
    await s.refresh();
    const res = await s.cmd.makePick('p-021');
    expect(res).toMatchObject({ ok: true });
    // The twin waits on the sibling card (M) until Draft to team.
    expect((await s.refresh()).picks.map((p) => p.playerId)).toEqual(['p-021']);
    expect((await s.cmd.makePick('p-001')).ok).toBe(false);
    expect((await s.cmd.draftSiblings(1)).ok).toBe(true);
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
    await seed(env, 'drafting');
    const a = await screen(COMMISH);
    const b = await screen(BACKUP);
    const [ra, rb] = await Promise.all([a.cmd.makePick('p-001'), b.cmd.makePick('p-002')]);
    expect([ra.ok, rb.ok].filter(Boolean)).toHaveLength(1);
    const loser = ra.ok ? rb : ra;
    expect(loser.reason).toMatch(/Another pick was saved first/);
    expect((await a.refresh()).picks).toHaveLength(1);
  });

  it('rejects a pick from a stale screen, then succeeds after refreshing', async () => {
    await seed(env, 'drafting');
    const a = await screen(COMMISH);
    const stale = await screen(BACKUP);
    expect((await a.cmd.makePick('p-001')).ok).toBe(true);
    const res = await stale.cmd.makePick('p-002'); // still thinks pick 1 is next
    expect(res.ok).toBe(false);
    await stale.refresh();
    expect((await stale.cmd.makePick('p-002')).ok).toBe(true);
    expect((await a.refresh()).picks.map((p) => p.n)).toEqual([1, 2]);
  });

  it('coaches cannot pick; Start draft goes ahead with an unscored player, who ranks last (M)', async () => {
    await seed(env, 'review');
    const coach = await screen(COACH);
    expect((await coach.cmd.makePick('p-001')).ok).toBe(false);

    const s = await screen(COMMISH);
    await s.cmd.updatePlayer('p-010', { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' });
    await s.refresh();
    const res = await s.cmd.startDraft();
    expect(res.ok).toBe(true);
    const data = await s.refresh();
    expect(data.config.phase).toBe('drafting');
    const pool = deriveDraft(data.config, data.players, data.preDraft, data.picks).pool;
    expect(pool[pool.length - 1].id).toBe('p-010');
    expect(pool[pool.length - 1].rawOverall).toBeNull();
  });

  it('clearing an optional player field removes it from Firestore (sibling link)', async () => {
    await seed(env, 'review');
    const s = await screen(COMMISH);
    const before = (await s.refresh()).players.find((p) => p.id === 'p-021')!;
    expect(before.siblingGroupId).toBe('fam-twins');
    expect((await s.cmd.updatePlayer('p-021', { siblingGroupId: undefined, notes: 'kept' })).ok).toBe(true);
    const after = (await s.refresh()).players.find((p) => p.id === 'p-021')!;
    expect(after.siblingGroupId).toBeUndefined();
    expect(after.notes).toBe('kept');
    expect('siblingGroupId' in after).toBe(false);
  });

  it('only a league admin stops the draft once picks exist; team names stay editable', async () => {
    await seed(env, 'drafting');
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
    await seed(env, 'review');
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

  it('records sheet uploads on the division (file name and counts only)', async () => {
    await seed(env, 'review');
    const s = await screen(COMMISH);
    expect((await s.cmd.recordUpload('2027_SPRING', 'evals-pre.xlsx', 18)).ok).toBe(true);
    expect((await s.cmd.recordUpload('enrollment', 'enrollment.csv', 64)).ok).toBe(true);
    expect((await s.cmd.recordUpload('bad key!', 'x.csv', 1)).ok).toBe(false);
    await s.refresh();
    expect(s.data.config.uploads?.['2027_SPRING']).toMatchObject({ fileName: 'evals-pre.xlsx', count: 18, by: COMMISH.email });
    expect(s.data.config.uploads?.enrollment).toMatchObject({ fileName: 'enrollment.csv', count: 64 });
  });

  it('coaches’ kids: placed at their projected round, then follow a re-rank (two commits the rules allow)', async () => {
    await seed(env, 'review');
    const s = await screen(COMMISH);
    const derived = () => deriveDraft(s.data.config, s.data.players, s.data.preDraft, s.data.picks);
    const kid = derived().pool.find((p) => p.fullPoolProjectedRound === 4 && !derived().takenPlayerIds.has(p.id))!;
    expect((await s.cmd.placeCoachKids([{ playerId: kid.id, teamId: 'team-2' }])).ok).toBe(true);
    await s.refresh();
    expect(s.data.preDraft.find((e) => e.playerId === kid.id)).toMatchObject({ teamId: 'team-2', round: 4 });

    const adj = computeAdjustmentForTargetRound(derived().pool, kid.id, 1, s.data.config.teams.length)!;
    expect((await s.cmd.setPlayerAdjustment(kid.id, adj)).ok).toBe(true);
    await s.refresh();
    expect(s.data.preDraft.find((e) => e.playerId === kid.id)).toMatchObject({ teamId: 'team-2', round: 1, slotKey: '1-team-2' });
    expect(s.data.preDraft.some((e) => e.slotKey === '4-team-2')).toBe(false);
  });

  it('Next: set-up stage moves 1 → 2 → 3 only once the stage before is done (M)', async () => {
    await seed(env, 'setup');
    const s = await screen(COMMISH);
    expect((await s.cmd.setSetupStep(3)).ok).toBe(false); // one stage at a time
    expect((await s.cmd.setSetupStep(2)).ok).toBe(true);
    await s.refresh();
    expect(s.data.config.setupStep).toBe(2);
    expect((await s.cmd.setSetupStep(3)).ok).toBe(true);
    await s.refresh();
    expect(s.data.config.setupStep).toBe(3);
  });

  it('Open to coaches from set-up stores stage 3 and moves to review (agy #50)', async () => {
    await seed(env, 'setup');
    const s = await screen(COMMISH);
    expect((await s.cmd.setDraftAt(NOW + 5 * DAY)).ok).toBe(true);
    expect((await s.cmd.setCoachesCanView(true)).ok).toBe(true);
    await s.refresh();
    expect(s.data.config).toMatchObject({ phase: 'review', coachesCanView: true, setupStep: 3 });
  });

  it('coaches’ kids: Assign places many kids at once, within Firestore’s per-batch rule limits', async () => {
    await seed(env, 'review');
    const s = await screen(COMMISH);
    const d = deriveDraft(s.data.config, s.data.players, s.data.preDraft, s.data.picks);
    const free = d.pool.filter((p) => !d.takenPlayerIds.has(p.id));
    const teams = s.data.config.teams.map((t) => t.id);
    const kids = free.slice(0, teams.length * 6).map((p, i) => ({ playerId: p.id, teamId: teams[i % teams.length] }));
    const res = await s.cmd.placeCoachKids(kids);
    expect(res).toMatchObject({ ok: true });
    await s.refresh();
    for (const k of kids) expect(s.data.preDraft.some((e) => e.playerId === k.playerId && e.teamId === k.teamId)).toBe(true);
  });

  it('enrollment: not-enrolled players leave the pool, and a placed coach’s kid comes off the board', async () => {
    await seed(env, 'review');
    const s = await screen(COMMISH);
    const derived = () => deriveDraft(s.data.config, s.data.players, s.data.preDraft, s.data.picks);
    const kid = derived().pool.find((p) => !derived().takenPlayerIds.has(p.id))!;
    expect((await s.cmd.placeCoachKids([{ playerId: kid.id, teamId: 'team-2' }])).ok).toBe(true);
    await s.refresh();
    expect(s.data.preDraft.some((e) => e.playerId === kid.id)).toBe(true);

    const total = s.data.players.length;
    const records = s.data.players
      .filter((p) => p.id !== kid.id)
      .map((p) => ({ name: p.name, division: 'aaa' as const, unavailableDays: [], availabilityRaw: 'None', isPlayUpRequest: false, newToDivision: false, specialNeeds: '' }));
    const plan = planEnrollment(s.data.players, records, 'aaa');
    expect((await s.cmd.importPlayers(plan.players)).ok).toBe(true);
    await s.refresh();
    expect(s.data.players).toHaveLength(total); // kept, just hidden
    expect(s.data.players.find((p) => p.id === kid.id)?.enrolled).toBe(false);
    expect(derived().pool).toHaveLength(total - 1);
    expect(s.data.preDraft.some((e) => e.playerId === kid.id)).toBe(false);
    expect(derived().integrityIssues).toEqual([]);
  });

  it('saveTeams syncs coach members and keeps the commissioner role', async () => {
    await seed(env, 'review');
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
    await seed(env, 'setup');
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
    await seed(env, 'review');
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
    await seed(env, 'review');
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
    await seed(env, 'review');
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
    await seed(env, 'review');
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

    // "Create season" activates the new season at once, before any snapshot shows it.
    const stale = createLeagueCommands(db, MOCK_SUPER_ADMIN, () => null);
    expect((await stale.createSeason(2028, 'SPRING')).ok).toBe(true);
    expect(await stale.setActiveSeason('2028_SPRING')).toMatchObject({ ok: true });
    expect((await getDoc(doc(db, 'config/app'))).data()?.activeSeasonId).toBe('2028_SPRING');
    expect((await stale.setSeasonDraftAt('2028_SPRING', Date.UTC(2028, 2, 4, 23))).ok).toBe(true);
    expect((await stale.setActiveSeason('1999_FALL')).ok).toBe(false);

    const notAdmin = createLeagueCommands(as(env, MOCK_COMMISSIONER), MOCK_COMMISSIONER, () => latest);
    expect((await notAdmin.createDivision('pony')).ok).toBe(false);
  });

  it('creates a division with blank teams, rounds and a commissioner; season draft time reaches every division', async () => {
    await seed(env, 'review');
    const db = as(env, MOCK_SUPER_ADMIN);
    let latest: LeagueSnapshot | null = null;
    const unsub = subscribeLeague(db, (s) => {
      latest = s;
    });
    await expect.poll(() => (latest as LeagueSnapshot | null)?.seasons.length).toBeGreaterThan(0);
    const seasonId = (latest as unknown as LeagueSnapshot).activeSeasonId!;
    const cmd = createLeagueCommands(db, MOCK_SUPER_ADMIN, () => latest);
    expect((await cmd.createDivision('majors', { teamCount: 1 })).ok).toBe(false);

    const draftAt = Date.UTC(2027, 2, 6, 23, 0);
    const set = await cmd.setSeasonDraftAt(seasonId, draftAt);
    expect(set).toMatchObject({ ok: true, warnings: [] });
    const aaa = await getDoc(doc(db, `divisions/${MOCK_AAA_ID}`));
    expect((aaa.data()?.draftAt as Timestamp).toMillis()).toBe(draftAt);
    expect((aaa.data()?.coachLockAt as Timestamp).toMillis()).toBe(draftAt - 24 * 3600_000);
    await expect.poll(() => (latest as LeagueSnapshot | null)?.seasons.find((s) => s.id === seasonId)?.draftAt).toBe(draftAt);

    const res = await cmd.createDivision('majors', { teamCount: 8, rounds: 12, commissioner: { name: 'Maj Commish', email: 'Maj@Example.com' } });
    expect(res.ok).toBe(true);
    const majors = (await getDoc(doc(db, 'divisions/2027_SPRING_majors'))).data()!;
    expect(majors.teams.map((t: { slotIndex: number }) => t.slotIndex)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(majors.rounds).toBe(12);
    expect((majors.draftAt as Timestamp).toMillis()).toBe(draftAt);
    const commish = await getDoc(doc(db, 'divisions/2027_SPRING_majors/members/maj@example.com'));
    expect(commish.data()?.roles).toEqual(['commissioner']);
    unsub();
  });
});
