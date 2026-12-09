import { describe, expect, it } from 'vitest';
import { coachKidMoves, planCoachKidRounds } from '../coachKids';
import type { PreDraftPick, ScoredPlayer } from '../types';

/** Minimal scored players: rank i, projected round from 4 teams. */
function pool(n: number, teams = 4): ScoredPlayer[] {
  return Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Kid ${i}`, fullPoolRank: i, fullPoolProjectedRound: Math.floor(i / teams) + 1 }) as unknown as ScoredPlayer);
}
const pick = (playerId: string, teamId: string, round: number): PreDraftPick => ({ slotKey: `${round}-${teamId}`, round, teamId, playerId, by: 'x', at: 0 });

describe('planCoachKidRounds (coaches’ kids follow the ranking)', () => {
  it('puts each kid in their projected round on their team', () => {
    const plan = planCoachKidRounds(pool(40), [{ playerId: 'p5', teamId: 't1' }, { playerId: 'p13', teamId: 't2' }], 10);
    expect(plan).toEqual([
      { playerId: 'p5', teamId: 't1', round: 2, slotKey: '2-t1' },
      { playerId: 'p13', teamId: 't2', round: 4, slotKey: '4-t2' },
    ]);
  });

  it('two kids on one team in the same round: higher rank keeps it, the other goes later (then earlier)', () => {
    const plan = planCoachKidRounds(pool(40), [{ playerId: 'p6', teamId: 't1' }, { playerId: 'p5', teamId: 't1' }], 10);
    expect(plan.map((k) => [k.playerId, k.round])).toEqual([['p5', 2], ['p6', 3]]);
    // Bottom round taken: the second kid goes one earlier.
    const last = planCoachKidRounds(pool(40), [{ playerId: 'p38', teamId: 't1' }, { playerId: 'p39', teamId: 't1' }], 10);
    expect(last.map((k) => [k.playerId, k.round])).toEqual([['p38', 10], ['p39', 9]]);
  });

  it('clamps to the board when the pool is bigger than teams × rounds', () => {
    expect(planCoachKidRounds(pool(60), [{ playerId: 'p59', teamId: 't1' }], 10)[0].round).toBe(10);
  });
});

describe('coachKidMoves', () => {
  it('moves only kids whose projected round changed, and places new kids', () => {
    const current = [pick('p5', 't1', 2), pick('p13', 't2', 2)];
    const { remove, add, unplaced } = coachKidMoves(pool(40), current, 10, [{ playerId: 'p20', teamId: 't3' }]);
    expect(remove.map((r) => r.playerId)).toEqual(['p13']);
    expect(add.map((a) => [a.playerId, a.slotKey])).toEqual([['p13', '4-t2'], ['p20', '6-t3']]);
    expect(unplaced).toEqual([]);
  });

  it('a new kid already placed is not placed twice; no change means no moves', () => {
    const current = [pick('p5', 't1', 2)];
    expect(coachKidMoves(pool(40), current, 10, [{ playerId: 'p5', teamId: 't1' }])).toEqual({ remove: [], add: [], unplaced: [] });
  });

  it('never places one kid on two teams', () => {
    const { add } = coachKidMoves(pool(40), [], 10, [{ playerId: 'p5', teamId: 't1' }, { playerId: 'p5', teamId: 't2' }]);
    expect(add.map((a) => a.teamId)).toEqual(['t1']);
  });

  it('reports kids that no longer fit (more kids than rounds on one team)', () => {
    const current = [pick('p0', 't1', 1), pick('p1', 't1', 2)];
    const { unplaced } = coachKidMoves(pool(8), current, 2, [{ playerId: 'p2', teamId: 't1' }]);
    expect(unplaced.map((k) => k.playerId)).toEqual(['p2']);
  });
});
