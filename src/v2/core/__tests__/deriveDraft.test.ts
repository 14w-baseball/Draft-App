import { describe, expect, it } from 'vitest';
import {
  deriveDraft,
  makeSlotKey,
  makeTieBreakKey,
  seededTieOrder,
  validateLivePick,
  validateStartDraft,
} from '../deriveDraft';
import {
  DivisionConfig,
  LivePick,
  Player,
  PreDraftPick,
  Team,
  TieBreakResolution,
} from '../types';

function makeTeam(id: string, name = `Team ${id}`): Team {
  return {
    id,
    name,
    coaches: `Coach ${id}`,
    practiceDays: ['TUE'],
    coachEmails: [`coach-${id}@example.com`],
  };
}

function makePlayer(id: string, overall: number, name = `Player ${id}`): Player {
  return {
    id,
    name,
    unavailableDays: [],
    availabilityRaw: 'None',
    powerH: overall,
    contactH: overall,
    infieldF: overall,
    outfieldF: overall,
    accuracyT: overall,
    powerT: overall,
    speedB: overall,
    aggrB: overall,
    pitcherStatus: 'No',
    speedP: 0,
    strikesP: 0,
    isCatcher: false,
    awareness: 'Med',
    maturity: 'Med',
    overall,
    normalizedScore: overall / 5,
    projectedRound: 1,
    newToDivision: false,
    potentialFieldPosition: '',
    potentialDraftPick: '',
    notes: '',
    specialNeeds: '',
  };
}

function makeConfig(overrides: Partial<DivisionConfig> = {}): DivisionConfig {
  return {
    id: '2026_SPRING_MAJORS',
    seasonYear: 2026,
    seasonType: 'SPRING',
    division: 'majors',
    rounds: 3,
    phase: 'drafting',
    coachesCanView: true,
    tieBreakSeed: '2026_SPRING_MAJORS',
    tieBreakMode: 'seeded',
    teams: [makeTeam('t1'), makeTeam('t2'), makeTeam('t3')],
    ...overrides,
  };
}

