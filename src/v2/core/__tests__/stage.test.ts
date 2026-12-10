import { describe, expect, it } from 'vitest';
import { divisionStage, isCoachLocked, teamsReady } from '../stage';

const coach = { firstName: 'A', lastName: 'B', email: 'a@example.com' };
const team = (n: number, coaches = [coach]) => ({ id: `t${n}`, slotIndex: n, practiceDay: 'MON' as const, coaches });
const teams = [team(1), team(2)];
const scored = { rawOverall: 3, needsPitchingEval: false };
const ready = { pool: [scored, scored], hasLivePicks: false };
const base = { phase: 'review' as const, coachesCanView: true, coachLockAt: 1_000, coachLockedEarly: false, teams };

describe('divisionStage: six stages (M)', () => {
  it('walks the first three stages from the data, before the board is opened to coaches', () => {
    const closed = { ...base, phase: 'setup' as const, coachesCanView: false };
    expect(divisionStage({ ...closed, teams: [team(1), team(2, [])] }, 0, ready).key).toBe('teams_setup');
    expect(divisionStage({ ...closed, teams: [team(1)] }, 0, ready).key).toBe('teams_setup');
    expect(divisionStage(closed, 0, { ...ready, pool: [] }).key).toBe('player_setup');
    expect(divisionStage(closed, 0, { ...ready, pool: [scored, { rawOverall: null, needsPitchingEval: false }] }).key).toBe('player_setup');
    expect(divisionStage(closed, 0, { ...ready, pool: [scored, { rawOverall: 3, needsPitchingEval: true }] }).key).toBe('player_setup');
    expect(divisionStage(closed, 0, ready).key).toBe('board_setup');
    // Hidden from coaches again (phase review, not visible): back to the data-driven stages.
    expect(divisionStage({ ...base, coachesCanView: false }, 0, ready).key).toBe('board_setup');
  });

  it('then Open, Locked (by time or Lock now) and Draft', () => {
    expect(divisionStage(base, 999, ready).key).toBe('open_to_coaches');
    expect(divisionStage(base, 1_000, ready).key).toBe('locked_for_coaches');
    expect(divisionStage({ ...base, coachLockedEarly: true }, 0, ready).key).toBe('locked_for_coaches');
    expect(divisionStage({ ...base, phase: 'drafting' }, 0, ready)).toMatchObject({ key: 'draft', step: 6 });
    // Emergency stop with live picks stays on Draft.
    expect(divisionStage({ ...base, coachesCanView: false }, 0, { ...ready, hasLivePicks: true }).key).toBe('draft');
  });

  it('needs two teams, each with a coach', () => {
    expect(teamsReady({ teams })).toBe(true);
    expect(teamsReady({ teams: [team(1)] })).toBe(false);
    expect(teamsReady({ teams: [team(1), team(2, [])] })).toBe(false);
  });

  it('is never locked without a lock time or Lock now', () => {
    expect(isCoachLocked({ coachLockAt: null, coachLockedEarly: false }, 1e15)).toBe(false);
    expect(isCoachLocked({ coachLockAt: null, coachLockedEarly: true }, 0)).toBe(true);
  });
});
