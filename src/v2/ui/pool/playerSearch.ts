import { classifyPitcherStatus, isNewToDivision, type DayOfWeek, type Rating, type ScoredPlayer } from '../../core';

const DAY_PREFIX_MAP: ReadonlyArray<{ regex: RegExp; day: DayOfWeek }> = [
  { regex: /^mon(?:day)?s?$/, day: 'MON' },
  { regex: /^tue(?:s(?:day)?)?s?$/, day: 'TUE' },
  { regex: /^wed(?:nesday)?s?$/, day: 'WED' },
  { regex: /^thu(?:r(?:s(?:day)?)?)?s?$/, day: 'THU' },
  { regex: /^fri(?:day)?s?$/, day: 'FRI' },
  { regex: /^sat(?:urday)?s?$/, day: 'SAT' },
  { regex: /^sun(?:day)?s?$/, day: 'SUN' },
];

/**
 * Matches the Available Players search bar (D21):
 * - player name substring
 * - `pitcher` / `pitch` (eligible pitcher: not "Cannot Pitch" and rated/pitch-capable)
 * - `catcher` / `catch` (`isCatcher === true`)
 * - `new` (`isNewToDivision`: marked new, or enrolled with no prior evals)
 * - day words (`mon`, `tue`, `wednesday`, …) meaning **free that day** (`!unavailableDays.includes(day)`)
 * Multiple space-separated tokens are ANDed together.
 */
export function matchesPlayerSearch(player: ScoredPlayer, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const words = q.split(/\s+/).filter(Boolean);

  return words.every((word) => {
    if (word.startsWith('pitch')) {
      const kind = classifyPitcherStatus(player.pitcherStatus);
      return kind === 'rated' || (kind !== 'cannot' && (player.speedP !== null || player.strikesP !== null));
    }
    if (word.startsWith('catch')) {
      return player.isCatcher;
    }
    if (word === 'new') {
      return isNewToDivision(player);
    }
    for (const { regex, day } of DAY_PREFIX_MAP) {
      if (regex.test(word)) {
        return !player.unavailableDays.includes(day);
      }
    }
    return player.name.toLowerCase().includes(word);
  });
}

/** Formats the rounded average of two 1–5 ratings for the compact card strip, or `"—"` if unrated. */
export function formatSkillAverage(a: Rating, b: Rating): string {
  const vals = [a, b].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (vals.length === 0) return '—';
  const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length;
  return Number.isInteger(avg) ? String(avg) : avg.toFixed(1).replace(/\.0$/, '');
}