describe('deriveDraft', () => {
  it('orders each round by lowest cumulative team score first', () => {
    const config = makeConfig({ rounds: 2 });
    const players = [
      makePlayer('p1', 5.0),
      makePlayer('p2', 4.0),
      makePlayer('p3', 3.0),
      makePlayer('p4', 2.5),
      makePlayer('p5', 2.0),
      makePlayer('p6', 1.5),
    ];

    // Pre-draft gives t3=5.0, t1=3.0 (in round 2), t2=0 -> Round 1 order: t2 (0), t1 (3), t3 (5)
    const preDraft: PreDraftPick[] = [
      { slotKey: makeSlotKey(2, 't1'), round: 2, teamId: 't1', playerId: 'p3', by: 'admin', at: 1 },
      { slotKey: makeSlotKey(2, 't3'), round: 2, teamId: 't3', playerId: 'p1', by: 'admin', at: 2 },
    ];

    const s0 = deriveDraft(config, players, preDraft, []);
    expect(s0.integrityIssues).toEqual([]);
    expect(s0.currentRound).toBe(1);
    expect(s0.currentRoundOrder).toEqual(['t2', 't1', 't3']);
    expect(s0.nextTurn).toEqual({
      nextPickNumber: 1,
      round: 1,
      teamId: 't2',
      slotKey: '1-t2',
    });

    // After Round 1 picks: t2 picks p2 (4.0), t1 picks p4 (2.5), t3 picks p5 (2.0)
    // Entering Round 2: only t2 needs a live pick (t1 & t3 already have pre-draft picks in R2)
    const livePicks: LivePick[] = [
      { n: 1, round: 1, teamId: 't2', playerId: 'p2', by: 'admin', at: 10 },
      { n: 2, round: 1, teamId: 't1', playerId: 'p4', by: 'admin', at: 20 },
      { n: 3, round: 1, teamId: 't3', playerId: 'p5', by: 'admin', at: 30 },
    ];

    const s1 = deriveDraft(config, players, preDraft, livePicks);
    expect(s1.integrityIssues).toEqual([]);
    expect(s1.currentRound).toBe(2);
    expect(s1.currentRoundOrder).toEqual(['t2']);
    expect(s1.nextTurn).toEqual({
      nextPickNumber: 4,
      round: 2,
      teamId: 't2',
      slotKey: '2-t2',
    });
    expect(s1.teamScores).toEqual({ t1: 5.5, t2: 4, t3: 7 });
  });

  it('never skips a tied team in seeded mode (2-way and 3-way ties)', () => {
    const config = makeConfig({ rounds: 2, tieBreakMode: 'seeded' });
    const players = [
      makePlayer('p1', 5),
      makePlayer('p2', 4),
      makePlayer('p3', 3),
      makePlayer('p4', 2),
      makePlayer('p5', 2),
      makePlayer('p6', 2),
    ];

    const expectedOrder = seededTieOrder(['t1', 't2', 't3'], config.tieBreakSeed, 1);
    expect(expectedOrder).toHaveLength(3);
    expect(new Set(expectedOrder)).toEqual(new Set(['t1', 't2', 't3']));

    const livePicks: LivePick[] = [];
    const draftedTeams: string[] = [];

    for (let i = 0; i < 3; i++) {
      const state = deriveDraft(config, players, [], livePicks);
      expect(state.integrityIssues).toEqual([]);
      expect(state.pendingTie).toBeNull();
      expect(state.nextTurn?.round).toBe(1);
      expect(state.nextTurn?.teamId).toBe(expectedOrder[i]);
      draftedTeams.push(state.nextTurn!.teamId);
      livePicks.push({
        n: i + 1,
        round: 1,
        teamId: state.nextTurn!.teamId,
        playerId: players[i].id,
        by: 'admin',
        at: i,
      });
    }

    expect(draftedTeams).toEqual(expectedOrder);

    const r2State = deriveDraft(config, players, [], livePicks);
    expect(r2State.integrityIssues).toEqual([]);
    expect(r2State.currentRound).toBe(2);
    expect(r2State.nextTurn?.teamId).toBe(expectedOrder[2]);
  });

  it('handles live_flip ties across all screens, picks every tied team in resolved order, and supports undo after completion', () => {
    const config = makeConfig({ rounds: 2, tieBreakMode: 'live_flip' });
    const players = [
      makePlayer('p1', 4.0),
      makePlayer('p2', 4.0),
      makePlayer('p3', 3.0),
      makePlayer('p4', 2.0),
      makePlayer('p5', 2.0),
      makePlayer('p6', 2.0),
    ];

    const r1TieBreak: TieBreakResolution = {
      key: makeTieBreakKey(1, ['t1', 't2', 't3']),
      round: 1,
      groupKey: 't1,t2,t3',
      orderedTeamIds: ['t1', 't2', 't3'],
      method: 'coin_flip',
      resolvedBy: 'commish@example.com',
      resolvedAt: 0,
    };

    const r1Picks: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p3', by: 'admin', at: 1 },
      { n: 2, round: 1, teamId: 't2', playerId: 'p1', by: 'admin', at: 2 },
      { n: 3, round: 1, teamId: 't3', playerId: 'p2', by: 'admin', at: 3 },
    ];

    // Before t1 picks in Round 2, t1 is clearly first (score 3 < 4), so t1 can pick right away
    const beforeT1 = deriveDraft(config, players, [], r1Picks, [r1TieBreak]);
    expect(beforeT1.integrityIssues).toEqual([]);
    expect(beforeT1.nextTurn?.teamId).toBe('t1');
    expect(beforeT1.pendingTie).toBeNull();

    // Once t1 picks in Round 2, t2 and t3 are tied at 4.0 -> pendingTie surfaced for every screen
    const afterT1Picks: LivePick[] = [
      ...r1Picks,
      { n: 4, round: 2, teamId: 't1', playerId: 'p4', by: 'admin', at: 4 },
    ];
    const tieState = deriveDraft(config, players, [], afterT1Picks, [r1TieBreak]);
    expect(tieState.integrityIssues).toEqual([]);
    expect(tieState.nextTurn).toBeNull();
    expect(tieState.pendingTie).toEqual({
      key: makeTieBreakKey(2, ['t2', 't3']),
      round: 2,
      groupKey: 't2,t3',
      score: 4,
      tiedTeamIds: ['t2', 't3'],
    });
    expect(validateLivePick(tieState, 'p5').ok).toBe(false);

    // Commissioner records coin flip result: t3 then t2
    const tieBreaks: TieBreakResolution[] = [
      r1TieBreak,
      {
        key: makeTieBreakKey(2, ['t2', 't3']),
        round: 2,
        groupKey: 't2,t3',
        orderedTeamIds: ['t3', 't2'],
        method: 'coin_flip',
        resolvedBy: 'commish@example.com',
        resolvedAt: 5,
      },
    ];

    const resolved1 = deriveDraft(config, players, [], afterT1Picks, tieBreaks);
    expect(resolved1.integrityIssues).toEqual([]);
    expect(resolved1.pendingTie).toBeNull();
    expect(resolved1.nextTurn?.teamId).toBe('t3');

    // After t3 picks, t2 MUST get its Round 2 pick next (not skipped!)
    const afterT3Picks: LivePick[] = [
      ...afterT1Picks,
      { n: 5, round: 2, teamId: 't3', playerId: 'p5', by: 'admin', at: 6 },
    ];
    const resolved2 = deriveDraft(config, players, [], afterT3Picks, tieBreaks);
    expect(resolved2.integrityIssues).toEqual([]);
    expect(resolved2.nextTurn?.teamId).toBe('t2');
    expect(resolved2.nextTurn?.round).toBe(2);
    expect(resolved2.nextTurn?.nextPickNumber).toBe(6);

    // After t2 picks, draft completes (phase derived as 'complete' even though config.phase === 'drafting')
    const allPicks: LivePick[] = [
      ...afterT3Picks,
      { n: 6, round: 2, teamId: 't2', playerId: 'p6', by: 'admin', at: 7 },
    ];
    const done = deriveDraft(config, players, [], allPicks, tieBreaks);
    expect(done.integrityIssues).toEqual([]);
    expect(done.isComplete).toBe(true);
    expect(done.phase).toBe('complete');
    expect(done.nextTurn).toBeNull();
    expect(done.canUndo).toBe(true);
    expect(done.lastLivePick?.n).toBe(6);

    // Undo after completion: deleting pick #6 immediately returns phase 'drafting' and accepts a new pick
    const afterUndoFinal = deriveDraft(config, players, [], afterT3Picks, tieBreaks);
    expect(afterUndoFinal.isComplete).toBe(false);
    expect(afterUndoFinal.phase).toBe('drafting');
    expect(afterUndoFinal.nextTurn?.teamId).toBe('t2');
    expect(afterUndoFinal.nextTurn?.nextPickNumber).toBe(6);
    expect(validateLivePick(afterUndoFinal, 'p6')).toEqual({ ok: true });
  });

  it('handles IEEE-754 float sums cleanly when checking score ties', () => {
    // 1.1 + 2.2 = 3.3000000000000003 in JS vs 3.3 -> must still register as a tie in live_flip mode
    const config = makeConfig({
      rounds: 3,
      tieBreakMode: 'live_flip',
      teams: [makeTeam('t1'), makeTeam('t2')],
    });
    const players = [
      makePlayer('p1', 1.1),
      makePlayer('p2', 2.2),
      makePlayer('p3', 3.3),
      makePlayer('p4', 0.0),
      makePlayer('p5', 4.0),
      makePlayer('p6', 3.5),
    ];

    const r1TieBreak: TieBreakResolution = {
      key: makeTieBreakKey(1, ['t1', 't2']),
      round: 1,
      groupKey: 't1,t2',
      orderedTeamIds: ['t1', 't2'],
      method: 'coin_flip',
      resolvedBy: 'a',
      resolvedAt: 0,
    };

    const r1r2: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: 't2', playerId: 'p3', by: 'a', at: 2 },
      { n: 3, round: 2, teamId: 't1', playerId: 'p2', by: 'a', at: 3 },
      { n: 4, round: 2, teamId: 't2', playerId: 'p4', by: 'a', at: 4 },
    ];

    const r3 = deriveDraft(config, players, [], r1r2, [r1TieBreak]);
    expect(r3.integrityIssues).toEqual([]);
    expect(r3.teamScores).toEqual({ t1: 3.3, t2: 3.3 });
    expect(r3.pendingTie?.tiedTeamIds).toEqual(['t1', 't2']);
  });

  it('restores exact turn state when last live pick is undone without touching pre-draft picks', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [
      makePlayer('p1', 5),
      makePlayer('p2', 4),
      makePlayer('p3', 3),
      makePlayer('p4', 2),
    ];
    const preDraft: PreDraftPick[] = [
      { slotKey: '1-t1', round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
    ];

    const pick1: LivePick = { n: 1, round: 1, teamId: 't2', playerId: 'p2', by: 'a', at: 2 };
    const afterPick1 = deriveDraft(config, players, preDraft, [pick1]);
    expect(afterPick1.integrityIssues).toEqual([]);
    expect(afterPick1.currentRound).toBe(2);
    expect(afterPick1.canUndo).toBe(true);
    expect(afterPick1.takenPlayerIds.has('p2')).toBe(true);

    // Undo deletes pick1; pre-draft pick p1 remains intact
    const afterUndo = deriveDraft(config, players, preDraft, []);
    expect(afterUndo.integrityIssues).toEqual([]);
    expect(afterUndo.currentRound).toBe(1);
    expect(afterUndo.nextTurn?.teamId).toBe('t2');
    expect(afterUndo.nextTurn?.nextPickNumber).toBe(1);
    expect(afterUndo.takenPlayerIds.has('p1')).toBe(true);
    expect(afterUndo.takenPlayerIds.has('p2')).toBe(false);
    expect(afterUndo.canUndo).toBe(false);
  });

  it('marks draft complete early with derived complete phase if players run out before max rounds (including with live_flip)', () => {
    const config = makeConfig({
      rounds: 5,
      tieBreakMode: 'live_flip',
      teams: [makeTeam('t1'), makeTeam('t2')],
    });
    const players = [makePlayer('p1', 5), makePlayer('p2', 5)];
    const r1TieBreak: TieBreakResolution = {
      key: makeTieBreakKey(1, ['t1', 't2']),
      round: 1,
      groupKey: 't1,t2',
      orderedTeamIds: ['t1', 't2'],
      method: 'coin_flip',
      resolvedBy: 'a',
      resolvedAt: 0,
    };
    const picks: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: 't2', playerId: 'p2', by: 'a', at: 2 },
    ];

    const state = deriveDraft(config, players, [], picks, [r1TieBreak]);
    expect(state.integrityIssues).toEqual([]);
    expect(state.isComplete).toBe(true);
    expect(state.phase).toBe('complete');
    expect(state.pendingTie).toBeNull();
    expect(state.nextTurn).toBeNull();
    expect(state.availablePlayers).toHaveLength(0);
  });

  it('flags integrity issues without overwriting when a live pick targets an occupied or pre-draft slot', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [
      makePlayer('p1', 5),
      makePlayer('p2', 4),
      makePlayer('p3', 3),
      makePlayer('p4', 2),
    ];

    // Case 1: two live picks targeting the exact same slot (1-t1)
    const order = seededTieOrder(['t1', 't2'], config.tieBreakSeed, 1);
    const firstTeam = order[0];
    const duplicateSlotPicks: LivePick[] = [
      { n: 1, round: 1, teamId: firstTeam, playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: firstTeam, playerId: 'p2', by: 'a', at: 2 },
    ];

    const s1 = deriveDraft(config, players, [], duplicateSlotPicks);
    expect(s1.board[`1-${firstTeam}`].playerId).toBe('p1'); // never overwritten
    expect(s1.takenPlayerIds.has('p2')).toBe(false); // rejected pick not ghost-taken
    expect(s1.teamScores[firstTeam]).toBe(5);
    expect(s1.integrityIssues.length).toBeGreaterThan(0);
    expect(validateLivePick(s1, 'p3').ok).toBe(false);

    // Case 2: live pick targeting a pre-draft slot
    const preDraft: PreDraftPick[] = [
      { slotKey: '1-t1', round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 0 },
    ];
    const liveIntoPreDraft: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p2', by: 'a', at: 1 },
    ];

    const s2 = deriveDraft(config, players, preDraft, liveIntoPreDraft);
    expect(s2.board['1-t1'].playerId).toBe('p1');
    expect(s2.board['1-t1'].source).toBe('pre_draft');
    expect(s2.integrityIssues.length).toBeGreaterThan(0);
    expect(validateLivePick(s2, 'p3').ok).toBe(false);
  });

  it('rejects out-of-range or unknown-team pre-draft picks so they never distort scores', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4), makePlayer('p3', 3)];
    const badPreDraft: PreDraftPick[] = [
      { slotKey: '5-t1', round: 5, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
      { slotKey: '1-ghost', round: 1, teamId: 'ghost', playerId: 'p2', by: 'a', at: 2 },
    ];

    const state = deriveDraft(config, players, badPreDraft, []);
    expect(state.teamScores).toEqual({ t1: 0, t2: 0 });
    expect(state.board['5-t1']).toBeUndefined();
    expect(state.integrityIssues).toHaveLength(2);
    expect(validateLivePick(state, 'p3').ok).toBe(false);
  });

  it('validates live picks against phase, duplicate players, and missing players', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4), makePlayer('p3', 3)];
    const firstTeam = seededTieOrder(['t1', 't2'], config.tieBreakSeed, 1)[0];
    const picks: LivePick[] = [
      { n: 1, round: 1, teamId: firstTeam, playerId: 'p1', by: 'a', at: 1 },
    ];

    const draftingState = deriveDraft(config, players, [], picks);
    expect(draftingState.integrityIssues).toEqual([]);
    expect(validateLivePick(draftingState, 'p2')).toEqual({ ok: true });
    expect(validateLivePick(draftingState, 'p1').ok).toBe(false);
    expect(validateLivePick(draftingState, 'non-existent').ok).toBe(false);

    const reviewState = deriveDraft({ ...config, phase: 'review' }, players, [], []);
    expect(validateLivePick(reviewState, 'p2').ok).toBe(false);
  });

  it('flags out-of-turn team picks and wrong-round picks, blocking further picks until undone', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4), makePlayer('p3', 3)];
    const [firstTeam, secondTeam] = seededTieOrder(['t1', 't2'], config.tieBreakSeed, 1);

    // Case 1: second team in round order picks first (stale admin screen)
    const wrongTeamState = deriveDraft(config, players, [], [
      { n: 1, round: 1, teamId: secondTeam, playerId: 'p1', by: 'a', at: 1 },
    ]);
    expect(wrongTeamState.integrityIssues).toEqual([
      expect.stringContaining(`engine expected round 1 team "${firstTeam}"`),
    ]);
    expect(validateLivePick(wrongTeamState, 'p2').ok).toBe(false);

    // Undoing the out-of-turn pick clears the issue and reopens the valid turn
    const afterUndo = deriveDraft(config, players, [], []);
    expect(afterUndo.integrityIssues).toEqual([]);
    expect(validateLivePick(afterUndo, 'p1')).toEqual({ ok: true });

    // Case 2: right team picks, but with the wrong round number
    const wrongRoundState = deriveDraft(config, players, [], [
      { n: 1, round: 2, teamId: firstTeam, playerId: 'p1', by: 'a', at: 1 },
    ]);
    expect(wrongRoundState.integrityIssues).toEqual([
      expect.stringContaining(`round 2 team "${firstTeam}", but engine expected round 1 team "${firstTeam}"`),
    ]);
    expect(validateLivePick(wrongRoundState, 'p2').ok).toBe(false);
  });

  it('flags live pick sequence gaps (e.g., picks [1, 3]) and blocks further picks', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4), makePlayer('p3', 3)];
    const [firstTeam, secondTeam] = seededTieOrder(['t1', 't2'], config.tieBreakSeed, 1);

    const gappedState = deriveDraft(config, players, [], [
      { n: 1, round: 1, teamId: firstTeam, playerId: 'p1', by: 'a', at: 1 },
      { n: 3, round: 1, teamId: secondTeam, playerId: 'p2', by: 'a', at: 2 },
    ]);
    expect(gappedState.integrityIssues).toEqual([
      expect.stringContaining('Live pick sequence mismatch: expected pick #2 but found #3'),
    ]);
    expect(validateLivePick(gappedState, 'p3').ok).toBe(false);
  });

  it('flags a live pick recorded while a live_flip tie is still unresolved', () => {
    const config = makeConfig({
      rounds: 2,
      tieBreakMode: 'live_flip',
      teams: [makeTeam('t1'), makeTeam('t2')],
    });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4), makePlayer('p3', 3)];

    // No tieBreaks doc exists for the Round 1 tie between t1 and t2
    const state = deriveDraft(config, players, [], [
      { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
    ]);
    expect(state.integrityIssues).toEqual([
      expect.stringContaining('unresolved tie'),
    ]);
    expect(validateLivePick(state, 'p2').ok).toBe(false);
  });

  it('ignores stored TieBreakResolution docs when tieBreakMode is seeded', () => {
    const config = makeConfig({
      rounds: 2,
      tieBreakMode: 'seeded',
      teams: [makeTeam('t1'), makeTeam('t2'), makeTeam('t3')],
    });
    const players = [
      makePlayer('p1', 5),
      makePlayer('p2', 4),
      makePlayer('p3', 3),
      makePlayer('p4', 2),
    ];

    const expectedSeeded = seededTieOrder(['t1', 't2', 't3'], config.tieBreakSeed, 1);
    const reversedOrder = [...expectedSeeded].reverse();

    // Rogue/stale tie-break doc in reversed order must NOT disrupt seeded mode
    const rogueTieBreak: TieBreakResolution = {
      key: makeTieBreakKey(1, ['t1', 't2', 't3']),
      round: 1,
      groupKey: 't1,t2,t3',
      orderedTeamIds: reversedOrder,
      method: 'manual',
      resolvedBy: 'commish@example.com',
      resolvedAt: 99,
    };

    const picks: LivePick[] = [
      { n: 1, round: 1, teamId: expectedSeeded[0], playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: expectedSeeded[1], playerId: 'p2', by: 'a', at: 2 },
    ];

    const state = deriveDraft(config, players, [], picks, [rogueTieBreak]);
    expect(state.integrityIssues).toEqual([]);
    expect(state.nextTurn?.teamId).toBe(expectedSeeded[2]);
    expect(validateLivePick(state, 'p3')).toEqual({ ok: true });
  });

  it('reuses an existing TieBreakResolution after undoing across a round boundary when the same tie re-forms', () => {
    const config = makeConfig({
      rounds: 2,
      tieBreakMode: 'live_flip',
      teams: [makeTeam('t1'), makeTeam('t2')],
    });
    const players = [
      makePlayer('p1', 4.0),
      makePlayer('p2', 4.0),
      makePlayer('p3', 4.0),
      makePlayer('p4', 3.0),
    ];

    const r1TieBreak: TieBreakResolution = {
      key: makeTieBreakKey(1, ['t1', 't2']),
      round: 1,
      groupKey: 't1,t2',
      orderedTeamIds: ['t1', 't2'],
      method: 'coin_flip',
      resolvedBy: 'commish@example.com',
      resolvedAt: 1,
    };

    const r2TieBreak: TieBreakResolution = {
      key: makeTieBreakKey(2, ['t1', 't2']),
      round: 2,
      groupKey: 't1,t2',
      orderedTeamIds: ['t2', 't1'],
      method: 'coin_flip',
      resolvedBy: 'commish@example.com',
      resolvedAt: 5,
    };

    // Round 1 ends tied 4.0 vs 4.0 -> Round 2 tie resolved as [t2, t1] -> t2 picks p3
    const beforeUndo = deriveDraft(
      config,
      players,
      [],
      [
        { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
        { n: 2, round: 1, teamId: 't2', playerId: 'p2', by: 'a', at: 2 },
        { n: 3, round: 2, teamId: 't2', playerId: 'p3', by: 'a', at: 3 },
      ],
      [r1TieBreak, r2TieBreak],
    );
    expect(beforeUndo.integrityIssues).toEqual([]);
    expect(beforeUndo.nextTurn?.teamId).toBe('t1');

    // Undo pick #3 (back to start of R2) and pick #2 (back into R1), then re-pick #2 with p3 (still 4.0)
    const afterReformingTie = deriveDraft(
      config,
      players,
      [],
      [
        { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
        { n: 2, round: 1, teamId: 't2', playerId: 'p3', by: 'a', at: 4 },
      ],
      [r1TieBreak, r2TieBreak],
    );
    expect(afterReformingTie.integrityIssues).toEqual([]);
    expect(afterReformingTie.currentRound).toBe(2);
    expect(afterReformingTie.pendingTie).toBeNull();
    expect(afterReformingTie.currentRoundOrder).toEqual(['t2', 't1']);
    expect(afterReformingTie.nextTurn?.teamId).toBe('t2');
  });

  it('recomputes the next round order when the last pick of a round is undone and replaced', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [
      makePlayer('p1', 4.0),
      makePlayer('p2', 5.0),
      makePlayer('p3', 2.0),
      makePlayer('p4', 3.0),
    ];
    const [firstTeam, secondTeam] = seededTieOrder(['t1', 't2'], config.tieBreakSeed, 1);

    // Originally: firstTeam picks p1 (4.0), secondTeam picks p2 (5.0) -> R2 starts with firstTeam
    const beforeUndo = deriveDraft(config, players, [], [
      { n: 1, round: 1, teamId: firstTeam, playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: secondTeam, playerId: 'p2', by: 'a', at: 2 },
    ]);
    expect(beforeUndo.currentRound).toBe(2);
    expect(beforeUndo.currentRoundOrder).toEqual([firstTeam, secondTeam]);
    expect(beforeUndo.nextTurn?.teamId).toBe(firstTeam);

    // Undo pick #2 and re-pick p3 (2.0) for secondTeam -> R2 must flip to [secondTeam, firstTeam]
    const afterReplace = deriveDraft(config, players, [], [
      { n: 1, round: 1, teamId: firstTeam, playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: secondTeam, playerId: 'p3', by: 'a', at: 3 },
    ]);
    expect(afterReplace.integrityIssues).toEqual([]);
    expect(afterReplace.currentRound).toBe(2);
    expect(afterReplace.currentRoundOrder).toEqual([secondTeam, firstTeam]);
    expect(afterReplace.nextTurn?.teamId).toBe(secondTeam);
  });

  it('flags duplicate-slot and duplicate-player pre-draft assignments without overwriting', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4), makePlayer('p3', 3)];

    // Duplicate pre-draft slot (two players assigned to 1-t1)
    const dupSlot = deriveDraft(
      config,
      players,
      [
        { slotKey: '1-t1', round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
        { slotKey: '1-t1', round: 1, teamId: 't1', playerId: 'p2', by: 'a', at: 2 },
      ],
      [],
    );
    expect(dupSlot.board['1-t1'].playerId).toBe('p1');
    expect(dupSlot.takenPlayerIds.has('p2')).toBe(false);
    expect(dupSlot.integrityIssues).toEqual([
      expect.stringContaining('Duplicate pre-draft assignment at already occupied slot "1-t1"'),
    ]);
    expect(validateLivePick(dupSlot, 'p3').ok).toBe(false);

    // Duplicate pre-draft player (same player assigned to two different slots)
    const dupPlayer = deriveDraft(
      config,
      players,
      [
        { slotKey: '1-t1', round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
        { slotKey: '2-t2', round: 2, teamId: 't2', playerId: 'p1', by: 'a', at: 2 },
      ],
      [],
    );
    expect(dupPlayer.board['1-t1'].playerId).toBe('p1');
    expect(dupPlayer.board['2-t2']).toBeUndefined();
    expect(dupPlayer.integrityIssues).toEqual([
      expect.stringContaining('duplicates already assigned player "p1"'),
    ]);
    expect(validateLivePick(dupPlayer, 'p3').ok).toBe(false);
  });

  it('validateStartDraft blocks review -> drafting when setup edits strand a pre-draft assignment', () => {
    const baseConfig = makeConfig({
      phase: 'review',
      rounds: 2,
      teams: [makeTeam('t1'), makeTeam('t2')],
    });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4)];

    // Valid review state passes
    const validPreDraft: PreDraftPick[] = [
      { slotKey: '2-t1', round: 2, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
    ];
    const validState = deriveDraft(baseConfig, players, validPreDraft, []);
    expect(validateStartDraft(baseConfig, validState)).toEqual({ ok: true });

    // Lowering rounds below an existing pre-draft round blocks starting the draft
    const loweredRoundsConfig = { ...baseConfig, rounds: 1 };
    const loweredState = deriveDraft(loweredRoundsConfig, players, validPreDraft, []);
    expect(validateStartDraft(loweredRoundsConfig, loweredState).ok).toBe(false);

    // Removing a team with an existing pre-draft blocks starting the draft
    const removedTeamConfig = { ...baseConfig, teams: [makeTeam('t2')] };
    const removedTeamState = deriveDraft(removedTeamConfig, players, validPreDraft, []);
    expect(validateStartDraft(removedTeamConfig, removedTeamState).ok).toBe(false);

    // Missing player referenced by a pre-draft blocks starting the draft
    const missingPlayerState = deriveDraft(baseConfig, [makePlayer('p2', 4)], validPreDraft, []);
    expect(validateStartDraft(baseConfig, missingPlayerState).ok).toBe(false);

    // Wrong phase (setup / drafting) blocks starting the draft
    expect(validateStartDraft({ ...baseConfig, phase: 'setup' }, validState).ok).toBe(false);
  });
});
