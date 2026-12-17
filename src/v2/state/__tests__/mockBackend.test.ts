import { describe, expect, it } from 'vitest';
import { computeAdjustmentForTargetRound } from '../../core';
import { buildAaaFixture, MOCK_AAA_ID, MOCK_COACH, MOCK_COMMISSIONER, MOCK_STRANGER, MOCK_SUPER_ADMIN } from '../mock/fixtures';
import { createMockBackend, MockBackend } from '../mock/mockBackend';

const NOW = Date.UTC(2027, 2, 1, 17, 0);

function backend(opts: Parameters<typeof createMockBackend>[0] = {}): MockBackend {
  let now = NOW;
  return createMockBackend({ now: () => now++, divisions: [buildAaaFixture({ now: NOW })], ...opts });
}

describe('mock auth routing (D24)', () => {
  it('sends one-role users straight in and asks multi-role users every time', async () => {
    const b = backend();
    expect(b.authSnapshot().status).toBe('signed_out');

    b.signInAs(MOCK_COACH);
    expect(b.authSnapshot()).toMatchObject({ status: 'ready', active: { role: 'coach', divisionId: MOCK_AAA_ID, teamId: 'team-3' } });

    b.signInAs(MOCK_COMMISSIONER); // commissioner + coach of Team 1
    const snap = b.authSnapshot();
    expect(snap.status).toBe('choose_role');
    expect(snap.choices.map((c) => c.role)).toEqual(['commissioner', 'coach']);
    b.auth.chooseRole(snap.choices[0]);
    expect(b.authSnapshot().status).toBe('ready');
    b.auth.switchRole();
    expect(b.authSnapshot().status).toBe('choose_role');

    b.signInAs(MOCK_STRANGER);
    expect(b.authSnapshot().status).toBe('not_set_up');
  });

  it('labels coach role cards and drops a chosen role that no longer exists', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    expect(b.authSnapshot().user?.displayName).toBe('Pat Subramanian');
    const coachChoice = b.authSnapshot().choices.find((c) => c.role === 'coach')!;
    expect(coachChoice.teamLabel).toBe('Team 1 · Subramanian/Jones');

    b.auth.chooseRole(coachChoice);
    expect(b.authSnapshot().active?.role).toBe('coach');
    // Remove Pat as Team 1's coach: the chosen coach role is gone, so only commissioner remains.
    const cfg = b.division(MOCK_AAA_ID)!.config;
    const teams = cfg.teams.map((t) => (t.id === 'team-1' ? { ...t, coaches: t.coaches.slice(1) } : t));
    await b.draftCommands(MOCK_AAA_ID).saveTeams({ teams, rounds: cfg.rounds });
    expect(b.authSnapshot()).toMatchObject({ status: 'ready', active: { role: 'commissioner' } });
  });

  it('email link: sent, then signed in on completion', async () => {
    const b = backend();
    expect((await b.auth.sendEmailLink('nope')).ok).toBe(false);
    expect((await b.auth.sendEmailLink(' Sam.Coach@Example.com ')).ok).toBe(true);
    expect(b.authSnapshot()).toMatchObject({ status: 'email_link_sent', emailLinkSentTo: MOCK_COACH });
    b.completeEmailLink();
    expect(b.authSnapshot().user?.email).toBe(MOCK_COACH);
    const me = b.division(MOCK_AAA_ID)!.members.find((m) => m.email === MOCK_COACH)!;
    expect(me.signedInAt).toBeTypeOf('number'); // League HQ shows "✓ Signed in"
  });

  it('a link opened on another device asks for the email first', async () => {
    const b = backend();
    await b.auth.sendEmailLink(MOCK_COACH);
    b.openEmailLinkElsewhere();
    expect(b.authSnapshot()).toMatchObject({ status: 'confirm_email', emailLinkSentTo: null });
    expect(await b.auth.confirmEmailLink('other@example.com')).toMatchObject({ ok: false });
    expect((await b.auth.confirmEmailLink(' Sam.Coach@Example.com ')).ok).toBe(true);
    expect(b.authSnapshot()).toMatchObject({ status: 'ready', user: { email: MOCK_COACH } });
  });

  it('an expired link shows its reason on the sign-in panel until the next attempt', async () => {
    const b = backend();
    await b.auth.sendEmailLink(MOCK_COACH);
    b.openExpiredEmailLink();
    expect(b.authSnapshot()).toMatchObject({ status: 'signed_out', notice: expect.stringMatching(/expired/) });
    await b.auth.sendEmailLink(MOCK_COACH);
    expect(b.authSnapshot().notice).toBeNull();
  });

  it('"Use a different email" returns to the sign-in panel', async () => {
    const b = backend();
    await b.auth.sendEmailLink(MOCK_COACH);
    b.auth.cancelEmailLink();
    expect(b.authSnapshot()).toMatchObject({ status: 'signed_out', emailLinkSentTo: null });
  });

  it('keeps snapshots referentially stable until something changes', () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const a = b.draftSnapshot(MOCK_AAA_ID);
    expect(b.draftSnapshot(MOCK_AAA_ID)).toBe(a);
    b.setOffline(true);
    const c = b.draftSnapshot(MOCK_AAA_ID);
    expect(c).not.toBe(a);
    expect(c.offline).toBe(true);
  });
});

