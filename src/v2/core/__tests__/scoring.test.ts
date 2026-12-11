import { describe, expect, it } from 'vitest';
import {
  SCORING_PROFILES,
  classifyPitcherStatus,
  computeAdjustmentBetweenNeighbors,
  computeAdjustmentForTargetRound,
  processPlayers,
  scorePlayer,
  scorePool,
} from '../scoring';
import { Player, Rating } from '../types';

const AA = SCORING_PROFILES.aa;
const AAA = SCORING_PROFILES.aaa;

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: `Player ${id}`,
    unavailableDays: [],
    availabilityRaw: 'None',
    powerH: 4,
    contactH: 4,
    infieldF: 3,
    outfieldF: 3,
    accuracyT: 4,
    powerT: 4,
    speedB: 3,
    aggrB: 3,
    pitcherStatus: 'Pitched',
    speedP: 5,
    strikesP: 5,
    isCatcher: false,
    newToDivision: false,
    potentialFieldPosition: '',
    potentialDraftPick: '',
    notes: '',
    specialNeeds: '',
    ...overrides,
  };
}

/** Every skill (and pitching) rated `r`, so rawOverall === r in every division. */
function flat(id: string, r: Rating, overrides: Partial<Player> = {}): Player {
  return makePlayer(id, {
    powerH: r, contactH: r, infieldF: r, outfieldF: r, accuracyT: r, powerT: r, speedB: r, aggrB: r,
    speedP: r, strikesP: r, ...overrides,
  });
}

