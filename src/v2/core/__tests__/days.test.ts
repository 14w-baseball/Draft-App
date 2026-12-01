import { describe, expect, it } from 'vitest';
import { formatDays, getPracticeConflicts, parseDays } from '../days';

describe('parseDays', () => {
  it('parses full day names, abbreviations, and mixed punctuation', () => {
    expect(parseDays('Monday')).toEqual(['MON']);
    expect(parseDays('Tuesday / Thursday')).toEqual(['TUE', 'THU']);
    expect(parseDays('Mon, Wed & Fri')).toEqual(['MON', 'WED', 'FRI']);
    expect(parseDays('Tues/Thurs')).toEqual(['TUE', 'THU']);
    expect(parseDays('T/Th')).toEqual(['TUE', 'THU']);
    expect(parseDays('M/W/F')).toEqual(['MON', 'WED', 'FRI']);
  });

  it('deduplicates and returns canonical Monday-Sunday order', () => {
    expect(parseDays('Friday, Monday, Fri')).toEqual(['MON', 'FRI']);
  });

  it('returns empty array for available/none/placeholder strings', () => {
    expect(parseDays('')).toEqual([]);
    expect(parseDays(null)).toEqual([]);
    expect(parseDays('None')).toEqual([]);
    expect(parseDays('Any Day')).toEqual([]);
    expect(parseDays('Full-Time')).toEqual([]);
    expect(parseDays('TBD')).toEqual([]);
    expect(parseDays('N/A')).toEqual([]);
  });
});

describe('getPracticeConflicts', () => {
  it('detects conflicts regardless of original spelling ("Tuesday" vs "Tue")', () => {
    const teamPractice = parseDays('Tuesday');
    const playerUnavailable = parseDays('Tue / Thu');
    expect(getPracticeConflicts(teamPractice, playerUnavailable)).toEqual(['TUE']);
  });

  it('returns empty array when no overlap exists', () => {
    const teamPractice = parseDays('Wednesday');
    const playerUnavailable = parseDays('Mon, Tue');
    expect(getPracticeConflicts(teamPractice, playerUnavailable)).toEqual([]);
  });

  it('formats days concisely', () => {
    expect(formatDays(['TUE', 'THU'])).toBe('Tue / Thu');
    expect(formatDays([])).toBe('Any Day');
  });
});
