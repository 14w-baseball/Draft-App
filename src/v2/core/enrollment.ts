/**
 * Season enrollment (M, PR C). The commissioner uploads the season's enrollment export on
 * Player Details; each enrolled kid is matched to the eval players by name.
 *
 * - Matched: the eval player is marked enrolled and takes Can't play and Special needs from
 *   enrollment (enrollment owns those two; evals own the ratings).
 * - Enrolled with no eval player: added as a new, unscored player ("New to <division>").
 * - Eval players nobody enrolled: kept, marked not enrolled, and left out of the draft pool.
 *   Their data stays, so a later enrollment upload that lists them brings them back.
 * - A new enrolled kid whose name is close to a hidden eval player is a name check for the
 *   commissioner ("Jon Smith" vs "Jonathan Smith").
 *
 * Until an enrollment is uploaded (no player has `enrolled` set), every player is in the pool.
 * Pure.
 */
import type { EnrollmentRecord } from './importParsers';
import type { DivisionId, Player } from './types';

/** `scoreSource` of a player added from enrollment (no evals yet). */
export const ENROLLMENT_SOURCE = 'enrollment';

/** True once an enrollment has been uploaded for this division. */
export function enrollmentLoaded(players: readonly Player[]): boolean {
  return players.some((p) => typeof p.enrolled === 'boolean');
}

/** The players in the draft: everyone until enrollment is uploaded, then only enrolled players. */
export function draftPool<P extends Player>(players: readonly P[]): P[] {
  return enrollmentLoaded(players) ? players.filter((p) => p.enrolled === true) : [...players];
}

const SKILL_FIELDS = [
  'powerH', 'contactH', 'infieldF', 'outfieldF', 'accuracyT', 'powerT', 'speedB', 'aggrB', 'speedP', 'strikesP',
] as const satisfies readonly (keyof Player)[];

/** No skill rated at all (an enrollment-added kid nobody has scored yet). */
export function hasNoRatings(player: Player): boolean {
  return SKILL_FIELDS.every((k) => player[k] === null || player[k] === undefined);
}

/** New to the division: enrolled, with no prior-season evals (or marked new by an eval sheet). */
export function isNewToDivision(player: Player): boolean {
  return player.newToDivision || (player.enrolled === true && player.scoreSource === ENROLLMENT_SOURCE);
}

/** Lowercase, no punctuation or suffixes (Jr, Sr, II, III), single spaces. */
export function enrollmentNameKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.'’`,-]/g, ' ')
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * How alike two names are for a name check; `null` when not alike. Lower is closer.
 * Alike: same last name and the first names share a start ("Jon"/"Jonathan", "Will"/"William"),
 * or the whole names are 1–2 typos apart ("Aidan"/"Aiden", "Mcdonald"/"Macdonald").
 */
export function nameCloseness(a: string, b: string): number | null {
  const ka = enrollmentNameKey(a);
  const kb = enrollmentNameKey(b);
  if (!ka || !kb) return null;
  if (ka === kb) return 0;
  const pa = ka.split(' ');
  const pb = kb.split(' ');
  const lastA = pa[pa.length - 1];
  const lastB = pb[pb.length - 1];
  const firstA = pa[0];
  const firstB = pb[0];
  if (pa.length > 1 && pb.length > 1 && lastA === lastB) {
    const short = firstA.length <= firstB.length ? firstA : firstB;
    const long = short === firstA ? firstB : firstA;
    if (short.length >= 2 && long.startsWith(short.slice(0, 3))) return 1;
  }
  const d = editDistance(ka, kb);
  const limit = Math.min(ka.length, kb.length) >= 8 ? 2 : 1;
  return d <= limit ? 1 + d : null;
}

export interface NameCheck {
  /** Enrolled, no evals. */
  enrolled: Player;
  /** Has evals, not enrolled. */
  evaluated: Player;
}

/**
 * Open name checks: each enrolled kid without evals paired with the closest hidden eval
 * player, unless the commissioner already said they're different (`notSameAs`). Each eval
 * player is offered to one enrolled kid only (the closest).
 */
export function nameChecks(players: readonly Player[]): NameCheck[] {
  if (!enrollmentLoaded(players)) return [];
  const hidden = players.filter((p) => p.enrolled !== true && p.scoreSource !== ENROLLMENT_SOURCE);
  // Only kids still without any score: "Same player" replaces ratings, so it must never
  // overwrite tryout scores a commissioner entered by hand.
  const fresh = players.filter((p) => p.enrolled === true && p.scoreSource === ENROLLMENT_SOURCE && hasNoRatings(p));
  const candidates: Array<{ enrolled: Player; evaluated: Player; score: number }> = [];
  for (const e of fresh) {
    for (const h of hidden) {
      if (e.notSameAs?.includes(h.id)) continue;
      const score = nameCloseness(e.name, h.name);
      if (score !== null) candidates.push({ enrolled: e, evaluated: h, score });
    }
  }
  candidates.sort(
    (x, y) =>
      x.score - y.score ||
      x.enrolled.name.localeCompare(y.enrolled.name) ||
      x.enrolled.id.localeCompare(y.enrolled.id) ||
      x.evaluated.name.localeCompare(y.evaluated.name) ||
      x.evaluated.id.localeCompare(y.evaluated.id),
  );
  const usedE = new Set<string>();
  const usedH = new Set<string>();
  const out: NameCheck[] = [];
  for (const c of candidates) {
    if (usedE.has(c.enrolled.id) || usedH.has(c.evaluated.id)) continue;
    usedE.add(c.enrolled.id);
    usedH.add(c.evaluated.id);
    out.push({ enrolled: c.enrolled, evaluated: c.evaluated });
  }
  return out;
}

