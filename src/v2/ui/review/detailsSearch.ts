/**
 * Smart search for Player Details (M). Every word or phrase narrows the list (AND):
 *
 * - Pitching: `pitcher` (can pitch at all), `pitched`, `can pitch` (but did not), `cannot pitch`
 * - `catcher`, `new`, `sibling`, `moved`, `needs scores`, `special needs`
 * - Rounds: `r2`, `round 2` (projected round)
 * - Days: `tue` = free on Tuesday; `not tue` = can't play Tuesday
 * - Scores: `power 5`, `contact 4+`, `speed 3-`; a bare `4+` means any score 4 or more
 * - Anything else matches name, notes, special needs, field position, Game IQ or pitcher status.
 *
 * Pure: the screen passes what it knows about each row (siblings, moved, needs scores).
 */
import { classifyPitcherStatus, isNewToDivision, type DayOfWeek, type Player, type ScoredPlayer } from '../../core';

export interface DetailsSearchContext {
  hasSiblings: boolean;
  moved: boolean;
  needsScores: boolean;
}

type SkillKey = 'powerH' | 'contactH' | 'infieldF' | 'outfieldF' | 'accuracyT' | 'powerT' | 'speedB' | 'aggrB' | 'speedP' | 'strikesP';

/** Search words for each score, as the eval sheet names them. */
export const SKILL_WORDS: Record<string, SkillKey> = {
  power: 'powerH',
  hitting: 'powerH',
  contact: 'contactH',
  infield: 'infieldF',
  outfield: 'outfieldF',
  accuracy: 'accuracyT',
  arm: 'powerT',
  throwing: 'powerT',
  speed: 'speedB',
  running: 'speedB',
  aggr: 'aggrB',
  aggressive: 'aggrB',
  aggressiveness: 'aggrB',
  velo: 'speedP',
  velocity: 'speedP',
  strikes: 'strikesP',
};

const ALL_SKILLS: SkillKey[] = ['powerH', 'contactH', 'infieldF', 'outfieldF', 'accuracyT', 'powerT', 'speedB', 'aggrB', 'speedP', 'strikesP'];

const DAYS: ReadonlyArray<{ regex: RegExp; day: DayOfWeek }> = [
  { regex: /^mon(?:day)?s?$/, day: 'MON' },
  { regex: /^tue(?:s(?:day)?)?s?$/, day: 'TUE' },
  { regex: /^wed(?:nesday)?s?$/, day: 'WED' },
  { regex: /^thu(?:r(?:s(?:day)?)?)?s?$/, day: 'THU' },
  { regex: /^fri(?:day)?s?$/, day: 'FRI' },
  { regex: /^sat(?:urday)?s?$/, day: 'SAT' },
  { regex: /^sun(?:day)?s?$/, day: 'SUN' },
];

type Test = (p: ScoredPlayer, ctx: DetailsSearchContext) => boolean;

const dayOf = (w: string) => DAYS.find((d) => d.regex.test(w))?.day;
const VALUE = /^([1-5])([+-]?)$/;

function compare(value: number | null | undefined, n: number, op: string): boolean {
  if (value === null || value === undefined) return false;
  return op === '+' ? value >= n : op === '-' ? value <= n : value === n;
}

function textOf(p: Player): string {
  return [p.name, p.notes, p.specialNeeds, p.potentialFieldPosition, p.awareness, p.maturity, p.pitcherStatus]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/** Turns the query into tests; each must pass. */
export function parseDetailsSearch(raw: string): Test[] {
  const words = raw
    .toLowerCase()
    .replace(/can['’]t|can not/g, 'cannot')
    .replace(/did not|didn['’]t/g, 'didnot')
    .split(/\s+/)
    .filter(Boolean);
  const tests: Test[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];

    // Two-word phrases first.
    if (w === 'cannot' && next?.startsWith('pitch')) {
      tests.push((p) => classifyPitcherStatus(p.pitcherStatus) === 'cannot');
      i++;
      continue;
    }
    if (w === 'can' && next?.startsWith('pitch')) {
      tests.push((p) => /can pitch/i.test(p.pitcherStatus) && !/cannot|can't/i.test(p.pitcherStatus));
      i++;
      continue;
    }
    if ((w === 'needs' || w === 'need' || w === 'missing') && next?.startsWith('score')) {
      tests.push((_p, ctx) => ctx.needsScores);
      i++;
      continue;
    }
    if (w === 'special' && next?.startsWith('need')) {
      tests.push((p) => Boolean(p.specialNeeds?.trim()));
      i++;
      continue;
    }
    if (w === 'round' && next && /^\d+$/.test(next)) {
      const r = Number(next);
      tests.push((p) => p.fullPoolProjectedRound === r);
      i++;
      continue;
    }
    if (w === 'not' && next && dayOf(next)) {
      const day = dayOf(next)!;
      tests.push((p) => p.unavailableDays.includes(day));
      i++;
      continue;
    }
    if (SKILL_WORDS[w] && next && VALUE.test(next)) {
      const key = SKILL_WORDS[w];
      const [, n, op] = VALUE.exec(next)!;
      tests.push((p) => compare(p[key], Number(n), op));
      i++;
      continue;
    }

    // Single words.
    if (w === 'pitched') {
      tests.push((p) => /pitched/i.test(p.pitcherStatus) && !/didnot|did not/i.test(p.pitcherStatus));
    } else if (w === 'pitcher' || w === 'pitchers' || w === 'pitch') {
      tests.push((p) => {
        const kind = classifyPitcherStatus(p.pitcherStatus);
        return kind === 'rated' || (kind !== 'cannot' && (p.speedP !== null || p.strikesP !== null));
      });
    } else if (w.startsWith('catch')) {
      tests.push((p) => p.isCatcher);
    } else if (w === 'new') {
      tests.push((p) => isNewToDivision(p));
    } else if (w.startsWith('sibling')) {
      tests.push((_p, ctx) => ctx.hasSiblings);
    } else if (w === 'moved') {
      tests.push((_p, ctx) => ctx.moved);
    } else if (w === 'unscored') {
      tests.push((_p, ctx) => ctx.needsScores);
    } else if (/^r\d+$/.test(w)) {
      const r = Number(w.slice(1));
      tests.push((p) => p.fullPoolProjectedRound === r);
    } else if (dayOf(w)) {
      const day = dayOf(w)!;
      tests.push((p) => !p.unavailableDays.includes(day));
    } else if (VALUE.test(w) && /[+-]$/.test(w)) {
      const [, n, op] = VALUE.exec(w)!;
      tests.push((p) => ALL_SKILLS.some((k) => compare(p[k], Number(n), op)));
    } else {
      tests.push((p) => textOf(p).includes(w));
    }
  }
  return tests;
}

export function matchesDetailsSearch(player: ScoredPlayer, query: string, ctx: DetailsSearchContext): boolean {
  return parseDetailsSearch(query).every((t) => t(player, ctx));
}

/** Shown under the "?" next to the search box. */
export const DETAILS_SEARCH_HELP: ReadonlyArray<[string, string]> = [
  ['pitcher · pitched · can pitch · cannot pitch', 'pitching'],
  ['catcher · new · sibling · moved · needs scores · special needs', 'tags'],
  ['r2 · round 2', 'projected round'],
  ['tue · not tue', 'free Tuesday · can’t play Tuesday'],
  ['power 5 · contact 4+ · speed 3- · 4+', 'scores (4+ = any score 4 or more)'],
  ['arm · accuracy · infield · outfield · aggr · velo · strikes', 'other score words'],
  ['anything else', 'name, notes, position, Game IQ'],
];