describe('mock division access', () => {
  it('hides the division from coaches until it is opened, and hides members from them', async () => {
    const b = createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW, coachesCanView: false })] });
    b.signInAs(MOCK_COACH);
    expect(b.draftSnapshot(MOCK_AAA_ID).error).toMatch(/not opened/);

    b.signInAs(MOCK_COMMISSIONER);
    expect((await b.draftCommands(MOCK_AAA_ID).setCoachesCanView(true)).ok).toBe(true);
    b.signInAs(MOCK_COACH);
    const snap = b.draftSnapshot(MOCK_AAA_ID);
    expect(snap.error).toBeNull();
    expect(snap.members).toEqual([]);
    expect(snap.viewer).toMatchObject({ isCoach: true, canManage: false, teamId: 'team-3' });
    expect(snap.columns[0]).toMatchObject({ displayName: 'Team 1', coachLastNames: 'Subramanian/Jones' });
  });

  it('coach suggestions follow the lock (D20)', async () => {
    let now = NOW;
    const b = createMockBackend({ now: () => now, divisions: [buildAaaFixture({ now: NOW })] });
    b.signInAs(MOCK_COACH);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    expect(b.draftSnapshot(MOCK_AAA_ID).canSuggest).toBe(true);
    expect((await cmd.submitRoundSuggestion('p-050', 3, ' looks quick ')).ok).toBe(true);
    expect(b.draftSnapshot(MOCK_AAA_ID).roundSuggestions.map((s) => s.note)).toEqual(['Pitched well in fall ball.', 'looks quick']);

    now = b.division(MOCK_AAA_ID)!.config.coachLockAt!;
    b.tick();
    expect(b.draftSnapshot(MOCK_AAA_ID).canSuggest).toBe(false);
    const late = await cmd.submitRoundSuggestion('p-051', 3);
    expect(late).toMatchObject({ ok: false, reason: 'Suggestions are closed.' });

    // Commissioners are never locked.
    b.signInAs(MOCK_COMMISSIONER);
    expect((await b.draftCommands(MOCK_AAA_ID).updatePlayer('p-051', { notes: 'ok' })).ok).toBe(true);
  });
});