/** Small seeded PRNG so the property tests are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('scorePlayer: per-division weights (D3)', () => {
  it('weights AA 40/30/20/10/0 and AAA+ 30/20/10/10/30', () => {
    const p = makePlayer('a'); // h=4 f=3 t=4 b=3 p=5
    expect(scorePlayer(p, AA).rawOverall).toBeCloseTo(0.4 * 4 + 0.3 * 3 + 0.2 * 4 + 0.1 * 3, 4); // 3.6
    expect(scorePlayer(p, AAA).rawOverall).toBeCloseTo(0.3 * 4 + 0.2 * 3 + 0.1 * 4 + 0.1 * 3 + 0.3 * 5, 4); // 4.0
    expect(SCORING_PROFILES.majors).toEqual(AAA);
    expect(SCORING_PROFILES.pony).toEqual(AAA);
  });

  it('applies the -1 new-to-division penalty', () => {
    expect(scorePlayer(makePlayer('a', { newToDivision: true }), AAA).rawOverall).toBeCloseTo(3.0, 4);
  });
});

describe('scorePlayer: pitching status and unrated pitching (D18)', () => {
  it('classifies statuses', () => {
    expect(classifyPitcherStatus('Cannot Pitch')).toBe('cannot');
    expect(classifyPitcherStatus('No')).toBe('cannot');
    expect(classifyPitcherStatus('Pitched ')).toBe('rated');
    expect(classifyPitcherStatus('Can Pitch, But Did Not Pitch')).toBe('rated');
    expect(classifyPitcherStatus('')).toBe('unknown');
  });

  it('"Cannot Pitch" counts pitching as 1 and ignores stray numbers', () => {
    const p = makePlayer('a', { pitcherStatus: 'Cannot Pitch', speedP: 5, strikesP: 5 });
    expect(scorePlayer(p, AAA)).toEqual({ rawOverall: 2.8, needsPitchingEval: false });
  });

  it('"Can Pitch, But Did Not Pitch" uses its ratings', () => {
    const p = makePlayer('a', { pitcherStatus: 'Can Pitch, But Did Not Pitch', speedP: 3, strikesP: 3 });
    expect(scorePlayer(p, AAA).rawOverall).toBeCloseTo(3.4, 4);
  });

  it('unrated pitching on AAA flags needsPitchingEval and re-weights the rest (never 1, never NaN)', () => {
    const p = makePlayer('a', { pitcherStatus: 'Can Pitch, But Did Not Pitch', speedP: null, strikesP: null });
    const s = scorePlayer(p, AAA);
    expect(s.needsPitchingEval).toBe(true);
    expect(s.rawOverall).toBeCloseTo((0.3 * 4 + 0.2 * 3 + 0.1 * 4 + 0.1 * 3) / 0.7, 4);
    expect(Number.isFinite(s.rawOverall)).toBe(true);
  });

  it('AA never needs a pitching score', () => {
    const p = makePlayer('a', { pitcherStatus: '', speedP: null, strikesP: null });
    expect(scorePlayer(p, AA).needsPitchingEval).toBe(false);
  });

  it('a fully unscored registrant gets rawOverall null', () => {
    const s = scorePlayer(flat('a', null, { pitcherStatus: '' }), AAA);
    expect(s.rawOverall).toBeNull();
    expect(s.needsPitchingEval).toBe(true);
  });

  it('treats blank, zero and non-numeric ratings as unrated', () => {
    const p = makePlayer('a', { powerH: 0, contactH: Number.NaN, pitcherStatus: 'Cannot Pitch' });
    // hitting unrated -> re-weight over f, t, b, p
    expect(scorePlayer(p, AAA).rawOverall).toBeCloseTo((0.2 * 3 + 0.1 * 4 + 0.1 * 3 + 0.3 * 1) / 0.7, 4);
  });
});

describe('scorePool: Min-Max, rank and projected round (D11, D13)', () => {
  it('uses the unadjusted range, clamps to [0,1], and ranks unrated players last with null Min-Max', () => {
    const players = [
      flat('a', 5),
      flat('b', 3),
      flat('c', 1),
      flat('z-unscored', null, { pitcherStatus: '' }),
      flat('d', 3, { commishAdjustment: 5 }), // effective 8 > rawMax
    ];
    const { players: pool, rawMin, rawMax } = scorePool(players, AAA, 2);
    expect(rawMin).toBe(1);
    expect(rawMax).toBe(5);
    expect(pool.map((p) => p.id)).toEqual(['d', 'a', 'b', 'c', 'z-unscored']);
    expect(pool.map((p) => p.normalizedScore)).toEqual([1, 1, 0.5, 0, null]);
    expect(pool.map((p) => p.fullPoolProjectedRound)).toEqual([1, 1, 2, 2, 3]);
  });

  it('lists unscored players last, A–Z by last name, and a dragged-up one ranks at the rating it was dropped at (M)', () => {
    const blank = { pitcherStatus: '' as const };
    const players = [
      flat('u1', null, { ...blank, name: 'Zoe Adams' }),
      flat('a', 5),
      flat('u2', null, { ...blank, name: 'Amy Zimmer' }),
      flat('b', 3),
      flat('u3', null, { ...blank, name: 'Ben Adams' }),
    ];
    expect(scorePool(players, AAA, 2).players.map((p) => p.id)).toEqual(['a', 'b', 'u3', 'u1', 'u2']);

    // Dragged between a (5) and b (3): the average, 4, on a base of 0. Still unscored.
    const dragged = players.map((p) => (p.id === 'u2' ? { ...p, commishAdjustment: computeAdjustmentBetweenNeighbors(5, 3, 0) } : p));
    const pool = scorePool(dragged, AAA, 2).players;
    expect(pool.map((p) => p.id)).toEqual(['a', 'u2', 'b', 'u3', 'u1']);
    const u2 = pool.find((p) => p.id === 'u2')!;
    expect(u2.effectiveRating).toBe(4);
    expect(u2.rawOverall).toBeNull();
  });

  it('moving one player never changes anyone else\'s Min-Max', () => {
    const base = [flat('a', 4.6), flat('b', 3.9), flat('c', 2.2), flat('d', 1.4)];
    const before = new Map(scorePool(base, AAA, 2).players.map((p) => [p.id, p.normalizedScore]));
    const moved = base.map((p) => (p.id === 'c' ? { ...p, commishAdjustment: 2.1 } : p));
    const after = scorePool(moved, AAA, 2).players;
    for (const p of after) {
      if (p.id !== 'c') expect(p.normalizedScore).toBe(before.get(p.id));
    }
    expect(after.map((p) => p.id)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('breaks exact rating ties by immutable id, so renaming never moves a player', () => {
    const one = scorePool([flat('id-2', 3, { name: 'Aaron' }), flat('id-1', 3, { name: 'Zed' })], AAA, 1).players;
    expect(one.map((p) => p.id)).toEqual(['id-1', 'id-2']);
    const renamed = scorePool([flat('id-2', 3, { name: 'Zzz' }), flat('id-1', 3, { name: 'Aaa' })], AAA, 1).players;
    expect(renamed.map((p) => p.id)).toEqual(['id-1', 'id-2']);
  });

  it('editing the top raw score shifts the pool range', () => {
    const a = scorePool([flat('a', 5), flat('b', 3), flat('c', 1)], AAA, 1).players;
    const b = scorePool([flat('a', 4), flat('b', 3), flat('c', 1)], AAA, 1).players;
    expect(a.find((p) => p.id === 'b')?.normalizedScore).toBe(0.5);
    expect(b.find((p) => p.id === 'b')?.normalizedScore).toBeCloseTo(2 / 3, 4);
  });

  it('property: random pools never produce NaN and adjustments never move other players\' Min-Max', () => {
    const rand = mulberry32(42);
    const r = (): Rating => (rand() < 0.1 ? null : Math.round((1 + rand() * 4) * 2) / 2);
    for (let trial = 0; trial < 200; trial++) {
      const size = 1 + Math.floor(rand() * 30);
      const profile = rand() < 0.25 ? AA : AAA;
      const players = Array.from({ length: size }, (_, i) =>
        makePlayer(`p${i}`, {
          powerH: r(), contactH: r(), infieldF: r(), outfieldF: r(), accuracyT: r(), powerT: r(),
          speedB: r(), aggrB: r(), speedP: r(), strikesP: r(),
          pitcherStatus: ['Pitched', 'Cannot Pitch', '', 'Can Pitch, But Did Not Pitch'][Math.floor(rand() * 4)],
          newToDivision: rand() < 0.2,
        }),
      );
      const { players: pool } = scorePool(players, profile, 1 + Math.floor(rand() * 12));
      for (const p of pool) {
        if (p.rawOverall !== null) expect(Number.isFinite(p.rawOverall)).toBe(true);
        if (p.normalizedScore !== null) {
          expect(p.normalizedScore).toBeGreaterThanOrEqual(0);
          expect(p.normalizedScore).toBeLessThanOrEqual(1);
        }
        expect(Number.isInteger(p.fullPoolProjectedRound)).toBe(true);
      }

      const target = players[Math.floor(rand() * size)];
      const adjusted = players.map((p) => (p.id === target.id ? { ...p, commishAdjustment: rand() * 4 - 2 } : p));
      const before = new Map(pool.map((p) => [p.id, p.normalizedScore]));
      for (const p of scorePool(adjusted, profile, 3).players) {
        if (p.id !== target.id) expect(p.normalizedScore).toBe(before.get(p.id));
      }
    }
  });
});

describe('drag-to-rerank helpers (D13)', () => {
  it('lands a dropped player halfway between its neighbours', () => {
    expect(computeAdjustmentBetweenNeighbors(4.0, 3.5, 3.0)).toBe(0.75);
    expect(computeAdjustmentBetweenNeighbors(null, 4.0, 3.0)).toBe(1.1); // dropped at the top
    expect(computeAdjustmentBetweenNeighbors(2.0, null, 3.0)).toBe(-1.1); // dropped at the bottom
    expect(computeAdjustmentBetweenNeighbors(null, null, 3.0)).toBe(0);
  });

  it('Move to Round X puts the player in that round, moving up or down', () => {
    const players = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => flat(id, 5 - i * 0.5));
    const pool = scorePool(players, AAA, 2).players; // R1 a,b  R2 c,d  R3 e,f  R4 g,h

    const up = computeAdjustmentForTargetRound(pool, 'g', 2, 2);
    expect(up).not.toBeNull();
    const afterUp = scorePool(players.map((p) => (p.id === 'g' ? { ...p, commishAdjustment: up! } : p)), AAA, 2).players;
    expect(afterUp.find((p) => p.id === 'g')?.fullPoolProjectedRound).toBe(2);
    expect(afterUp.find((p) => p.id === 'g')?.rawOverall).toBe(2); // raw never changes

    const down = computeAdjustmentForTargetRound(pool, 'a', 3, 2);
    const afterDown = scorePool(players.map((p) => (p.id === 'a' ? { ...p, commishAdjustment: down! } : p)), AAA, 2).players;
    expect(afterDown.find((p) => p.id === 'a')?.fullPoolProjectedRound).toBe(3);

    expect(computeAdjustmentForTargetRound(pool, 'a', 9, 2)).toBeNull();
    expect(computeAdjustmentForTargetRound(pool, 'missing', 2, 2)).toBeNull();
  });

  it('Move to Round X works for unscored players (moving up, re-moving, returning unplaced, and exact-zero midpoints)', () => {
    const blank = { pitcherStatus: '' as const };
    const basePlayers = [
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => flat(id, 5 - i * 0.5)),
      flat('u1', null, { ...blank, name: 'Alex Adams' }),
      flat('u2', null, { ...blank, name: 'Ben Baker' }),
      flat('u3', null, { ...blank, name: 'Cam Clark' }),
      flat('u4', null, { ...blank, name: 'Dan Diaz' }),
    ];
    const pool = scorePool(basePlayers, AAA, 2).players; // R1..R3 rated, R4: u1,u2, R5: u3,u4

    // 1. Unplaced unscored player (R5) moved up to R2
    const upR2 = computeAdjustmentForTargetRound(pool, 'u3', 2, 2);
    expect(upR2).not.toBeNull();
    const afterR2 = scorePool(basePlayers.map((p) => (p.id === 'u3' ? { ...p, commishAdjustment: upR2! } : p)), AAA, 2).players;
    expect(afterR2.find((p) => p.id === 'u3')?.fullPoolProjectedRound).toBe(2);
    expect(afterR2.find((p) => p.id === 'u3')?.rawOverall).toBeNull();

    // 2. Already-placed unscored player moved from R2 to R3
    const toR3 = computeAdjustmentForTargetRound(afterR2, 'u3', 3, 2);
    expect(toR3).not.toBeNull();
    const afterR3 = scorePool(basePlayers.map((p) => (p.id === 'u3' ? { ...p, commishAdjustment: toR3! } : p)), AAA, 2).players;
    expect(afterR3.find((p) => p.id === 'u3')?.fullPoolProjectedRound).toBe(3);

    // 3. Unplaced unscored player (R5) moved up to R4 where rated block ends at the start of R4
    const upR4 = computeAdjustmentForTargetRound(pool, 'u4', 4, 2);
    expect(upR4).not.toBeNull();
    const afterR4 = scorePool(basePlayers.map((p) => (p.id === 'u4' ? { ...p, commishAdjustment: upR4! } : p)), AAA, 2).players;
    expect(afterR4.find((p) => p.id === 'u4')?.fullPoolProjectedRound).toBe(4);
    expect(afterR4.find((p) => p.id === 'u4')?.effectiveRating).not.toBeNull();

    // 4. Placed unscored player moved back to their unplaced round (R5) clears the adjustment (0)
    const back = computeAdjustmentForTargetRound(afterR2, 'u3', 5, 2);
    expect(back).toBe(0);
    const restored = scorePool(basePlayers.map((p) => (p.id === 'u3' ? { ...p, commishAdjustment: back! } : p)), AAA, 2).players;
    expect(restored.find((p) => p.id === 'u3')?.fullPoolProjectedRound).toBe(5);
    expect(restored.find((p) => p.id === 'u3')?.effectiveRating).toBeNull();

    // Out of bounds still returns null
    expect(computeAdjustmentForTargetRound(pool, 'u3', 9, 2)).toBeNull();

    // 5. Exact-zero midpoint still produces a non-zero placement adjustment for an unscored player
    const zeroBracket = [
      flat('hi', 1, { newToDivision: true, commishAdjustment: 0.2 }), // effective = 0.2
      flat('lo', 1, { newToDivision: true, commishAdjustment: -0.2 }), // effective = -0.2
      flat('uz', null, { ...blank, name: 'Zed Zero' }),
    ];
    const zeroPool = scorePool(zeroBracket, AAA, 1).players; // R1 hi, R2 lo, R3 uz
    const zeroAdj = computeAdjustmentForTargetRound(zeroPool, 'uz', 2, 1);
    expect(zeroAdj).not.toBeNull();
    expect(zeroAdj).not.toBe(0);
    const afterZero = scorePool(zeroBracket.map((p) => (p.id === 'uz' ? { ...p, commishAdjustment: zeroAdj! } : p)), AAA, 1).players;
    expect(afterZero.find((p) => p.id === 'uz')?.fullPoolProjectedRound).toBe(2);
    expect(afterZero.find((p) => p.id === 'uz')?.effectiveRating).not.toBeNull();
  });

  it('Move to Round still lands in the round when both neighbours are tied', () => {
    // Same raw ratings; adjustments make c and d tie right at the R2/R3 boundary.
    const adjust: Record<string, number> = { a: 5, b: 4, c: 3, d: 3, e: 1, z: 0 };
    const players = Object.entries(adjust).map(([id, commishAdjustment]) => makePlayer(id, { commishAdjustment }));
    const pool = scorePool(players, AAA, 2).players;
    expect(pool.find((p) => p.id === 'z')?.fullPoolProjectedRound).toBe(3);

    const up = computeAdjustmentForTargetRound(pool, 'z', 2, 2);
    expect(up).not.toBeNull();
    const after = scorePool(players.map((p) => (p.id === 'z' ? { ...p, commishAdjustment: up! } : p)), AAA, 2).players;
    expect(after.find((p) => p.id === 'z')?.fullPoolProjectedRound).toBe(2);

    // And moving a tied player down past an equal neighbour.
    const tiedPlayers = Object.entries({ a: 5, b: 3, c: 3, d: 1 }).map(([id, commishAdjustment]) =>
      makePlayer(id, { commishAdjustment }),
    );
    const tiedPool = scorePool(tiedPlayers, AAA, 1).players; // a, b, c, d (one team)
    const down = computeAdjustmentForTargetRound(tiedPool, 'a', 3, 1);
    const afterDown = scorePool(
      tiedPlayers.map((p) => (p.id === 'a' ? { ...p, commishAdjustment: down! } : p)),
      AAA,
      1,
    ).players;
    expect(afterDown.find((p) => p.id === 'a')?.fullPoolProjectedRound).toBe(3);
  });
});

describe('processPlayers', () => {
  it('keeps blank ratings as null and parses days', () => {
    const [p] = processPlayers(
      [{ name: ' Alex Rivera ', powerH: 4, speedP: 0, availabilityRaw: 'Tues/Thurs', siblingGroupId: ' fam-1 ' }],
      { generateId: () => 'uuid-1' },
    );
    expect(p.id).toBe('uuid-1');
    expect(p.name).toBe('Alex Rivera');
    expect(p.powerH).toBe(4);
    expect(p.contactH).toBeNull();
    expect(p.speedP).toBeNull();
    expect(p.unavailableDays).toEqual(['TUE', 'THU']);
    expect(p.siblingGroupId).toBe('fam-1');
  });

  it('preserves existing UUIDs across re-imports by normalized name', () => {
    let seq = 0;
    const processed = processPlayers(
      [{ name: 'Jamie Chen' }, { name: 'Sam Lee' }, { name: 'New Kid' }],
      {
        existingPlayers: [
          { id: 'stable-uuid-1', name: '  Jamie   Chen ' },
          { id: 'dup-1', name: 'Sam Lee' },
          { id: 'dup-2', name: 'Sam Lee' },
        ],
        generateId: () => `fresh-${++seq}`,
      },
    );
    expect(processed.find((p) => p.name === 'Jamie Chen')?.id).toBe('stable-uuid-1');
    expect(processed.find((p) => p.name === 'Sam Lee')?.id).toMatch(/^fresh-/); // ambiguous
    expect(processed.find((p) => p.name === 'New Kid')?.id).toMatch(/^fresh-/);
  });
});
