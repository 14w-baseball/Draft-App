import { describe, expect, it } from 'vitest';
import {
  COACH_LOCK_LEAD_MS,
  coachesCanSuggest,
  computeCoachLockAt,
  deriveDraft,
  makeSlotKey,
  planLivePick,
  planSiblingPicks,
  STALE_TURN_MESSAGE,
  seededTieOrder,
  teamDisplayName,
  validateLivePick,
  validateStartDraft,
} from '../deriveDraft';
import { DivisionConfig, LivePick, LivePickPlan, Player, PreDraftPick, Rating, Team } from '../types';

function makeTeam(id: string, slotIndex: number): Team {
  return {
    id,
    slotIndex,
    practiceDay: 'TUE',
    coaches: [{ firstName: 'Coach', lastName: id.toUpperCase(), email: `coach-${id}@example.com` }],
  };
}

/** Every skill rated `r`, so rawOverall === r. */
function makePlayer(id: string, r: Rating, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: `Player ${id}`,
    unavailableDays: [],
    availabilityRaw: 'None',
    powerH: r, contactH: r, infieldF: r, outfieldF: r, accuracyT: r, powerT: r, speedB: r, aggrB: r,
    pitcherStatus: 'Pitched',
    speedP: r,
    strikesP: r,
    isCatcher: false,
    newToDivision: false,
    potentialFieldPosition: '',
    potentialDraftPick: '',
    notes: '',
    specialNeeds: '',
    ...overrides,
  };
}

function makeConfig(overrides: Partial<DivisionConfig> = {}): DivisionConfig {
  return {
    id: '2027_SPRING_aaa',
    seasonYear: 2027,
    seasonType: 'SPRING',
    division: 'aaa',
    rounds: 3,
    phase: 'drafting',
    coachesCanView: true,
    tieBreakSeed: 'seed-2027',
    teams: [makeTeam('t1', 1), makeTeam('t2', 2), makeTeam('t3', 3)],
    ...overrides,
  };
}

function pre(round: number, teamId: string, playerId: string): PreDraftPick {
  return { slotKey: makeSlotKey(round, teamId), round, teamId, playerId, by: 'commish', at: 1 };
}

function live(n: number, round: number, teamId: string, playerId: string, extra: Partial<LivePick> = {}): LivePick {
  return { n, round, teamId, playerId, by: 'commish', at: n, ...extra };
}

/** Plans and "writes" one pick (with any siblings) the way the data layer will. */
function draft(
  config: DivisionConfig,
  players: Player[],
  preDraft: PreDraftPick[],
  picks: LivePick[],
  playerId: string,
): LivePick[] {
  const plan = planLivePick(config, deriveDraft(config, players, preDraft, picks), playerId, { by: 'commish', at: 1 });
  expect(plan.ok, plan.reason).toBe(true);
  return [...picks, ...withSiblings(config, players, picks, plan, preDraft).picks];
}

/** A planned pick plus the sibling card's "Draft to team" right after it (M). */
function withSiblings(
  config: DivisionConfig,
  players: Player[],
  prior: LivePick[],
  plan: LivePickPlan,
  preDraft: PreDraftPick[] = [],
): LivePickPlan {
  if (!plan.ok) return plan;
  const after = deriveDraft(config, players, preDraft, [...prior, ...plan.picks]);
  if (!after.pendingSiblings) return plan;
  const sib = planSiblingPicks(after, { by: plan.picks[0].by, at: plan.picks[0].at });
  expect(sib.ok, sib.reason).toBe(true);
  return { ...plan, picks: [...plan.picks, ...sib.picks] };
}

/** Ratings 5.0, 4.5 … 1.0 → Min-Max 1, .875, .75, .625, .5, .375, .25, .125, 0. */
const NINE = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'].map((id, i) => makePlayer(id, 5 - i * 0.5));

