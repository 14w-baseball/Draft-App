import { describe, expect, it } from 'vitest';
import { divisionStage, isCoachLocked } from '../stage';

const base = { phase: 'review' as const, coachesCanView: true, coachLockAt: 1_000, coachLockedEarly: false };

describe('divisionStage (D20)', () => {
  it('maps each phase and lock state to one of the five steps', () => {
    expect(divisionStage({ ...base, phase: 'setup' }, 0).key).toBe('review');
    expect(divisionStage({ ...base, coachesCanView: false }, 0).key).toBe('board_setup');
    expect(divisionStage(base, 999).key).toBe('open_to_coaches');
    expect(divisionStage(base, 1_000).key).toBe('locked_for_coaches');
    expect(divisionStage({ ...base, coachLockedEarly: true }, 0).key).toBe('locked_for_coaches');
    expect(divisionStage({ ...base, phase: 'drafting' }, 0)).toEqual({ key: 'draft', step: 5, label: 'Draft' });
  });

  it('is never locked without a lock time or Lock now', () => {
    expect(isCoachLocked({ coachLockAt: null, coachLockedEarly: false }, 1e15)).toBe(false);
    expect(isCoachLocked({ coachLockAt: null, coachLockedEarly: true }, 0)).toBe(true);
  });
});
