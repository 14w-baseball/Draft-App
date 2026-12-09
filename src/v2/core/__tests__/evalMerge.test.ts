import { describe, expect, it } from 'vitest';
import { evalSheetSlots, evalSourceShort, mergeSeasonEvals, priorSeasons, seasonOrder } from '../evalMerge';
import type { Player } from '../types';

function player(id: string, name: string, rating: number | null, extra: Partial<Player> = {}): Player {
  return {
    id, name, unavailableDays: [], availabilityRaw: '',
    powerH: rating, contactH: rating, infieldF: rating, outfieldF: rating, accuracyT: rating, powerT: rating,
    speedB: rating, aggrB: rating, pitcherStatus: '', speedP: null, strikesP: null, isCatcher: false,
    newToDivision: false, potentialFieldPosition: '', potentialDraftPick: '', notes: '', specialNeeds: '',
    ...extra,
  };
}

const S26 = { id: '2026_SPRING', label: 'Spring 2026' };
const F25 = { id: '2025_FALL', label: 'Fall 2025' };
const S25 = { id: '2025_SPRING', label: 'Spring 2025' };

describe('prior-season evals', () => {
  it('orders seasons chronologically and lists the ones before the current season', () => {
    expect(seasonOrder('2025_FALL')).toBeGreaterThan(seasonOrder('2025_SPRING'));
    expect(seasonOrder('2026_SPRING')).toBeGreaterThan(seasonOrder('2025_FALL'));
    expect(priorSeasons(2027, 'SPRING').map((s) => s.label)).toEqual(['Fall 2026', 'Spring 2026', 'Fall 2025', 'Spring 2025']);
  });

  it("offers three sheets: this season's pre-season evals, then the two seasons before, post-season (M)", () => {
    const slots = evalSheetSlots(2027, 'SPRING');
    expect(slots.map((s) => [s.id, s.label])).toEqual([
      ['2027_SPRING', 'Spring 2027 – pre-season'],
      ['2026_FALL', 'Fall 2026 – post-season'],
      ['2026_SPRING', 'Spring 2026 – post-season'],
    ]);
    // Pre-season is newest, so its ratings win over both post-season sheets.
    expect(seasonOrder(slots[0].id)).toBeGreaterThan(seasonOrder(slots[1].id));
    expect(evalSourceShort('2027_SPRING', '2027_SPRING')).toBe("Pre '27");
    expect(evalSourceShort('2026_FALL', '2027_SPRING')).toBe("Fall '26");
    expect(evalSourceShort('2026_SPRING', '2027_SPRING')).toBe("Spr '26");
  });

  it('pre-season evals override post-season ones; kids without pre-season evals keep post-season scores', () => {
    const [pre, fall] = evalSheetSlots(2027, 'SPRING');
    let db: Player[] = [];
    const apply = (incoming: Player[], season: typeof pre) => {
      const r = mergeSeasonEvals(db, incoming, season);
      const byId = new Map(db.map((p) => [p.id, p]));
      for (const p of r.players) byId.set(p.id, p);
      db = [...byId.values()];
    };
    apply([player('a', 'Avery Test', 3), player('b', 'Blake Test', 2)], fall);
    apply([player('a', 'Avery Test', 5)], pre);
    expect(db.find((p) => p.id === 'a')).toMatchObject({ powerH: 5, evalSeasonId: '2027_SPRING', scoreSource: 'Spring 2027 – pre-season evals' });
    expect(db.find((p) => p.id === 'b')).toMatchObject({ powerH: 2, evalSeasonId: '2026_FALL' });
  });

  it('keeps an enrollment-added kid New when their pre-season scores are imported (M)', () => {
    const [pre] = evalSheetSlots(2027, 'SPRING');
    const enrolledOnly = player('k', 'Kai Newkid', null, { enrolled: true, scoreSource: 'enrollment' });
    const r = mergeSeasonEvals([enrolledOnly], [player('k', 'Kai Newkid', 4)], pre);
    expect(r.players[0]).toMatchObject({ powerH: 4, evalSeasonId: '2027_SPRING', newToDivision: true });
    // A returning kid is not marked New by a pre-season sheet.
    const returning = player('r', 'Rae Back', 3, { evalSeasonId: '2026_FALL', scoreSource: 'Fall 2026 – post-season evals' });
    expect(mergeSeasonEvals([returning], [player('r', 'Rae Back', 5)], pre).players[0].newToDivision).toBe(false);
  });

  it('newest season wins whatever order the sheets are imported in; older seasons fill gaps', () => {
    // Newest first, then older.
    let db: Player[] = [];
    const apply = (incoming: Player[], season: typeof S26) => {
      const r = mergeSeasonEvals(db, incoming, season);
      const byId = new Map(db.map((p) => [p.id, p]));
      for (const p of r.players) byId.set(p.id, p);
      db = [...byId.values()];
      return r;
    };
    expect(apply([player('a', 'Ann', 4), player('b', 'Ben', 3)], S26)).toMatchObject({ added: 2, updated: 0, keptNewer: 0 });
    expect(apply([player('a', 'Ann', 2), player('c', 'Cal', 5)], S25)).toMatchObject({ added: 1, updated: 0, keptNewer: 1 });
    expect(db.find((p) => p.id === 'a')).toMatchObject({ powerH: 4, evalSeasonId: '2026_SPRING', scoreSource: 'Spring 2026 evals' });
    expect(db.find((p) => p.id === 'c')).toMatchObject({ powerH: 5, evalSeasonId: '2025_SPRING' });

    // A season in between replaces the older one for Cal but not the newer one for Ann.
    expect(apply([player('a', 'Ann', 1), player('c', 'Cal', 3)], F25)).toMatchObject({ added: 0, updated: 1, keptNewer: 1 });
    expect(db.find((p) => p.id === 'c')).toMatchObject({ powerH: 3, evalSeasonId: '2025_FALL', scoreSource: 'Fall 2025 evals' });
    expect(db.find((p) => p.id === 'a')?.powerH).toBe(4);
  });

  it('keeps commissioner work and current-season details when applying newer ratings', () => {
    const prev = player('a', 'Ann', 2, {
      evalSeasonId: '2025_FALL', commishAdjustment: 0.5, adjustmentReason: 'Grew a lot', notes: 'Lefty',
      unavailableDays: ['TUE'], specialNeeds: 'Inhaler', siblingGroupId: 'fam-1',
    });
    const r = mergeSeasonEvals([prev], [player('a', 'Ann', 5, { notes: 'old note', siblingGroupId: 'g-new' })], S26);
    expect(r.players[0]).toMatchObject({
      powerH: 5, evalSeasonId: '2026_SPRING', commishAdjustment: 0.5, adjustmentReason: 'Grew a lot', notes: 'Lefty',
      unavailableDays: ['TUE'], specialNeeds: 'Inhaler', siblingGroupId: 'fam-1',
    });
  });

  it('a sibling group in a new sheet joins the group already stored for one of its members', () => {
    const stored = player('a', 'Ann Smith', 3, { evalSeasonId: '2026_SPRING', siblingGroupId: 'fam-1' });
    const r = mergeSeasonEvals([stored], [
      player('a', 'Ann Smith', 2, { siblingGroupId: 'g9' }),
      player('d', 'Dan Smith', 2, { siblingGroupId: 'g9' }),
    ], S25);
    expect(r.players.find((p) => p.id === 'd')?.siblingGroupId).toBe('fam-1');
  });
});