describe('deriveDraft: fair Min-Max order (D2)', () => {
  it('orders R1 by pre-draft Min-Max sums and R2+ by rounds 1…r-1 only', () => {
    const config = makeConfig();
    const preDraft = [pre(3, 't3', 'p1'), pre(2, 't2', 'p8')]; // t3: 1.0, t2: .125

    const s0 = deriveDraft(config, NINE, preDraft, []);
    expect(s0.integrityIssues).toEqual([]);
    expect(s0.currentRoundOrder).toEqual(['t1', 't2', 't3']);
    expect(s0.nextTurn).toEqual({ nextPickNumber: 1, round: 1, teamId: 't1', slotKey: '1-t1' });

    const picks = [live(1, 1, 't1', 'p2'), live(2, 1, 't2', 'p3'), live(3, 1, 't3', 'p9')];
    const s1 = deriveDraft(config, NINE, preDraft, picks);
    expect(s1.integrityIssues).toEqual([]);
    // t2 sits out R2 (pre-draft). Round-1 sums only: t3 = 0 (p9) < t1 = .875 (p2).
    // Counting t3's R3 pre-draft (1.0) would wrongly put t1 first.
    expect(s1.currentRound).toBe(2);
    expect(s1.currentRoundOrder).toEqual(['t3', 't1']);
    expect(s1.teamScores).toEqual({ t1: 0.875, t2: 0.875, t3: 1 });
    expect(s1.teamPlayerCounts).toEqual({ t1: 1, t2: 2, t3: 2 });
    expect(s1.teamAvgScores).toEqual({ t1: 0.875, t2: 0.4375, t3: 0.5 });
  });

  it('never skips a tied team: ties expand in seeded order', () => {
    const config = makeConfig();
    const s = deriveDraft(config, NINE, [], []);
    expect(s.currentRoundOrder).toEqual(seededTieOrder(['t1', 't2', 't3'], 'seed-2027', 1));
    expect(new Set(s.currentRoundOrder).size).toBe(3);
    // a different seed gives a reproducible, possibly different order
    expect(deriveDraft({ ...config, tieBreakSeed: 'x' }, NINE, [], []).currentRoundOrder).toEqual(
      seededTieOrder(['t1', 't2', 't3'], 'x', 1),
    );
  });

  it('compares sums in basis points so float drift never breaks a tie', () => {
    // Min-Max .1, .2, .3 with range 1..5: ratings 1.4, 1.8, 2.2
    const players = [
      makePlayer('max', 5), makePlayer('min', 1),
      makePlayer('a1', 1.4), makePlayer('a2', 1.8), makePlayer('b1', 2.2),
    ];
    const config = makeConfig({ teams: [makeTeam('A', 1), makeTeam('B', 2), makeTeam('C', 3)] });
    const s = deriveDraft(config, players, [pre(2, 'A', 'a1'), pre(3, 'A', 'a2'), pre(2, 'B', 'b1')], []);
    expect(0.1 + 0.2).not.toBe(0.3); // the float trap
    expect(s.currentRoundOrder[0]).toBe('C');
    expect(s.currentRoundOrder.slice(1)).toEqual(seededTieOrder(['A', 'B'], 'seed-2027', 1));
  });

  it('counts an unrated player as 0 and never yields NaN', () => {
    const players = [...NINE, makePlayer('u', null, { pitcherStatus: '' })];
    const s = deriveDraft(makeConfig({ phase: 'review' }), players, [pre(1, 't1', 'u')], []);
    expect(Object.values(s.teamScores).every(Number.isFinite)).toBe(true);
    expect(s.teamScores.t1).toBe(0);
  });
});

