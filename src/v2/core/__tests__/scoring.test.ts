import { describe, expect, it } from 'vitest';
import { calculateOverall, processPlayers, RawPlayerInput } from '../scoring';

function makeRaw(overrides: Partial<RawPlayerInput> = {}): RawPlayerInput {
  return {
    name: 'Alex Rivera',
    powerH: 4,
    contactH: 4,
    infieldF: 3,
    outfieldF: 3,
    accuracyT: 4,
    powerT: 4,
    speedB: 3,
    aggrB: 3,
    pitcherStatus: 'No',
    speedP: 0,
    strikesP: 0,
    isCatcher: 'No',
    ...overrides,
  };
}

describe('calculateOverall', () => {
  it('uses weighted formula with pitching defaulting to 1 for non-pitchers', () => {
    // h=4 (1.2) + f=3 (0.6) + t=4 (0.4) + b=3 (0.3) + p=1 (0.3) = 2.8
    expect(calculateOverall(makeRaw())).toBe(2.8);
  });

  it('includes pitching ratings for pitchers', () => {
    // h=4 (1.2) + f=3 (0.6) + t=4 (0.4) + b=3 (0.3) + p=5 (1.5) = 4.0
    expect(
      calculateOverall(
        makeRaw({ pitcherStatus: 'Pitcher', speedP: 5, strikesP: 5 }),
      ),
    ).toBe(4);
  });

  it('uses providedScore when > 0 and applies -1 penalty for newToDivision', () => {
    expect(
      calculateOverall(makeRaw({ providedScore: 4.5, newToDivision: 'New to Majors' })),
    ).toBe(3.5);
    expect(calculateOverall(makeRaw({ providedScore: 4.5, newToDivision: true }))).toBe(3.5);
  });
});

describe('processPlayers', () => {
  it('computes projectedRound using teamCount (not rounds)', () => {
    let seq = 0;
    const raw = [1, 2, 3, 4, 5, 6, 7].map((score, i) =>
      makeRaw({ name: `Player ${i + 1}`, providedScore: score }),
    );

    const processed = processPlayers(raw, {
      teamCount: 3,
      generateId: () => `uuid-${++seq}`,
    });

    // Sorted descending by overall: 7, 6, 5 -> R1; 4, 3, 2 -> R2; 1 -> R3
    expect(processed.map((p) => [p.overall, p.projectedRound])).toEqual([
      [7, 1],
      [6, 1],
      [5, 1],
      [4, 2],
      [3, 2],
      [2, 2],
      [1, 3],
    ]);
  });

  it('preserves existing UUIDs across re-imports by normalized name', () => {
    let seq = 0;
    const existing = [
      { id: 'stable-uuid-1', name: '  Jamie   Chen ' },
      { id: 'dup-1', name: 'Sam Lee' },
      { id: 'dup-2', name: 'Sam Lee' },
    ];

    const processed = processPlayers(
      [
        makeRaw({ name: 'Jamie Chen', providedScore: 5 }),
        makeRaw({ name: 'Sam Lee', providedScore: 4 }),
        makeRaw({ name: 'New Kid', providedScore: 3 }),
      ],
      {
        teamCount: 2,
        existingPlayers: existing,
        generateId: () => `fresh-${++seq}`,
      },
    );

    expect(processed.find((p) => p.name === 'Jamie Chen')?.id).toBe('stable-uuid-1');
    // Ambiguous duplicate existing name receives a fresh unique UUID
    expect(processed.find((p) => p.name === 'Sam Lee')?.id).toMatch(/^fresh-/);
    expect(processed.find((p) => p.name === 'New Kid')?.id).toMatch(/^fresh-/);
  });
});