describe('mock live draft', () => {
  it('starts the draft with unscored players; they rank at the bottom (M)', async () => {
    const b = createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW, withOpenItems: true })] });
    b.signInAs(MOCK_COMMISSIONER);
    const res = await b.draftCommands(MOCK_AAA_ID).startDraft();
    expect(res.ok).toBe(true);
    const pool = b.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    const firstUnscored = pool.findIndex((p) => p.rawOverall === null);
    expect(firstUnscored).toBeGreaterThan(0);
    expect(pool.slice(firstUnscored).every((p) => p.rawOverall === null)).toBe(true);
  });

  it('drafts twins together, undoes them together, and only admins stop after picks', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    expect((await cmd.startDraft()).ok).toBe(true);
    expect(b.draftSnapshot(MOCK_AAA_ID).stage?.key).toBe('draft');

    const pick = await cmd.makePick('p-021');
    expect(pick.ok).toBe(true);
    // The twin waits on the sibling card until "Draft to team" (M).
    expect(b.division(MOCK_AAA_ID)!.picks).toHaveLength(1);
    expect(b.draftSnapshot(MOCK_AAA_ID).derived?.pendingSiblings?.placements[0].playerId).toBe('p-065');
    expect((await cmd.makePick('p-001')).ok).toBe(false);
    expect((await cmd.draftSiblings(1)).ok).toBe(true);
    const picks = b.division(MOCK_AAA_ID)!.picks;
    expect(picks).toHaveLength(2);
    expect(picks[1]).toMatchObject({ playerId: 'p-065', linkedToPick: 1, teamId: picks[0].teamId });

    expect(await cmd.stopDraft()).toMatchObject({ ok: false, reason: expect.stringMatching(/league admin/) });

    expect((await cmd.undoLastPick()).ok).toBe(true);
    expect(b.division(MOCK_AAA_ID)!.picks).toHaveLength(0);
    expect((await cmd.stopDraft()).ok).toBe(true); // no live picks: commissioner may stop
  });

  it('runs a whole draft to completion through the commands', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    for (let i = 0; i < 200; i++) {
      const snap = b.draftSnapshot(MOCK_AAA_ID);
      if (!snap.derived?.nextTurn) break;
      const res = await cmd.makePick(snap.derived.availablePlayers[0].id, { conflictOverride: true });
      expect(res.ok).toBe(true);
      if (b.draftSnapshot(MOCK_AAA_ID).derived?.pendingSiblings) expect((await cmd.draftSiblings()).ok).toBe(true);
    }
    const done = b.draftSnapshot(MOCK_AAA_ID).derived!;
    expect(done.phase).toBe('complete');
    expect(done.integrityIssues).toEqual([]);
    expect((await cmd.makePick(done.availablePlayers[0]?.id ?? 'x')).ok).toBe(false);

    expect((await cmd.updateTeamNames({ 'team-1': ' Cardinals ' })).ok).toBe(true);
    expect(b.draftSnapshot(MOCK_AAA_ID).columns[0].displayName).toBe('Cardinals');
  });

  it('undo works only while drafting', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    await cmd.makePick('p-001');
    b.signInAs(MOCK_SUPER_ADMIN);
    expect((await b.draftCommands(MOCK_AAA_ID).stopDraft()).ok).toBe(true); // emergency stop
    expect(await b.draftCommands(MOCK_AAA_ID).undoLastPick()).toMatchObject({ ok: false });
  });

  it('refuses a stale pick (expectedPickNumber) and keeps the confirmed conflict on the right turn', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    expect((await cmd.makePick('p-001', { expectedPickNumber: 1 })).ok).toBe(true);
    const stale = await cmd.makePick('p-002', { expectedPickNumber: 1, conflictOverride: true });
    expect(stale).toMatchObject({ ok: false, reason: expect.stringMatching(/moved on/) });
    expect(b.division(MOCK_AAA_ID)!.picks).toHaveLength(1);
  });

  it('backup carries the stored records as saved, limited to what the viewer may read', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    await cmd.makePick('p-001');
    const stored = b.division(MOCK_AAA_ID)!;
    const mine = b.draftSnapshot(MOCK_AAA_ID).backup!;
    expect(mine.picks).toEqual(stored.picks); // original by/at, not the exporter's
    expect(mine.picks[0].by).toBe(MOCK_COMMISSIONER);
    expect(mine.players).toHaveLength(stored.players.length);
    expect(mine.preDraft).toEqual(stored.preDraft);
    expect(mine.members!.length).toBeGreaterThan(0);

    b.signInAs(MOCK_COACH);
    const coachView = b.draftSnapshot(MOCK_AAA_ID).backup!;
    expect(coachView.members).toEqual([]);
    expect(coachView.suggestions!.every((s) => s.coachEmail === MOCK_COACH)).toBe(true);
  });

  it('clearing an optional player field removes it, like Firestore', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    expect((await b.draftCommands(MOCK_AAA_ID).updatePlayer('p-021', { siblingGroupId: undefined })).ok).toBe(true);
    const p = b.division(MOCK_AAA_ID)!.players.find((x) => x.id === 'p-021')!;
    expect('siblingGroupId' in p).toBe(false);
  });

  it('coaches cannot draft', async () => {
    const b = backend();
    b.signInAs(MOCK_COACH);
    expect((await b.draftCommands(MOCK_AAA_ID).makePick('p-001')).ok).toBe(false);
  });
});

