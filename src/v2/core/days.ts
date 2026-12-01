import { DayOfWeek } from './types';

export const ALL_DAYS: readonly DayOfWeek[] = [
  'MON',
  'TUE',
  'WED',
  'THU',
  'FRI',
  'SAT',
  'SUN',
] as const;

const DAY_PATTERNS: ReadonlyArray<{ day: DayOfWeek; pattern: RegExp }> = [
  { day: 'MON', pattern: /\b(mon(day)?s?)\b/i },
  { day: 'TUE', pattern: /\b(tue(s(day)?)?s?)\b/i },
  { day: 'WED', pattern: /\b(wed(nesday)?s?)\b/i },
  { day: 'THU', pattern: /\b(thu(r(s(day)?)?)?s?|th)\b/i },
  { day: 'FRI', pattern: /\b(fri(day)?s?)\b/i },
  { day: 'SAT', pattern: /\b(sat(urday)?s?)\b/i },
  { day: 'SUN', pattern: /\b(sun(day)?s?)\b/i },
];

const SHORT_LABELS: Record<DayOfWeek, string> = {
  MON: 'Mon',
  TUE: 'Tue',
  WED: 'Wed',
  THU: 'Thu',
  FRI: 'Fri',
  SAT: 'Sat',
  SUN: 'Sun',
};

/**
 * Parses free-text day strings (e.g., "Monday/Wednesday", "Tues, Thurs", "None", "TBD")
 * into deduplicated, canonically ordered DayOfWeek enums.
 */
export function parseDays(raw: string | null | undefined): DayOfWeek[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed || /^(none|n\/a|na|any|any\s*day|tbd|full[- ]?time|-|—)$/i.test(trimmed)) {
    return [];
  }

  // Handle compact shorthand like "T/Th" or "M/W/F" when separated by slashes/commas/spaces
  const found = new Set<DayOfWeek>();

  for (const { day, pattern } of DAY_PATTERNS) {
    if (pattern.test(trimmed)) {
      found.add(day);
    }
  }

  // Fallback for single-letter tokens like "M/W/F" or "T/Th" only if no full day words matched
  // or alongside "Th"
  const tokens = trimmed
    .split(/[\s,;/&+]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  for (const token of tokens) {
    if (token === 'm') found.add('MON');
    else if (token === 't' || token === 'tu') found.add('TUE');
    else if (token === 'w') found.add('WED');
    else if (token === 'r' || token === 'th') found.add('THU');
    else if (token === 'f') found.add('FRI');
    else if (token === 'sa') found.add('SAT');
    else if (token === 'su') found.add('SUN');
  }

  return ALL_DAYS.filter((d) => found.has(d));
}

/**
 * Returns overlapping days between a team's practice schedule and a player's unavailable days.
 */
export function getPracticeConflicts(
  teamPracticeDays: readonly DayOfWeek[],
  playerUnavailableDays: readonly DayOfWeek[],
): DayOfWeek[] {
  if (teamPracticeDays.length === 0 || playerUnavailableDays.length === 0) {
    return [];
  }
  const unavailableSet = new Set(playerUnavailableDays);
  return teamPracticeDays.filter((day) => unavailableSet.has(day));
}

export function formatDayShort(day: DayOfWeek): string {
  return SHORT_LABELS[day];
}

export function formatDays(days: readonly DayOfWeek[]): string {
  if (days.length === 0) return 'Any Day';
  return days.map(formatDayShort).join(' / ');
}