describe('deriveDraft: undo, completion and integrity', () => {
  it('undoing the last pick restores the exact turn and leaves pre-draft untouched', () => {
    const config = makeConfig();
    const preDraft = [pre(2, 't1', 'p1')];
    let picks: LivePick[] = [];
    picks = draft(config, NINE, preDraft, picks, 'p2');
    const before = deriveDraft(config, NINE, preDraft, picks);
    picks = draft(config, NINE, preDraft, picks, 'p3');
    const undone = deriveDraft(config, NINE, preDraft, picks.slice(0, -1));
    expect(undone.nextTurn).toEqual(before.nextTurn);
    expect(undone.board['2-t1']?.playerId).toBe('p1');
    expect(deriveDraft(config, NINE, preDraft, picks).undoGroup.map((p) => p.n)).toEqual([2]);
  });

  it('derives complete when every slot is filled, and undo reopens it', () => {
    const config = makeConfig({ rounds: 2 });
    let picks: LivePick[] = [];
    for (let k = 0; k < 6; k++) {
      const s = deriveDraft(config, NINE, [], picks);
      picks = draft(config, NINE, [], picks, s.availablePlayers[0].id);
    }
    const done = deriveDraft(config, NINE, [], picks);
    expect(done.isComplete).toBe(true);
    expect(done.phase).toBe('complete');
    expect(done.nextTurn).toBeNull();
    expect(validateLivePick(done, 'p9').ok).toBe(false);

    const reopened = deriveDraft(config, NINE, [], picks.slice(0, -1));
    expect(reopened.phase).toBe('drafting');
    expect(reopened.nextTurn?.round).toBe(2);
  });

  it('completes early when players run out', () => {
    const players = NINE.slice(0, 4);
    const config = makeConfig({ rounds: 3 });
    let picks: LivePick[] = [];
    for (let k = 0; k < 4; k++) {
      picks = draft(config, players, [], picks, deriveDraft(config, players, [], picks).availablePlayers[0].id);
    }
    expect(deriveDraft(config, players, [], picks).phase).toBe('complete');
  });

  it('flags occupied, pre-draft, duplicate-player, out-of-turn, wrong-round and sequence problems', () => {
    const config = makeConfig();
    const preDraft = [pre(1, 't2', 'p1')];
    const first = deriveDraft(config, NINE, preDraft, []).nextTurn!;
    const other = ['t1', 't3'].find((t) => t !== first.teamId)!;

    const occupied = deriveDraft(config, NINE, preDraft, [live(1, 1, 't2', 'p2')]);
    expect(occupied.integrityIssues.some((m) => m.includes('already occupied slot "1-t2"'))).toBe(true);
    expect(occupied.board['1-t2'].playerId).toBe('p1'); // never overwritten

    const dup = deriveDraft(config, NINE, preDraft, [live(1, 1, first.teamId, 'p1')]);
    expect(dup.integrityIssues.some((m) => m.includes('duplicates already drafted player'))).toBe(true);

    const outOfTurn = deriveDraft(config, NINE, preDraft, [live(1, 1, other, 'p2')]);
    expect(outOfTurn.integrityIssues.some((m) => m.includes('engine expected round 1'))).toBe(true);
    expect(validateLivePick(outOfTurn, 'p3').ok).toBe(false);

    const wrongRound = deriveDraft(config, NINE, preDraft, [live(1, 2, first.teamId, 'p2')]);
    expect(wrongRound.integrityIssues.some((m) => m.includes('engine expected round 1'))).toBe(true);

    const gap = deriveDraft(config, NINE, preDraft, [live(1, 1, first.teamId, 'p2'), live(3, 1, other, 'p3')]);
    expect(gap.integrityIssues.some((m) => m.includes('expected pick #2 but found #3'))).toBe(true);

    const badRound = deriveDraft(config, NINE, preDraft, [live(1, 9, first.teamId, 'p2')]);
    expect(badRound.integrityIssues.some((m) => m.includes('invalid round 9'))).toBe(true);
  });

  it('rejects invalid and duplicate pre-draft assignments without overwriting', () => {
    const config = makeConfig({ phase: 'review' });
    const s = deriveDraft(config, NINE, [
      pre(1, 't1', 'p1'), pre(1, 't1', 'p2'), pre(2, 't2', 'p1'), pre(5, 't1', 'p3'), pre(1, 'ghost', 'p4'), pre(2, 't3', 'nobody'),
    ], []);
    expect(s.board['1-t1'].playerId).toBe('p1');
    expect(s.integrityIssues).toHaveLength(5);
  });
});

describe('validateLivePick / validateStartDraft', () => {
  it('validateLivePick checks phase, taken and unknown players', () => {
    const review = deriveDraft(makeConfig({ phase: 'review' }), NINE, [], []);
    expect(validateLivePick(review, 'p1')).toMatchObject({ ok: false });
    const drafting = deriveDraft(makeConfig(), NINE, [pre(2, 't1', 'p1')], []);
    expect(validateLivePick(drafting, 'p1')).toMatchObject({ ok: false, reason: 'Player has already been drafted.' });
    expect(validateLivePick(drafting, 'nope')).toMatchObject({ ok: false });
    expect(validateLivePick(drafting, 'p2')).toEqual({ ok: true, warnings: [] });
  });

  it('blocks Start draft on a stranded pre-draft slot, but not on an unscored player or missing pitching (M)', () => {
    const review = makeConfig({ phase: 'review' });
    expect(validateStartDraft(review, deriveDraft(review, NINE, [], []))).toEqual({ ok: true, warnings: [] });

    const fewer = { ...review, rounds: 1 };
    expect(validateStartDraft(fewer, deriveDraft(fewer, NINE, [pre(2, 't1', 'p1')], [])).ok).toBe(false);

    const withUnscored = [...NINE, makePlayer('new', null, { pitcherStatus: '' })];
    expect(validateStartDraft(review, deriveDraft(review, withUnscored, [], [])).ok).toBe(true);

    const noPitch = [...NINE, makePlayer('np', 3, { speedP: null, strikesP: null, pitcherStatus: '' })];
    expect(validateStartDraft(review, deriveDraft(review, noPitch, [], [])).ok).toBe(true);
    const aa = makeConfig({ phase: 'review', division: 'aa' });
    expect(validateStartDraft(aa, deriveDraft(aa, noPitch, [], [])).ok).toBe(true);

    expect(validateStartDraft(makeConfig(), deriveDraft(makeConfig(), NINE, [], [])).ok).toBe(false); // already drafting
  });

  it('warns at Start draft when a family is only partly pre-drafted', () => {
    const review = makeConfig({ phase: 'review' });
    const players = NINE.map((p) => (p.id === 'p1' || p.id === 'p6' ? { ...p, siblingGroupId: 'fam' } : p));
    const result = validateStartDraft(review, deriveDraft(review, players, [pre(1, 't1', 'p1')], []));
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual(['Player p1 is pre-drafted, but sibling Player p6 is still in the pool.']);
  });
});