describe('mock setup commands', () => {
  it('moves Review ↔ Board set up without opening to coaches', async () => {
    const b = createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW, phase: 'setup', coachesCanView: false })] });
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    expect((await cmd.setPhase('review')).ok).toBe(true);
    expect(b.draftSnapshot(MOCK_AAA_ID).stage?.key).toBe('board_setup');
    expect((await cmd.startDraft()).ok).toBe(true); // no need to open to coaches first
  });

  it('opening to coaches needs a draft date', async () => {
    const b = createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW, coachesCanView: false })] });
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    await cmd.setDraftAt(null);
    expect(await cmd.setCoachesCanView(true)).toMatchObject({ ok: false, reason: 'Set the draft date and time first.' });
    await cmd.setDraftAt(NOW + 5 * 86_400_000);
    expect((await cmd.setCoachesCanView(true)).ok).toBe(true);
    // Opening to coaches finishes set-up: the stored stage says 3 (agy #50).
    expect(b.division(MOCK_AAA_ID)!.config.setupStep).toBe(3);
  });

  it('normalises coach emails and keeps member names fresh', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cfg = b.division(MOCK_AAA_ID)!.config;
    const teams = cfg.teams.map((t) =>
      t.id === 'team-3' ? { ...t, coaches: [{ firstName: 'Samantha', lastName: 'Okafor', email: ' Sam.Coach@Example.com ' }] } : t,
    );
    await b.draftCommands(MOCK_AAA_ID).saveTeams({ teams, rounds: cfg.rounds });
    const d = b.division(MOCK_AAA_ID)!;
    expect(d.config.teams[2].coaches[0].email).toBe(MOCK_COACH);
    expect(d.members.find((m) => m.email === MOCK_COACH)?.name).toBe('Samantha Okafor');
  });

  it('syncs coach members from Teams & coaches but keeps the commissioner role (D17)', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cfg = b.division(MOCK_AAA_ID)!.config;
    const teams = cfg.teams.map((t) => (t.id === 'team-1' ? { ...t, coaches: t.coaches.slice(1) } : t));
    expect((await b.draftCommands(MOCK_AAA_ID).saveTeams({ teams, rounds: cfg.rounds })).ok).toBe(true);
    const me = b.division(MOCK_AAA_ID)!.members.find((m) => m.email === MOCK_COMMISSIONER)!;
    expect(me.roles).toEqual(['commissioner']);
    expect(me.teamId).toBeUndefined();
  });

  it('pre-draft slots lock the slot and the player', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    expect(await cmd.assignPreDraft(2, 'team-1', 'p-099')).toMatchObject({ ok: false, reason: 'That slot is already filled.' });
    expect(await cmd.assignPreDraft(3, 'team-1', 'p-015')).toMatchObject({ ok: false, reason: 'That player is already placed.' });
    expect((await cmd.assignPreDraft(3, 'team-1', 'p-099')).ok).toBe(true);
    expect(await cmd.deletePlayer('p-099')).toMatchObject({ ok: false });
    expect((await cmd.removePreDraft('3-team-1')).ok).toBe(true);
    expect((await cmd.deletePlayer('p-099')).ok).toBe(true);
  });

  it('coaches’ kids follow the ranking: placed at their projected round, moved when re-ranked (M)', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    const pool = () => b.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    const kid = pool().find((p) => p.fullPoolProjectedRound === 5 && !b.draftSnapshot(MOCK_AAA_ID).derived!.takenPlayerIds.has(p.id))!;
    expect((await cmd.placeCoachKids([{ playerId: kid.id, teamId: 'team-5' }])).ok).toBe(true);
    const placed = () => b.division(MOCK_AAA_ID)!.preDraft.find((e) => e.playerId === kid.id);
    expect(placed()).toMatchObject({ teamId: 'team-5', round: 5, slotKey: '5-team-5' });

    // Re-rank the kid into round 2: the placement follows.
    const adj = computeAdjustmentForTargetRound(pool(), kid.id, 2, b.division(MOCK_AAA_ID)!.config.teams.length)!;
    expect((await cmd.setPlayerAdjustment(kid.id, adj)).ok).toBe(true);
    expect(placed()).toMatchObject({ teamId: 'team-5', round: 2, slotKey: '2-team-5' });

    // Undo puts them back where the evals put them.
    expect((await cmd.setPlayerAdjustment(kid.id, null)).ok).toBe(true);
    expect(placed()).toMatchObject({ round: 5 });
    // Every placed kid sits in their projected round (or the nearest open one on their team).
    for (const e of b.division(MOCK_AAA_ID)!.preDraft) {
      const p = pool().find((x) => x.id === e.playerId)!;
      expect(Math.abs(e.round - Math.min(p.fullPoolProjectedRound, b.division(MOCK_AAA_ID)!.config.rounds))).toBeLessThanOrEqual(1);
    }
  });

  it('Move to Round adjustment is recorded with who made it and cleared by Undo', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    const cmd = b.draftCommands(MOCK_AAA_ID);
    await cmd.setPlayerAdjustment('p-100', 0.75, 'Fall ball');
    expect(b.division(MOCK_AAA_ID)!.players.find((p) => p.id === 'p-100')).toMatchObject({
      commishAdjustment: 0.75,
      adjustmentBy: MOCK_COMMISSIONER,
      adjustmentReason: 'Fall ball',
    });
    await cmd.setPlayerAdjustment('p-100', null);
    expect(b.division(MOCK_AAA_ID)!.players.find((p) => p.id === 'p-100')?.commishAdjustment).toBeUndefined();
  });
});

