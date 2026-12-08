import { DivisionConfig, DivisionId, DivisionStage, DivisionStageKey, SeasonType } from './types';

export const DIVISION_ORDER: readonly DivisionId[] = ['aa', 'aaa', 'majors', 'pony'];

export const DIVISION_LABELS: Readonly<Record<DivisionId, string>> = {
  aa: 'AA',
  aaa: 'AAA',
  majors: 'Majors',
  pony: 'Pony',
};

/** `"2027_SPRING"`. */
export function seasonId(year: number, type: SeasonType): string {
  return `${year}_${type}`;
}

/** `"Spring 2027"`. */
export function seasonLabel(year: number, type: SeasonType): string {
  return `${type === 'SPRING' ? 'Spring' : 'Fall'} ${year}`;
}

/** Division doc ID convention: `"2027_SPRING_aaa"`. */
export function divisionDocId(season: string, division: DivisionId): string {
  return `${season}_${division}`;
}

export const DIVISION_STAGES: readonly DivisionStage[] = [
  { key: 'review', step: 1, label: 'Review' },
  { key: 'board_setup', step: 2, label: 'Board set up' },
  { key: 'open_to_coaches', step: 3, label: 'Open to coaches' },
  { key: 'locked_for_coaches', step: 4, label: 'Locked for coaches' },
  { key: 'draft', step: 5, label: 'Draft' },
];

function stage(key: DivisionStageKey): DivisionStage {
  return DIVISION_STAGES.find((s) => s.key === key)!;
}

/** Whether coaches are locked out of suggestions by time or by "Lock now" (D20). */
export function isCoachLocked(
  config: Pick<DivisionConfig, 'coachLockAt' | 'coachLockedEarly'>,
  now: number,
): boolean {
  return config.coachLockedEarly === true || (typeof config.coachLockAt === 'number' && now >= config.coachLockAt);
}

/**
 * Maps a division to its stage on the 5-step bar (D20):
 * `setup` → Review; `review` closed to coaches → Board set up; open and before the lock →
 * Open to coaches; open and locked → Locked for coaches; `drafting` → Draft.
 */
export function divisionStage(
  config: Pick<DivisionConfig, 'phase' | 'coachesCanView' | 'coachLockAt' | 'coachLockedEarly'>,
  now: number,
): DivisionStage {
  if (config.phase === 'drafting') return stage('draft');
  if (config.phase === 'setup') return stage('review');
  if (!config.coachesCanView) return stage('board_setup');
  return stage(isCoachLocked(config, now) ? 'locked_for_coaches' : 'open_to_coaches');
}
