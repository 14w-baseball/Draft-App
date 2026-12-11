import { describe, expect, it } from 'vitest';
import {
  familyKeyFromEmail,
  mergeSeasonEvals,
  parseEnrollmentCsv,
  planEnrollment,
  planNotSiblings,
  planSiblingLink,
  siblingCandidates,
  siblingLastNameKey,
  type Player,
} from '..';

// Synthetic players only (no real names or emails).
function player(id: string, name: string, extra: Partial<Player> = {}): Player {
  return {
    id,
    name,
    unavailableDays: [],
    availabilityRaw: 'None',
    powerH: 3, contactH: 3, infieldF: 3, outfieldF: 3, accuracyT: 3, powerT: 3, speedB: 3, aggrB: 3,
    pitcherStatus: 'Cannot Pitch', speedP: null, strikesP: null, isCatcher: false,
    newToDivision: false, potentialFieldPosition: '', potentialDraftPick: '', notes: '', specialNeeds: '',
    ...extra,
  };
}

describe('sibling check (M)', () => {
  it('last name key ignores suffixes, case and accents; one-word names have none', () => {
    expect(siblingLastNameKey('Avery Quill Jr.')).toBe('quill');
    expect(siblingLastNameKey('Blake QUÍLL')).toBe('quill');
    expect(siblingLastNameKey('Cher')).toBe('');
  });

  it('family key is one-way, ignores case and spaces, and rejects non-emails', () => {
    const k = familyKeyFromEmail(' Parent.Test@Example.com ');
    expect(k).toMatch(/^f[0-9a-z]+$/);
    expect(familyKeyFromEmail('parent.test@example.com')).toBe(k);
    expect(k).not.toContain('example');
    expect(familyKeyFromEmail('n/a')).toBeNull();
  });

  it('suggests same-last-name kids across sheets, skips linked groups, dismissed pairs and hidden kids', () => {
    const players = [
      player('a', 'Avery Quill', { evalSeasonId: '2026_FALL' }),
      player('b', 'Blake Quill', { evalSeasonId: '2027_SPRING' }),
      player('c', 'Casey Lark', { siblingGroupId: 'g1' }),
      player('d', 'Drew Lark', { siblingGroupId: 'g1' }),
      player('e', 'Emery Moss'),
      player('f', 'Finley Moss', { notSiblingOf: ['e'] }),
      player('g', 'Gray Solo'),
    ];
    const c = siblingCandidates(players);
    expect(c).toEqual([{ key: 'a|b', playerIds: ['a', 'b'], reason: 'last_name' }]);

    // Once enrollment is in, kids not enrolled are left out.
    const enrolled = players.map((p) => ({ ...p, enrolled: p.id !== 'b' }));
    expect(siblingCandidates(enrolled)).toEqual([]);
  });

  it('a shared parent email links kids with different last names and ranks first', () => {
    const players = [player('a', 'Avery Quill'), player('b', 'Blake Quill'), player('h', 'Harper Vane'), player('i', 'Indy Rowe')];
    const fam = new Map([
      ['h', ['fx1']],
      ['i', ['fx1', 'fx2']],
    ]);
    expect(siblingCandidates(players, fam)).toEqual([
      { key: 'h|i', playerIds: ['h', 'i'], reason: 'parent_email' },
      { key: 'a|b', playerIds: ['a', 'b'], reason: 'last_name' },
    ]);
  });

  it('a third same-name kid joins an existing group as one card', () => {
    const players = [
      player('a', 'Avery Quill', { siblingGroupId: 'g1' }),
      player('b', 'Blake Quill', { siblingGroupId: 'g1' }),
      player('c', 'Casey Quill'),
    ];
    expect(siblingCandidates(players)).toEqual([{ key: 'a|b|c', playerIds: ['a', 'b', 'c'], reason: 'last_name' }]);
  });

  it('linking keeps an existing group, merges another, and marks unticked kids not related', () => {
    const players = [
      player('a', 'Avery Quill', { siblingGroupId: 'g2' }),
      player('b', 'Blake Quill', { siblingGroupId: 'g1' }),
      player('x', 'Xan Quill', { siblingGroupId: 'g1' }),
      player('c', 'Casey Quill'),
      player('z', 'Zed Quill', { notSiblingOf: ['c'] }),
    ];
    const out = planSiblingLink(players, ['a', 'b', 'c'], ['z'], () => 'new');
    const byId = new Map(out.map((p) => [p.id, p]));
    const after = players.map((p) => byId.get(p.id) ?? p);
    const grp = (id: string) => after.find((p) => p.id === id)!.siblingGroupId;
    expect(grp('a')).toBe(grp('b'));
    expect(grp('x')).toBe(grp('b'));
    expect(grp('c')).toBe(grp('b'));
    expect(after.find((p) => p.id === 'z')!.notSiblingOf).toEqual(['c', 'a', 'b', 'x']);
    expect(siblingCandidates(after)).toEqual([]);
  });

  it('linking two new kids mints one group; Not related on a card hides it for good', () => {
    const players = [player('a', 'Avery Quill'), player('b', 'Blake Quill'), player('c', 'Casey Quill')];
    const linked = planSiblingLink(players, ['a', 'b'], [], () => 'sib-1');
    expect(linked.map((p) => [p.id, p.siblingGroupId])).toEqual([
      ['a', 'sib-1'],
      ['b', 'sib-1'],
    ]);
    const not = planNotSiblings(players, ['a', 'b', 'c']);
    expect(not.find((p) => p.id === 'a')!.notSiblingOf).toEqual(['b', 'c']);
    const after = players.map((p) => not.find((n) => n.id === p.id) ?? p);
    expect(siblingCandidates(after)).toEqual([]);
  });

  it('enrollment: parent emails become in-memory keys per player, never written to a player', () => {
    const csv = [
      'Division Name,Player First Name,Player Last Name,Parent 1 Email,Parent 2 Email',
      'AAA,Harper,Vane,shared.parent@example.com,',
      'AAA,Indy,Rowe,other.parent@example.com,Shared.Parent@example.com',
      'AAA,Jules,Park,,',
    ].join('\n');
    const parsed = parseEnrollmentCsv(csv, { division: 'aaa' });
    expect(parsed.strippedColumns).toEqual(expect.arrayContaining(['Parent 1 Email', 'Parent 2 Email']));
    let n = 0;
    const plan = planEnrollment([player('h', 'Harper Vane')], parsed.records, 'aaa', { generateId: () => `n${++n}` });
    expect(JSON.stringify(plan.players)).not.toMatch(/example\.com|familyKeys|f[0-9a-z]{5,}/);
    const indy = plan.players.find((p) => p.name === 'Indy Rowe')!;
    expect(plan.familyKeysByPlayerId.get('h')).toHaveLength(1);
    expect(plan.familyKeysByPlayerId.get(indy.id)).toHaveLength(2);
    expect(plan.familyKeysByPlayerId.has(plan.players.find((p) => p.name === 'Jules Park')!.id)).toBe(false);
    const after = plan.players;
    expect(siblingCandidates(after, plan.familyKeysByPlayerId)).toEqual([
      { key: ['h', indy.id].sort().join('|'), playerIds: ['h', indy.id], reason: 'parent_email' },
    ]);
  });

  it('an older sheet that marks siblings still links kids who already have newer scores', () => {
    const existing = [player('a', 'Avery Quill', { evalSeasonId: '2027_SPRING' })];
    const incoming = [player('a', 'Avery Quill', { siblingGroupId: 'imp-1' }), player('b', 'Blake Quill', { siblingGroupId: 'imp-1' })];
    const merged = mergeSeasonEvals(existing, incoming, { id: '2026_FALL', label: 'Fall 2026 – post-season', preSeason: false });
    const a = merged.players.find((p) => p.id === 'a')!;
    const b = merged.players.find((p) => p.id === 'b')!;
    expect(a.siblingGroupId).toBe('imp-1');
    expect(b.siblingGroupId).toBe('imp-1');
    expect(a.evalSeasonId).toBe('2027_SPRING');
  });
});
