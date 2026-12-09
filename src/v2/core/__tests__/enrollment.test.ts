import { describe, expect, it } from 'vitest';
import {
  deriveDraft,
  draftPool,
  ENROLLMENT_SOURCE,
  enrollmentLoaded,
  isNewToDivision,
  mergeNameCheck,
  nameChecks,
  nameCloseness,
  planEnrollment,
  type DivisionConfig,
  type EnrollmentRecord,
  type Player,
} from '..';

// Synthetic players only (no real names).
function player(id: string, name: string, extra: Partial<Player> = {}): Player {
  return {
    id,
    name,
    unavailableDays: [],
    availabilityRaw: 'None',
    powerH: 3, contactH: 3, infieldF: 3, outfieldF: 3, accuracyT: 3, powerT: 3, speedB: 3, aggrB: 3,
    pitcherStatus: 'Cannot Pitch', speedP: null, strikesP: null, isCatcher: false,
    newToDivision: false, potentialFieldPosition: '', potentialDraftPick: '', notes: '', specialNeeds: '',
    scoreSource: 'Spring 2026 evals', evalSeasonId: '2026_SPRING',
    ...extra,
  };
}

function rec(name: string, extra: Partial<EnrollmentRecord> = {}): EnrollmentRecord {
  return { name, division: 'aaa', unavailableDays: [], availabilityRaw: 'None', isPlayUpRequest: false, newToDivision: false, specialNeeds: '', ...extra };
}

const unrated = { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null } as const;

let n = 0;
const ids = () => `new-${++n}`;

describe('planEnrollment', () => {
  it('matches by name, adds enrolled kids without evals, hides eval players nobody enrolled', () => {
    const existing = [player('a', 'Avery Testkid'), player('b', 'Blake Sample'), player('c', 'Casey Example')];
    const plan = planEnrollment(
      existing,
      [
        rec('avery  testkid', { unavailableDays: ['TUE'], availabilityRaw: 'Tuesday', specialNeeds: 'Needs glasses' }),
        rec('Blake Sample'),
        rec('Drew Newcomer'),
        rec('Other Division', { division: 'majors' }),
      ],
      'aaa',
      { generateId: ids },
    );
    expect(plan).toMatchObject({ enrolled: 3, matched: 2, added: 1, otherDivisions: 1 });
    expect(plan.notEnrolled.map((p) => p.id)).toEqual(['c']);
    const byId = new Map(plan.players.map((p) => [p.id, p]));
    // Enrollment owns Can't play and Special needs; ratings stay.
    expect(byId.get('a')).toMatchObject({ enrolled: true, unavailableDays: ['TUE'], specialNeeds: 'Needs glasses', powerH: 3 });
    expect(byId.get('c')).toMatchObject({ enrolled: false, powerH: 3 });
    const added = plan.players.find((p) => p.name === 'Drew Newcomer')!;
    expect(added).toMatchObject({ enrolled: true, scoreSource: ENROLLMENT_SOURCE, powerH: null });
    expect(isNewToDivision(added)).toBe(true);
    expect(isNewToDivision(byId.get('a')!)).toBe(false);
  });

  it('is safe to re-upload: no duplicates, unchanged players are not rewritten, dropouts are hidden', () => {
    const first = planEnrollment([player('a', 'Avery Testkid')], [rec('Avery Testkid'), rec('Drew Newcomer')], 'aaa', { generateId: ids });
    const afterFirst = first.players;
    const second = planEnrollment(afterFirst, [rec('Drew Newcomer')], 'aaa', { generateId: ids });
    expect(second).toMatchObject({ matched: 1, added: 0 });
    expect(second.players).toEqual([{ ...afterFirst.find((p) => p.id === 'a')!, enrolled: false }]);
    // And back again.
    const third = planEnrollment([...second.players, afterFirst.find((p) => p.name === 'Drew Newcomer')!], [rec('Avery Testkid'), rec('Drew Newcomer')], 'aaa', { generateId: ids });
    expect(third.players.map((p) => [p.id, p.enrolled])).toEqual([['a', true]]);
  });
});

