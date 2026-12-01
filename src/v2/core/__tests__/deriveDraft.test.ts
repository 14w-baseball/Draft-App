import { describe, expect, it } from 'vitest';
import {
  deriveDraft,
  makeSlotKey,
  makeTieBreakKey,
  seededTieOrder,
  validateLivePick,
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

    // All 3 teams start tied at 0 in Round 1
    const expectedOrder = seededTieOrder(['t1', 't2', 't3'], config.tieBreakSeed, 1);
    expect(expectedOrder).toHaveLength(3);
    expect(new Set(expectedOrder)).toEqual(new Set(['t1', 't2', 't3']));

    const livePicks: LivePick[] = [];
    const draftedTeams: string[] = [];

    for (let i = 0; i < 3; i++) {
      const state = deriveDraft(config, players, [], livePicks);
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

    // Every single tied team got its Round 1 pick
    expect(draftedTeams).toEqual(expectedOrder);

    // Round 2 starts cleanly with lowest scorer (the team that picked p3=3)
    const r2State = deriveDraft(config, players, [], livePicks);
    expect(r2State.currentRound).toBe(2);
    expect(r2State.nextTurn?.teamId).toBe(expectedOrder[2]);
  });

  it('handles live_flip ties across all screens and picks every tied team in resolved order', () => {
    const config = makeConfig({ rounds: 2, tieBreakMode: 'live_flip' });
    const players = [
      makePlayer('p1', 4.0),
      makePlayer('p2', 4.0),
      makePlayer('p3', 3.0),
      makePlayer('p4', 2.0),
      makePlayer('p5', 2.0),
      makePlayer('p6', 2.0),
    ];

    // Give t1=3.0, t2=4.0, t3=4.0 via Round 1 live picks -> Round 2 has t1 first, then t2 & t3 tied at 4.0
    const r1Picks: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p3', by: 'admin', at: 1 },
      { n: 2, round: 1, teamId: 't2', playerId: 'p1', by: 'admin', at: 2 },
      { n: 3, round: 1, teamId: 't3', playerId: 'p2', by: 'admin', at: 3 },
    ];

    // Before t1 picks in Round 2, t1 is clearly first (score 3 < 4), so t1 can pick right away
    const beforeT1 = deriveDraft(config, players, [], r1Picks);
    expect(beforeT1.nextTurn?.teamId).toBe('t1');
    expect(beforeT1.pendingTie).toBeNull();

    // Once t1 picks in Round 2, t2 and t3 are tied at 4.0 -> pendingTie surfaced for every screen
    const afterT1Picks: LivePick[] = [
      ...r1Picks,
      { n: 4, round: 2, teamId: 't1', playerId: 'p4', by: 'admin', at: 4 },
    ];
    const tieState = deriveDraft(config, players, [], afterT1Picks);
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
    expect(resolved1.pendingTie).toBeNull();
    expect(resolved1.nextTurn?.teamId).toBe('t3');

    // After t3 picks, t2 MUST get its Round 2 pick next (not skipped!)
    const afterT3Picks: LivePick[] = [
      ...afterT1Picks,
      { n: 5, round: 2, teamId: 't3', playerId: 'p5', by: 'admin', at: 6 },
    ];
    const resolved2 = deriveDraft(config, players, [], afterT3Picks, tieBreaks);
    expect(resolved2.nextTurn?.teamId).toBe('t2');
    expect(resolved2.nextTurn?.round).toBe(2);
    expect(resolved2.nextTurn?.nextPickNumber).toBe(6);

    // After t2 picks, draft completes!
    const allPicks: LivePick[] = [
      ...afterT3Picks,
      { n: 6, round: 2, teamId: 't2', playerId: 'p6', by: 'admin', at: 7 },
    ];
    const done = deriveDraft(config, players, [], allPicks, tieBreaks);
    expect(done.isComplete).toBe(true);
    expect(done.phase).toBe('complete');
    expect(done.nextTurn).toBeNull();
    expect(done.canUndo).toBe(true);
    expect(done.lastLivePick?.n).toBe(6);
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

    const r1r2: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: 't2', playerId: 'p3', by: 'a', at: 2 },
      { n: 3, round: 2, teamId: 't1', playerId: 'p2', by: 'a', at: 3 },
      { n: 4, round: 2, teamId: 't2', playerId: 'p4', by: 'a', at: 4 },
    ];

    const r3 = deriveDraft(config, players, [], r1r2);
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
    expect(afterPick1.currentRound).toBe(2);
    expect(afterPick1.canUndo).toBe(true);
    expect(afterPick1.takenPlayerIds.has('p2')).toBe(true);

    // Undo deletes pick1; pre-draft pick p1 remains intact
    const afterUndo = deriveDraft(config, players, preDraft, []);
    expect(afterUndo.currentRound).toBe(1);
    expect(afterUndo.nextTurn?.teamId).toBe('t2');
    expect(afterUndo.nextTurn?.nextPickNumber).toBe(1);
    expect(afterUndo.takenPlayerIds.has('p1')).toBe(true);
    expect(afterUndo.takenPlayerIds.has('p2')).toBe(false);
    expect(afterUndo.canUndo).toBe(false);
  });

  it('marks draft complete early if available players run out before max rounds', () => {
    const config = makeConfig({ rounds: 5, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4)];
    const picks: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
      { n: 2, round: 1, teamId: 't2', playerId: 'p2', by: 'a', at: 2 },
    ];

    const state = deriveDraft(config, players, [], picks);
    expect(state.isComplete).toBe(true);
    expect(state.nextTurn).toBeNull();
    expect(state.availablePlayers).toHaveLength(0);
  });

  it('validates live picks against phase, duplicate players, and missing players', () => {
    const config = makeConfig({ rounds: 2, teams: [makeTeam('t1'), makeTeam('t2')] });
    const players = [makePlayer('p1', 5), makePlayer('p2', 4)];
    const picks: LivePick[] = [
      { n: 1, round: 1, teamId: 't1', playerId: 'p1', by: 'a', at: 1 },
    ];

    const draftingState = deriveDraft(config, players, [], picks);
    expect(validateLivePick(draftingState, 'p2')).toEqual({ ok: true });
    expect(validateLivePick(draftingState, 'p1').ok).toBe(false);
    expect(validateLivePick(draftingState, 'non-existent').ok).toBe(false);

    const reviewState = deriveDraft({ ...config, phase: 'review' }, players, [], []);
    expect(validateLivePick(reviewState, 'p2').ok).toBe(false);
  });
});