describe('Drafting with unscored players (M)', () => {
  it('a null-rated or needsPitchingEval player keeps a finite order, ranks last, and does not block picks', () => {
    const players = [
      ...NINE,
      makePlayer('walkup', null, { name: 'Walk Up', pitcherStatus: '' }),
      makePlayer('nopitch', 3, { name: 'No Pitch', speedP: null, strikesP: null, pitcherStatus: '' }),
    ];
    const s = deriveDraft(makeConfig(), players, [pre(2, 't1', 'walkup')], []);
    expect(s.nextTurn).not.toBeNull();
    expect(s.currentRoundOrder).toHaveLength(3);
    expect(Object.values(s.teamScores).every(Number.isFinite)).toBe(true);
    expect(s.pool[s.pool.length - 1].id).toBe('walkup'); // ranked last
    expect(s.integrityIssues).toEqual([]);
    expect(validateLivePick(s, 'p1').ok).toBe(true);
  });
});

describe('sibling auto-slotting (D9)', () => {
  // 12 players, 3 teams, 4 rounds. Rank i → projected round floor(i/3)+1.
  const TWELVE = Array.from({ length: 12 }, (_, i) => makePlayer(`s${String(i + 1).padStart(2, '0')}`, 5 - i * 0.2));
  const withFamily = (ids: string[], base = TWELVE) =>
    base.map((p) => (ids.includes(p.id) ? { ...p, siblingGroupId: 'fam' } : p));
  const config4 = makeConfig({ rounds: 4 });

  it('places a sibling in its projected round on the same team, as a linked pick in the same batch', () => {
    const players = withFamily(['s01', 's08']); // s08 is rank 7 → R3
    const s0 = deriveDraft(config4, players, [], []);
    const team = s0.nextTurn!.teamId;
    const plan = withSiblings(config4, players, [], planLivePick(config4, s0, 's01', { by: 'c', at: 1 }));
    expect(plan.ok).toBe(true);
    expect(plan.picks).toEqual([
      { n: 1, round: 1, teamId: team, playerId: 's01', by: 'c', at: 1 },
      { n: 2, round: 3, teamId: team, playerId: 's08', linkedToPick: 1, by: 'c', at: 1 },
    ]);

    const s1 = deriveDraft(config4, players, [], plan.picks);
    expect(s1.integrityIssues).toEqual([]);
    expect(s1.board[makeSlotKey(3, team)].linkedToPick).toBe(1);
    expect(s1.nextTurn?.nextPickNumber).toBe(3);
    expect(s1.undoGroup.map((p) => p.n)).toEqual([1, 2]);
  });

  it('refuses a pick opened for a turn that has since been taken (expectedPickNumber)', () => {
    const players = withFamily([]);
    const s0 = deriveDraft(config4, players, [], []);
    expect(planLivePick(config4, s0, 's01', { by: 'c', at: 1, expectedPickNumber: 1 }).ok).toBe(true);
    const picks = draft(config4, players, [], [], 's01');
    const s1 = deriveDraft(config4, players, [], picks);
    const stale = planLivePick(config4, s1, 's02', { by: 'c', at: 1, expectedPickNumber: 1 });
    expect(stale).toMatchObject({ ok: false, reason: STALE_TURN_MESSAGE, picks: [] });
    expect(planLivePick(config4, s1, 's02', { by: 'c', at: 1, expectedPickNumber: 2 }).ok).toBe(true);
  });

  it('a target past the last round falls back to the nearest open earlier round', () => {
    const players = withFamily(['s01', 's12']); // s12 → R4, but only 3 rounds
    const config = makeConfig({ rounds: 3 });
    const plan = withSiblings(config, players, [], planLivePick(config, deriveDraft(config, players, [], []), 's01', { by: 'c', at: 1 }));
    expect(plan.picks[1]).toMatchObject({ playerId: 's12', round: 3 });
  });

  it('a target at or before the current round searches forward', () => {
    const players = withFamily(['s04', 's02']); // s02 projects R1
    let picks: LivePick[] = [];
    for (const id of ['s01', 's03', 's05']) picks = draft(config4, players, [], picks, id); // finish R1
    const s = deriveDraft(config4, players, [], picks);
    expect(s.currentRound).toBe(2);
    const plan = withSiblings(config4, players, picks, planLivePick(config4, s, 's04', { by: 'c', at: 1 }));
    expect(plan.picks[1]).toMatchObject({ playerId: 's02', round: 3, linkedToPick: 4 });
  });

  it('places triplets (2 siblings) and leaves a 4th sibling in the pool with a warning', () => {
    const players3 = withFamily(['s01', 's05', 's09']);
    const plan3 = withSiblings(config4, players3, [], planLivePick(config4, deriveDraft(config4, players3, [], []), 's01', { by: 'c', at: 1 }));
    expect(plan3.picks.map((p) => [p.playerId, p.round])).toEqual([['s01', 1], ['s05', 2], ['s09', 3]]);
    expect(plan3.warnings).toEqual([]);

    const players4 = withFamily(['s01', 's05', 's09', 's11']);
    const plan4 = withSiblings(config4, players4, [], planLivePick(config4, deriveDraft(config4, players4, [], []), 's01', { by: 'c', at: 1 }));
    expect(plan4.picks.map((p) => p.playerId)).toEqual(['s01', 's05', 's09']);
    expect(plan4.warnings).toEqual([
      'Player s11 stays in the pool: only 2 siblings are placed automatically with one pick. Draft them by hand.',
    ]);
    expect(deriveDraft(config4, players4, [], plan4.picks).integrityIssues).toEqual([]);
  });

  it('never deadlocks in the last round: the pick goes through and the sibling stays in the pool', () => {
    const players = withFamily(['s12', 's11']);
    const config = makeConfig({ rounds: 4 });
    let picks: LivePick[] = [];
    while (deriveDraft(config, players, [], picks).currentRound !== 4) {
      const avail = deriveDraft(config, players, [], picks).availablePlayers.filter((p) => !['s11', 's12'].includes(p.id));
      picks = draft(config, players, [], picks, avail[0].id);
    }
    const plan = planLivePick(config, deriveDraft(config, players, [], picks), 's12', { by: 'c', at: 1 });
    expect(plan.ok).toBe(true);
    expect(plan.picks).toHaveLength(1);
    expect(plan.warnings).toEqual(['Player s11 stays in the pool: this team has no open later round for a sibling.']);
  });

  it('a team holding a sibling slot sits out that round, and the sibling counts toward later rounds', () => {
    const players = withFamily(['s01', 's08']);
    let picks = draft(config4, players, [], [], 's01');
    const team = picks[0].teamId;
    // finish rounds 1 and 2 with the best available each turn
    while ((deriveDraft(config4, players, [], picks).currentRound ?? 99) < 3) {
      picks = draft(config4, players, [], picks, deriveDraft(config4, players, [], picks).availablePlayers[0].id);
    }
    const r3 = deriveDraft(config4, players, [], picks);
    expect(r3.currentRound).toBe(3);
    expect(r3.currentRoundOrder).not.toContain(team);
    expect(r3.currentRoundOrder).toHaveLength(2);

    while ((deriveDraft(config4, players, [], picks).currentRound ?? 99) < 4) {
      picks = draft(config4, players, [], picks, deriveDraft(config4, players, [], picks).availablePlayers[0].id);
    }
    const r4 = deriveDraft(config4, players, [], picks);
    // R4 sums include rounds 1–3, so the sibling's Min-Max counts for `team`
    const sums = Object.fromEntries(
      config4.teams.map((t) => [t.id, [1, 2, 3].reduce((acc, r) => acc + (r4.pool.find((p) => p.id === r4.board[makeSlotKey(r, t.id)]?.playerId)?.normalizedScore ?? 0), 0)]),
    );
    const expectedOrder = [...config4.teams.map((t) => t.id)].sort((a, b) => Math.round(sums[a] * 1e4) - Math.round(sums[b] * 1e4));
    expect(r4.currentRoundOrder).toEqual(expectedOrder);
  });

  it('completes on filled slots even though siblings used fewer live turns', () => {
    const players = withFamily(['s01', 's08']);
    let picks: LivePick[] = [];
    let triggers = 0;
    while (!deriveDraft(config4, players, [], picks).isComplete) {
      const s = deriveDraft(config4, players, [], picks);
      picks = draft(config4, players, [], picks, s.availablePlayers[0].id);
      triggers++;
    }
    const done = deriveDraft(config4, players, [], picks);
    expect(done.integrityIssues).toEqual([]);
    expect(done.phase).toBe('complete');
    expect(Object.keys(done.board)).toHaveLength(12);
    expect(triggers).toBe(11); // 12 slots, one filled by the sibling
  });

  it('undoing a trigger removes its linked siblings with it', () => {
    const players = withFamily(['s01', 's05', 's09']);
    const picks = draft(config4, players, [], [], 's01');
    const s = deriveDraft(config4, players, [], picks);
    expect(s.undoGroup.map((p) => p.n)).toEqual([1, 2, 3]);
    const undone = deriveDraft(config4, players, [], picks.filter((p) => !s.undoGroup.includes(p)));
    expect(undone.takenPlayerIds.size).toBe(0);
    expect(undone.nextTurn?.nextPickNumber).toBe(1);
  });

  it('warns when drafting a sibling of a player already on another team', () => {
    const players = withFamily(['s01', 's06']);
    const config = makeConfig({ rounds: 4 });
    const s = deriveDraft(config, players, [pre(2, 't1', 's01')], []);
    const onClock = s.nextTurn!.teamId;
    const result = validateLivePick(s, 's06');
    if (onClock === 't1') {
      expect(result.warnings).toEqual([]);
    } else {
      expect(result.warnings).toEqual(['Player s01 (a sibling) is already on another team. Drafting here splits the family.']);
    }
    // force the other-team case
    const firstOther = s.currentRoundOrder.find((t) => t !== 't1')!;
    const skipTo = s.currentRoundOrder.indexOf(firstOther);
    let picks: LivePick[] = [];
    for (let k = 0; k < skipTo; k++) {
      picks = draft(config, players, [pre(2, 't1', 's01')], picks, deriveDraft(config, players, [pre(2, 't1', 's01')], picks).availablePlayers.find((p) => p.id !== 's06')!.id);
    }
    const s2 = deriveDraft(config, players, [pre(2, 't1', 's01')], picks);
    expect(s2.nextTurn?.teamId).toBe(firstOther);
    expect(validateLivePick(s2, 's06').warnings).toHaveLength(1);
  });

  describe('replay integrity for linked sibling picks', () => {
    const players = withFamily(['s01', 's08']);
    const first = () => deriveDraft(config4, players, [], []).nextTurn!.teamId;
    const issues = (picks: LivePick[]) => deriveDraft(config4, players, [], picks).integrityIssues;

    it('accepts the planned batch', () => {
      expect(issues(draft(config4, players, [], [], 's01'))).toEqual([]);
    });

    it('the newest pick\'s sibling waits for the sibling card; a later pick without it is flagged', () => {
      const t = first();
      const waiting = deriveDraft(config4, players, [], [live(1, 1, t, 's01')]);
      expect(waiting.integrityIssues).toEqual([]);
      expect(waiting.pendingSiblings).toMatchObject({ triggerPickNumber: 1, teamId: t, placements: [{ playerId: 's08', round: 3 }] });
      // The order already counts the sibling's slot; no other pick until it is placed.
      expect(waiting.nextTurn?.nextPickNumber).toBe(3);
      const blocked = validateLivePick(waiting, waiting.availablePlayers.find((p) => p.id !== 's08')!.id);
      expect(blocked).toMatchObject({ ok: false, reason: 'Draft Player s08 to the team first (sibling card).' });
      expect(waiting.undoGroup.map((p) => p.n)).toEqual([1]);

      const sib = planSiblingPicks(waiting, { by: 'c', at: 1, triggerPickNumber: 1 });
      expect(sib.picks).toEqual([{ n: 2, round: 3, teamId: t, playerId: 's08', linkedToPick: 1, by: 'c', at: 1 }]);
      expect(planSiblingPicks(waiting, { by: 'c', at: 1, triggerPickNumber: 5 }).ok).toBe(false);
      const placed = deriveDraft(config4, players, [], [live(1, 1, t, 's01'), ...sib.picks]);
      expect(placed.pendingSiblings).toBeNull();
      expect(placed.integrityIssues).toEqual([]);
      expect(placed.nextTurn).toEqual(waiting.nextTurn);
      expect(planSiblingPicks(placed, { by: 'c', at: 1 }).ok).toBe(false);

      const other = waiting.nextTurn!;
      expect(issues([live(1, 1, t, 's01'), live(2, other.round, other.teamId, 's02')])).toContain(
        'Pick #1 is missing its sibling pick(s): Player s08 (round 3).',
      );
    });

    it('a sibling that fills the last slot and empties the pool keeps the draft open until it is placed', () => {
      // 2 teams, 2 rounds. The first team's R2 is pre-drafted; the last R1 pick's sibling fills the final slot.
      const config = makeConfig({ rounds: 2, teams: [makeTeam('t1', 1), makeTeam('t2', 2)] });
      const four = [makePlayer('a', 5, { siblingGroupId: 'fam' }), makePlayer('b', 4, { siblingGroupId: 'fam' }), makePlayer('c', 3), makePlayer('low', 1)];
      const setups = ['t1', 't2'].map((f) => ({ f, preDraft: [pre(2, f, 'low')] }));
      const { f, preDraft } = setups.find((x) => deriveDraft(config, four, x.preDraft, []).currentRoundOrder[0] === x.f)!;
      const l = f === 't1' ? 't2' : 't1';
      const picks = draft(config, four, preDraft, [], 'c');
      const trigger = planLivePick(config, deriveDraft(config, four, preDraft, picks), 'a', { by: 'c', at: 1 });
      expect(trigger.picks).toEqual([{ n: 2, round: 1, teamId: l, playerId: 'a', by: 'c', at: 1 }]);

      const waiting = deriveDraft(config, four, preDraft, [...picks, ...trigger.picks]);
      expect(waiting.pendingSiblings).toMatchObject({ teamId: l, placements: [{ playerId: 'b', round: 2 }] });
      expect(waiting.phase).toBe('drafting');
      expect(waiting.isComplete).toBe(false);
      const sib = planSiblingPicks(waiting, { by: 'c', at: 1, triggerPickNumber: 2 });
      expect(sib.ok, sib.reason).toBe(true);

      const done = deriveDraft(config, four, preDraft, [...picks, ...trigger.picks, ...sib.picks]);
      expect(done.integrityIssues).toEqual([]);
      expect(done.phase).toBe('complete');
    });

    it('while a sibling waits, its team already sits that round out', () => {
      const fam = withFamily(['s01', 's05']); // s05 is rank 4 → R2
      let picks: LivePick[] = [];
      for (const id of ['s02', 's03']) picks = draft(config4, fam, [], picks, id);
      const last = deriveDraft(config4, fam, [], picks).nextTurn!.teamId;
      const trigger = planLivePick(config4, deriveDraft(config4, fam, [], picks), 's01', { by: 'c', at: 1 });
      const waiting = deriveDraft(config4, fam, [], [...picks, ...trigger.picks]);
      expect(waiting.pendingSiblings).toMatchObject({ teamId: last, placements: [{ playerId: 's05', round: 2 }] });
      expect(waiting.currentRound).toBe(2);
      expect(waiting.currentRoundOrder).not.toContain(last);
      expect(waiting.currentRoundOrder).toHaveLength(2);
    });

    it('flags a linked pick that is not a sibling (out-of-turn grab)', () => {
      const t = first();
      const result = issues([live(1, 1, t, 's01'), live(2, 3, t, 's02', { linkedToPick: 1 })]);
      expect(result).toContain('Sibling pick #2 (Player s02) is not a sibling of pick #1.');
      expect(result).toContain('Sibling pick #2 placed Player s02 in round 3; expected Player s08 in round 3.');
    });

    it('flags a linked pick that is not directly after its trigger (non-contiguous)', () => {
      const t = first();
      const s1 = deriveDraft(config4, players, [], [live(1, 1, t, 's01')]);
      // (also missing at #2, then an orphan link at #3)
      const next = s1.nextTurn!.teamId;
      const result = issues([live(1, 1, t, 's01'), live(2, 1, next, 's02'), live(3, 3, t, 's08', { linkedToPick: 1 })]);
      expect(result).toContain('Pick #1 is missing its sibling pick(s): Player s08 (round 3).');
      expect(result).toContain('Pick #3 is a sibling pick linked to #1, but it does not directly follow that pick\'s group.');
    });

    it('flags a slot mismatch, a wrong team, a past round and an occupied slot', () => {
      const t = first();
      const other = config4.teams.map((x) => x.id).find((x) => x !== t)!;
      expect(issues([live(1, 1, t, 's01'), live(2, 4, t, 's08', { linkedToPick: 1 })])).toContain(
        'Sibling pick #2 placed Player s08 in round 4; expected Player s08 in round 3.',
      );
      expect(issues([live(1, 1, t, 's01'), live(2, 3, other, 's08', { linkedToPick: 1 })])).toContain(
        'Sibling pick #2 is on a different team from its trigger pick #1.',
      );
      expect(issues([live(1, 1, t, 's01'), live(2, 1, t, 's08', { linkedToPick: 1 })])).toContain(
        'Sibling pick #2 is in round 1, not a later round than pick #1.',
      );
      const occupied = deriveDraft(config4, players, [pre(3, t, 's12')], [live(1, 1, t, 's01'), live(2, 3, t, 's08', { linkedToPick: 1 })]);
      expect(occupied.integrityIssues.some((m) => m.includes(`already occupied slot "3-${t}"`))).toBe(true);
    });

    it('flags an extra linked pick beyond what the engine expects', () => {
      const t = first();
      const result = issues([
        live(1, 1, t, 's01'),
        live(2, 3, t, 's08', { linkedToPick: 1 }),
        live(3, 4, t, 's10', { linkedToPick: 1 }),
      ]);
      expect(result).toContain('Sibling pick #3 was not expected: pick #1 places 1 sibling(s).');
    });
  });

  it('property: random drafts built with planLivePick replay cleanly to completion', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let trial = 0; trial < 60; trial++) {
      const teamCount = 2 + Math.floor(rand() * 5);
      const rounds = 2 + Math.floor(rand() * 5);
      const size = teamCount * rounds + Math.floor(rand() * 4) - 1;
      const players = Array.from({ length: size }, (_, i) =>
        makePlayer(`r${i}`, Math.round((1 + rand() * 4) * 10) / 10, rand() < 0.3 ? { siblingGroupId: `fam${Math.floor(rand() * 4)}` } : {}),
      );
      const config = makeConfig({
        rounds,
        teams: Array.from({ length: teamCount }, (_, i) => makeTeam(`T${i}`, i + 1)),
        tieBreakSeed: `seed-${trial}`,
      });
      let picks: LivePick[] = [];
      for (let guard = 0; guard < 200; guard++) {
        const s = deriveDraft(config, players, [], picks);
        expect(s.integrityIssues).toEqual([]);
        if (s.isComplete) break;
        const choice = s.availablePlayers[Math.floor(rand() * s.availablePlayers.length)];
        const plan = withSiblings(config, players, picks, planLivePick(config, s, choice.id, { by: 'c', at: 1 }));
        expect(plan.ok).toBe(true);
        picks = [...picks, ...plan.picks];
      }
      const end = deriveDraft(config, players, [], picks);
      expect(end.isComplete).toBe(true);
      expect(Object.values(end.teamScores).every(Number.isFinite)).toBe(true);
    }
  });
});