/** The player that results from "Same player": the eval player, with the enrollment's name and details. */
export function mergeNameCheck(check: NameCheck): Player {
  const { enrolled, evaluated } = check;
  const merged: Player = {
    ...evaluated,
    name: enrolled.name,
    enrolled: true,
    unavailableDays: enrolled.unavailableDays,
    availabilityRaw: enrolled.availabilityRaw,
    specialNeeds: enrolled.specialNeeds,
  };
  delete merged.notSameAs;
  return merged;
}

export interface EnrollmentPlan {
  /** Players to write (`importPlayers`): changed ones only. */
  players: Player[];
  /** Enrolled kids in this division. */
  enrolled: number;
  /** Enrolled kids matched to a player already here (with or without evals). */
  matched: number;
  /** Enrolled kids added as new players (no evals). */
  added: number;
  /** Players here that this enrollment doesn't list: hidden from the draft, data kept. */
  notEnrolled: Player[];
  /** Enrollment rows for other divisions (not imported here). */
  otherDivisions: number;
  /** Parent-email keys per player id, for Check siblings. In memory only; never stored. */
  familyKeysByPlayerId: Map<string, string[]>;
}

export interface PlanEnrollmentOptions {
  generateId?: () => string;
}

/**
 * Applies a parsed enrollment (`parseEnrollmentCsv`) to the division's players. Re-uploading
 * an updated enrollment is safe: matches are by name, so nobody is duplicated, and kids who
 * dropped out are hidden rather than deleted.
 */
export function planEnrollment(
  existing: readonly Player[],
  records: readonly EnrollmentRecord[],
  division: DivisionId,
  options: PlanEnrollmentOptions = {},
): EnrollmentPlan {
  const generateId = options.generateId ?? (() => crypto.randomUUID());
  const mine = records.filter((r) => r.division === division);

  // Unmatched players by name key; enrolled ones first, then players with evals.
  const rankForMatch = (p: Player) => (p.enrolled === true ? 0 : p.scoreSource !== ENROLLMENT_SOURCE ? 1 : 2);
  const byKey = new Map<string, Player[]>();
  for (const p of [...existing].sort((a, b) => rankForMatch(a) - rankForMatch(b))) {
    const key = enrollmentNameKey(p.name);
    byKey.set(key, [...(byKey.get(key) ?? []), p]);
  }

  const out: Player[] = [];
  const matchedIds = new Set<string>();
  let matched = 0;
  let added = 0;
  const usedIds = new Set(existing.map((p) => p.id));
  const familyKeysByPlayerId = new Map<string, string[]>();
  const keepFamily = (id: string, r: EnrollmentRecord) => {
    if (r.familyKeys?.length) familyKeysByPlayerId.set(id, [...r.familyKeys]);
  };

  for (const r of mine) {
    const key = enrollmentNameKey(r.name);
    const list = byKey.get(key) ?? [];
    const hit = list.find((p) => !matchedIds.has(p.id));
    const details = {
      enrolled: true as const,
      unavailableDays: [...r.unavailableDays],
      availabilityRaw: r.availabilityRaw,
      specialNeeds: r.specialNeeds,
    };
    if (hit) {
      matchedIds.add(hit.id);
      matched++;
      keepFamily(hit.id, r);
      const next: Player = { ...hit, ...details };
      if (!samePlayer(hit, next)) out.push(next);
      continue;
    }
    let id = generateId();
    while (usedIds.has(id)) id = generateId();
    usedIds.add(id);
    added++;
    keepFamily(id, r);
    out.push({
      id,
      name: r.name.trim(),
      ...details,
      powerH: null,
      contactH: null,
      infieldF: null,
      outfieldF: null,
      accuracyT: null,
      powerT: null,
      speedB: null,
      aggrB: null,
      pitcherStatus: '',
      speedP: null,
      strikesP: null,
      isCatcher: false,
      newToDivision: false,
      potentialFieldPosition: '',
      potentialDraftPick: '',
      notes: '',
      scoreSource: ENROLLMENT_SOURCE,
    });
  }

  const notEnrolled: Player[] = [];
  for (const p of existing) {
    if (matchedIds.has(p.id)) continue;
    notEnrolled.push(p);
    if (p.enrolled !== false) out.push({ ...p, enrolled: false });
  }

  return {
    players: out,
    enrolled: mine.length,
    matched,
    added,
    notEnrolled,
    otherDivisions: records.length - mine.length,
    familyKeysByPlayerId,
  };
}

function samePlayer(a: Player, b: Player): boolean {
  return (
    a.enrolled === b.enrolled &&
    a.availabilityRaw === b.availabilityRaw &&
    a.specialNeeds === b.specialNeeds &&
    a.unavailableDays.join(',') === b.unavailableDays.join(',')
  );
}
