/**
 * Prior-season evaluations (S5). A division can import several seasons of eval sheets; for
 * each player the most recent season's ratings count, and older seasons only fill in players
 * the newer ones don't have. Import order never matters. Pure.
 */
import { seasonId as makeSeasonId, seasonLabel } from './stage';
import type { Player, SeasonType } from './types';

/** The eval fields a season's sheet owns. Everything else (notes, adjustments, availability…) stays. */
const EVAL_FIELDS = [
  'powerH', 'contactH', 'infieldF', 'outfieldF', 'accuracyT', 'powerT', 'speedB', 'aggrB',
  'pitcherStatus', 'speedP', 'strikesP', 'isCatcher', 'awareness', 'maturity',
] as const satisfies readonly (keyof Player)[];

export interface EvalSeasonOption {
  id: string;
  label: string;
  /** This season's pre-season evals. Kids scored only here are new to the division (D3). */
  preSeason?: boolean;
}

/** Chronological order of a season id like "2026_SPRING" (Spring before Fall); NaN if malformed. */
export function seasonOrder(id: string): number {
  const m = /^(\d{4})_(SPRING|FALL)$/.exec(id);
  return m ? Number(m[1]) * 2 + (m[2] === 'FALL' ? 1 : 0) : Number.NaN;
}

/** The `count` seasons before `current`, newest first: the choices for "which season is this sheet?". */
export function priorSeasons(currentYear: number, currentType: SeasonType, count = 4): EvalSeasonOption[] {
  const out: EvalSeasonOption[] = [];
  let order = currentYear * 2 + (currentType === 'FALL' ? 1 : 0);
  for (let i = 0; i < count; i++) {
    order -= 1;
    const year = Math.floor(order / 2);
    const type: SeasonType = order % 2 === 1 ? 'FALL' : 'SPRING';
    out.push({ id: makeSeasonId(year, type), label: seasonLabel(year, type) });
  }
  return out;
}

export interface SeasonEvalMerge {
  /** Players to write (new, or existing with this season's ratings applied). */
  players: Player[];
  added: number;
  /** Existing players whose ratings now come from this season. */
  updated: number;
  /** In this sheet, but a newer season's ratings are already loaded, so left as they are. */
  keptNewer: number;
}

/**
 * Applies one season's parsed sheet to the division's players. `incoming` comes from
 * `parsePriorEvalSheet` with `existingPlayers` set, so a returning player keeps their ID.
 */
/**
 * The three eval sheets a season's player list is built from (M): this season's pre-season
 * evals (newest, so they win), then the two seasons before it, post-season.
 */
export function evalSheetSlots(currentYear: number, currentType: SeasonType): EvalSeasonOption[] {
  return [
    { id: makeSeasonId(currentYear, currentType), label: `${seasonLabel(currentYear, currentType)} – pre-season`, preSeason: true },
    ...priorSeasons(currentYear, currentType, 2).map((s) => ({ ...s, label: `${s.label} – post-season`, preSeason: false })),
  ];
}

/** Short source tag for a player's evals: "Pre '27" for this season, else "Fall '26" / "Spr '26". */
export function evalSourceShort(evalSeasonId: string, currentSeasonId: string): string {
  const m = /^(\d{4})_(SPRING|FALL)$/.exec(evalSeasonId);
  if (!m) return evalSeasonId;
  const yy = `'${m[1].slice(2)}`;
  if (evalSeasonId === currentSeasonId) return `Pre ${yy}`;
  return `${m[2] === 'FALL' ? 'Fall' : 'Spr'} ${yy}`;
}

export function mergeSeasonEvals(
  existing: readonly Player[],
  incoming: readonly Player[],
  season: EvalSeasonOption,
): SeasonEvalMerge {
  const order = seasonOrder(season.id);
  const byId = new Map(existing.map((p) => [p.id, p]));
  const scoreSource = `${season.label} evals`;
  const out: Player[] = [];
  let added = 0;
  let updated = 0;
  let keptNewer = 0;

  // Sibling groups are minted per import. If a group in this sheet already has a member
  // with a stored group, the whole group joins that stored group.
  const groupRemap = new Map<string, string>();
  for (const p of incoming) {
    const stored = byId.get(p.id)?.siblingGroupId;
    if (p.siblingGroupId && stored && !groupRemap.has(p.siblingGroupId)) groupRemap.set(p.siblingGroupId, stored);
  }
  const groupFor = (p: Player) => (p.siblingGroupId ? groupRemap.get(p.siblingGroupId) ?? p.siblingGroupId : undefined);

  for (const p of incoming) {
    const prev = byId.get(p.id);
    if (!prev) {
      added++;
      const newToDivision = season.preSeason === undefined ? p.newToDivision : season.preSeason;
      out.push(clean({ ...p, newToDivision, siblingGroupId: groupFor(p), scoreSource, evalSeasonId: season.id }));
      continue;
    }
    const prevOrder = prev.evalSeasonId ? seasonOrder(prev.evalSeasonId) : Number.NEGATIVE_INFINITY;
    if (prevOrder > order) {
      keptNewer++;
      const kept: Player = { ...prev };
      // On a post-season sheet means returning, even when newer pre-season scores are already loaded.
      if (season.preSeason === false && prev.newToDivision) kept.newToDivision = false;
      // Newer scores stay, but a sibling group this sheet marks still applies.
      if (!prev.siblingGroupId && groupFor(p)) kept.siblingGroupId = groupFor(p);
      if (kept.newToDivision !== prev.newToDivision || kept.siblingGroupId !== prev.siblingGroupId) out.push(clean(kept));
      continue;
    }
    updated++;
    const next: Player = { ...prev, scoreSource, evalSeasonId: season.id };
    // New to the division (D3), whatever order the sheets and enrollment are uploaded in:
    // scored only on this season's pre-season sheet → new; on any post-season sheet → returning.
    if (season.preSeason === false) next.newToDivision = false;
    else if (season.preSeason === true && !prev.evalSeasonId) next.newToDivision = true;
    for (const k of EVAL_FIELDS) (next as unknown as Record<string, unknown>)[k] = p[k];
    next.siblingGroupId = prev.siblingGroupId ?? groupFor(p);
    out.push(clean(next));
  }
  return { players: out, added, updated, keptNewer };
}

function clean(p: Player): Player {
  const o = { ...p } as Record<string, unknown>;
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o as unknown as Player;
}