describe('workflow helpers (D17, D20)', () => {
  it('locks coaches 24 hours before the draft, never commissioners', () => {
    const draftAt = Date.UTC(2027, 2, 7, 23, 0);
    const coachLockAt = computeCoachLockAt(draftAt);
    expect(draftAt - coachLockAt).toBe(COACH_LOCK_LEAD_MS);
    const config = makeConfig({ phase: 'review', coachesCanView: true, draftAt, coachLockAt });
    expect(coachesCanSuggest(config, coachLockAt - 1, false)).toBe(true);
    expect(coachesCanSuggest(config, coachLockAt, false)).toBe(false);
    expect(coachesCanSuggest({ ...config, coachLockedEarly: true }, coachLockAt - 1, false)).toBe(false);
    expect(coachesCanSuggest(config, coachLockAt - 1, true)).toBe(false); // live picks exist
    expect(coachesCanSuggest({ ...config, coachLockAt: null }, 0, false)).toBe(false); // no draft date yet
    expect(coachesCanSuggest({ ...config, coachesCanView: false }, 0, false)).toBe(false);
  });

  it('shows "Team N" until a post-draft name is set', () => {
    const team = makeTeam('t1', 4);
    expect(teamDisplayName({}, team)).toBe('Team 4');
    expect(teamDisplayName({ teamNames: { t1: ' Cardinals ' } }, team)).toBe('Cardinals');
    expect(teamDisplayName({ teamNames: { t1: '  ' } }, team)).toBe('Team 4');
  });
});