describe('mock League HQ (D23)', () => {
  it('shows four division cards to admins only and manages commissioners', async () => {
    const b = backend();
    b.signInAs(MOCK_COMMISSIONER);
    expect(b.leagueSnapshot().error).toMatch(/league admins/);
    expect((await b.league.addLeagueAdmin('x@example.com')).ok).toBe(false);

    b.signInAs(MOCK_SUPER_ADMIN);
    const hq = b.leagueSnapshot();
    expect(hq.divisions.map((d) => [d.divisionLabel, d.exists])).toEqual([
      ['AA', false],
      ['AAA', true],
      ['Majors', false],
      ['Pony', false],
    ]);
    const aaa = hq.divisions[1];
    expect(aaa).toMatchObject({
      rosterSize: 120,
      teamCount: 12,
      coachLockedEarly: false,
      stage: { key: 'open_to_coaches' },
      topOpenItem: '2 coach suggestions waiting',
    });
    expect(aaa.commissioners).toEqual([{ name: 'Pat Subramanian', email: MOCK_COMMISSIONER, signedIn: true }]);

    expect((await b.league.addCommissioner(MOCK_AAA_ID, 'Backup Person', 'Backup@Example.com')).ok).toBe(true);
    expect((await b.league.createDivision('majors')).ok).toBe(true);
    expect(b.leagueSnapshot().divisions[2]).toMatchObject({ exists: true, stage: { key: 'teams_setup' } });
    expect((await b.league.removeLeagueAdmin(MOCK_SUPER_ADMIN)).ok).toBe(false); // keep at least one
  });
});
