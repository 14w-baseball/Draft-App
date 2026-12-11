import { describe, expect, it } from 'vitest';
import { confirmedSetupStep, divisionStage, isCoachLocked, setupStepBlocker, setupStepDone, teamsReady } from '../stage';

const coach = { firstName: 'A', lastName: 'B', email: 'a@example.com' };
const team = (n: number, coaches = [coach]) => ({ id: `t${n}`, slotIndex: n, practiceDay: 'MON' as const, coaches });
const teams = [team(1), team(2)];
const scored = { rawOverall: 3, needsPitchingEval: false };
const pool = [scored, scored];
const live = { hasLivePicks: false };
const base = { phase: 'review' as const, coachesCanView: true, coachLockAt: 1_000, coachLockedEarly: false };

describe('divisionStage: six stages (M)', () => {
  it('stays on the set-up stage the commissioner moved to with Next, whatever the data', () => {
    const closed = { ...base, phase: 'setup' as const, coachesCanView: false };
    expect(divisionStage({ ...closed, setupStep: 1 }, 0, live).key).toBe('teams_setup');
    expect(divisionStage({ ...closed, setupStep: 2 }, 0, live).key).toBe('player_setup');
    expect(divisionStage({ ...closed, setupStep: 3 }, 0, live).key).toBe('board_setup');
    // Older divisions without a stored step: 1 in setup, 3 once opened (review).
    expect(divisionStage(closed, 0, live).key).toBe('teams_setup');
    // Hidden from coaches again (phase review, not visible): back to Draft board set up.
    expect(divisionStage({ ...base, coachesCanView: false }, 0, live).key).toBe('board_setup');
  });

  it('then Open, Locked (by time or Lock now) and Draft', () => {
    expect(divisionStage(base, 999, live).key).toBe('open_to_coaches');
    expect(divisionStage(base, 1_000, live).key).toBe('locked_for_coaches');
    expect(divisionStage({ ...base, coachLockedEarly: true }, 0, live).key).toBe('locked_for_coaches');
    expect(divisionStage({ ...base, phase: 'drafting' }, 0, live)).toMatchObject({ key: 'draft', step: 6 });
    // Emergency stop with live picks stays on Draft.
    expect(divisionStage({ ...base, coachesCanView: false }, 0, { hasLivePicks: true }).key).toBe('draft');
  });
});

describe('set-up steps: done ✓ and Next (M)', () => {
  it('step 1 is done with two teams that each have a coach; step 2 when every player is scored', () => {
    expect(setupStepDone(1, { teams }, pool)).toBe(true);
    expect(setupStepDone(1, { teams: [team(1), team(2, [])] }, pool)).toBe(false);
    expect(setupStepDone(2, { teams }, pool)).toBe(true);
    expect(setupStepDone(2, { teams }, [])).toBe(false);
    expect(setupStepDone(2, { teams }, [scored, { rawOverall: null, needsPitchingEval: false }])).toBe(false);
    expect(setupStepDone(2, { teams }, [scored, { rawOverall: 3, needsPitchingEval: true }])).toBe(false);
  });

  it('Next needs the stage before done, one stage at a time; going back is always allowed', () => {
    const s1 = { phase: 'setup' as const, setupStep: 1 as const, teams };
    expect(setupStepBlocker(2, s1, pool)).toBeNull();
    expect(setupStepBlocker(2, { ...s1, teams: [team(1)] }, pool)).toMatch(/coach/);
    expect(setupStepBlocker(3, s1, pool)).toMatch(/in order/);
    // Missing scores no longer block (the commissioner confirms in the tracker); no players at all still does.
    expect(setupStepBlocker(3, { ...s1, setupStep: 2 }, [{ rawOverall: null, needsPitchingEval: false }])).toBeNull();
    expect(setupStepBlocker(3, { ...s1, setupStep: 2 }, [])).toMatch(/players first/);
    expect(setupStepBlocker(3, { ...s1, setupStep: 2 }, pool)).toBeNull();
    expect(setupStepBlocker(1, { ...s1, setupStep: 3 }, [])).toBeNull();
  });

  it('older divisions default to 1 in setup and 3 in review', () => {
    expect(confirmedSetupStep({ phase: 'setup' })).toBe(1);
    expect(confirmedSetupStep({ phase: 'review' })).toBe(3);
    expect(confirmedSetupStep({ phase: 'setup', setupStep: 2 })).toBe(2);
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
