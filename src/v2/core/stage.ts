import { DivisionConfig, DivisionId, DivisionStage, DivisionStageKey, ScoredPlayer, SeasonType, SetupStep } from './types';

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
  { key: 'teams_setup', step: 1, label: 'Teams & coaches set up', short: 'Teams' },
  { key: 'player_setup', step: 2, label: 'Player details set up', short: 'Players' },
  { key: 'board_setup', step: 3, label: 'Draft board set up', short: 'Board' },
  { key: 'open_to_coaches', step: 4, label: 'Open to coaches', short: 'Open' },
  { key: 'locked_for_coaches', step: 5, label: 'Locked for coaches', short: 'Locked' },
  { key: 'draft', step: 6, label: 'Draft', short: 'Draft' },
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

/** Teams & coaches is done when there are at least 2 teams and every team has a coach (M). */
export function teamsReady(config: Pick<DivisionConfig, 'teams'>): boolean {
  return config.teams.length >= 2 && config.teams.every((t) => t.coaches.length > 0);
}

/** What Player details still needs before the board can be set up. */
export interface PlayerSetupGaps {
  players: number;
  unscored: number;
  needsPitching: number;
}

export function playerSetupGaps(pool: readonly Pick<ScoredPlayer, 'rawOverall' | 'needsPitchingEval'>[]): PlayerSetupGaps {
  return {
    players: pool.length,
    unscored: pool.filter((p) => p.rawOverall === null).length,
    needsPitching: pool.filter((p) => p.needsPitchingEval).length,
  };
}

/** Player details is done when there are players and every one is scored (and has pitching, where needed). */
export function playersReady(gaps: PlayerSetupGaps): boolean {
  return gaps.players > 0 && gaps.unscored === 0 && gaps.needsPitching === 0;
}

type SetupPool = readonly Pick<ScoredPlayer, 'rawOverall' | 'needsPitchingEval'>[];

/** The set-up stage the commissioner has moved to with Next; older divisions: 1 in setup, 3 in review. */
export function confirmedSetupStep(config: Pick<DivisionConfig, 'phase' | 'setupStep'>): SetupStep {
  if (config.setupStep === 1 || config.setupStep === 2 || config.setupStep === 3) return config.setupStep;
  return config.phase === 'review' ? 3 : 1;
}

/** Whether a set-up stage's work is done (its ✓ turns green); stage 3 has no data check. */
export function setupStepDone(step: SetupStep, config: Pick<DivisionConfig, 'teams'>, pool: SetupPool): boolean {
  if (step === 1) return teamsReady(config);
  if (step === 2) return playersReady(playerSetupGaps(pool));
  return false;
}

/** Why Next to `step` is refused, or null. Going back is always allowed. */
export function setupStepBlocker(
  step: SetupStep,
  config: Pick<DivisionConfig, 'phase' | 'setupStep' | 'teams'>,
  pool: SetupPool,
): string | null {
  const current = confirmedSetupStep(config);
  if (step <= current) return null;
  if (step > current + 1) return 'Finish the stages in order.';
  if (step === 2 && !teamsReady(config)) return 'Every team needs at least one coach first (and at least 2 teams).';
  // Missing scores don't block: the tracker lists them and the commissioner may continue anyway (M).
  if (step === 3 && pool.length === 0) return 'Upload the players first.';
  return null;
}

/**
 * Maps a division to its stage on the 6-step tracker (M).
 * Live (or stopped with live picks) → Draft. Opened to coaches → Open / Locked by the lock time.
 * Before that, the set-up stage the commissioner moved to with Next (stays put until they do).
 */
export function divisionStage(
  config: Pick<DivisionConfig, 'phase' | 'coachesCanView' | 'coachLockAt' | 'coachLockedEarly' | 'setupStep'>,
  now: number,
  setup: { hasLivePicks: boolean },
): DivisionStage {
  if (config.phase === 'drafting' || setup.hasLivePicks) return stage('draft');
  if (config.phase === 'review' && config.coachesCanView) {
    return stage(isCoachLocked(config, now) ? 'locked_for_coaches' : 'open_to_coaches');
  }
  const step = confirmedSetupStep(config);
  return stage(step === 1 ? 'teams_setup' : step === 2 ? 'player_setup' : 'board_setup');
}
