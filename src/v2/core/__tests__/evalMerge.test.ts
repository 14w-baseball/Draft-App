import { describe, expect, it } from 'vitest';
import { mergeSeasonEvals, priorSeasons, seasonOrder } from '../evalMerge';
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