describe('draft pool', () => {
  const config = {
    id: 'x', seasonYear: 2027, seasonType: 'SPRING', division: 'aaa', teams: [{ id: 't1', slotIndex: 1, coaches: [] }, { id: 't2', slotIndex: 2, coaches: [] }],
    rounds: 2, phase: 'setup',
  } as unknown as DivisionConfig;

  it('is everyone until enrollment is uploaded, then only enrolled players', () => {
    const players = [player('a', 'Avery Testkid'), player('b', 'Blake Sample')];
    expect(enrollmentLoaded(players)).toBe(false);
    expect(deriveDraft(config, players, [], []).pool).toHaveLength(2);
    const after = [{ ...players[0], enrolled: true }, { ...players[1], enrolled: false }];
    expect(draftPool(after).map((p) => p.id)).toEqual(['a']);
    expect(deriveDraft(config, after, [], []).pool.map((p) => p.id)).toEqual(['a']);
  });
});

describe('name checks', () => {
  it('finds close names', () => {
    expect(nameCloseness('Jon Testkid', 'Jonathan Testkid')).not.toBeNull();
    expect(nameCloseness('Aidan Sample', 'Aiden Sample')).not.toBeNull();
    expect(nameCloseness('Casey Sample-Example', 'Casey Sample Example')).toBe(0);
    expect(nameCloseness('Avery Testkid', 'Blake Sample')).toBeNull();
    expect(nameCloseness('Avery Testkid', 'Avery Different')).toBeNull();
  });

  it('pairs an enrolled kid without evals with a hidden eval player, and merges them on "Same player"', () => {
    const hidden = player('h', 'Jonathan Testkid', { enrolled: false, siblingGroupId: 'fam' });
    const fresh = player('e', 'Jon Testkid', {
      enrolled: true, scoreSource: ENROLLMENT_SOURCE, evalSeasonId: undefined, ...unrated, specialNeeds: 'Inhaler', availabilityRaw: 'Monday', unavailableDays: ['MON'],
    });
    const other = player('o', 'Blake Sample', { enrolled: false });
    const checks = nameChecks([hidden, fresh, other]);
    expect(checks.map((c) => [c.enrolled.id, c.evaluated.id])).toEqual([['e', 'h']]);
    expect(mergeNameCheck(checks[0])).toMatchObject({
      id: 'h', name: 'Jon Testkid', enrolled: true, powerH: 3, siblingGroupId: 'fam', specialNeeds: 'Inhaler', unavailableDays: ['MON'],
    });
    // "Different players" is remembered.
    expect(nameChecks([hidden, { ...fresh, notSameAs: ['h'] }, other])).toEqual([]);
  });

  it('never offers a kid who already has scores (Same player would overwrite them)', () => {
    const hidden = player('h', 'Jonathan Testkid', { enrolled: false });
    const scored = player('e', 'Jon Testkid', { enrolled: true, scoreSource: ENROLLMENT_SOURCE, evalSeasonId: undefined, powerH: 4 });
    expect(nameChecks([hidden, scored])).toEqual([]);
  });

  it('breaks ties the same way whatever the input order', () => {
    const fresh = player('e', 'Jon Testkid', { enrolled: true, scoreSource: ENROLLMENT_SOURCE, evalSeasonId: undefined, ...unrated });
    const h1 = player('h1', 'Jonah Testkid', { enrolled: false });
    const h2 = player('h2', 'Jona Testkid', { enrolled: false });
    const pick = (list: Player[]) => nameChecks(list).map((c) => c.evaluated.id);
    expect(pick([fresh, h1, h2])).toEqual(pick([h2, h1, fresh]));
  });

  it('is empty before enrollment is uploaded', () => {
    expect(nameChecks([player('a', 'Jon Testkid'), player('b', 'Jonathan Testkid')])).toEqual([]);
  });
});
