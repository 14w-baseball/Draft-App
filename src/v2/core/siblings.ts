/**
 * Sibling check (M). The app finds kids who may be siblings, and the commissioner confirms them.
 *
 * - Same last name, across every uploaded sheet and enrollment.
 * - Same parent email on the enrollment sheet (any last name). The email never leaves the
 *   browser: the parser keeps only a short one-way key (`familyKeyFromEmail` in importParsers), only in memory
 *   while the enrollment is being applied, and it is never written to a player.
 *
 * Kids already in one sibling group, and pairs the commissioner marked "Not related"
 * (`Player.notSiblingOf`), are never suggested again. Only kids in the draft pool are checked.
 * Pure.
 */
import { draftPool, enrollmentNameKey } from './enrollment';
import type { Player } from './types';

export type SiblingReason = 'parent_email' | 'last_name';

export interface SiblingCandidate {
  /** Stable key for the card (sorted member ids). */
  key: string;
  /** Kids who may be siblings, A–Z by first name. Two or more. */
  playerIds: string[];
  /** `parent_email` when any two of them share a parent email on the enrollment sheet. */
  reason: SiblingReason;
}

/** Last name for sibling matching: the last word of the name key ("Smith Jr." → "smith"). */
export function siblingLastNameKey(name: string): string {
  const parts = enrollmentNameKey(name).split(' ').filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

/** True when the commissioner marked the two kids "Not related". */
export function dismissedPair(a: Player, b: Player): boolean {
  return (a.notSiblingOf ?? []).includes(b.id) || (b.notSiblingOf ?? []).includes(a.id);
}

const groupOf = (p: Player) => p.siblingGroupId?.trim() || '';

/**
 * Kids who may be siblings and aren't linked yet. `familyKeysByPlayerId` comes from the
 * enrollment just applied (in memory only); without it, only last names are compared.
 */
export function siblingCandidates(
  players: readonly Player[],
  familyKeysByPlayerId: ReadonlyMap<string, readonly string[]> = new Map(),
): SiblingCandidate[] {
  const pool = draftPool(players);
  const parent = new Map<string, string>(pool.map((p) => [p.id, p.id]));
  const find = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(id, r);
    return r;
  };
  const strongRoots = new Set<string>();
  const edges: Array<[string, string, boolean]> = [];

  const consider = (a: Player, b: Player, strong: boolean) => {
    if (a.id === b.id) return;
    const ga = groupOf(a);
    if (ga && ga === groupOf(b)) return;
    if (dismissedPair(a, b)) return;
    edges.push([a.id, b.id, strong]);
  };

  const byLast = new Map<string, Player[]>();
  const byFamily = new Map<string, Player[]>();
  for (const p of pool) {
    const last = siblingLastNameKey(p.name);
    if (last) byLast.set(last, [...(byLast.get(last) ?? []), p]);
    for (const k of new Set(familyKeysByPlayerId.get(p.id) ?? [])) byFamily.set(k, [...(byFamily.get(k) ?? []), p]);
  }
  const strongPairs = new Set<string>();
  for (const members of byFamily.values()) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        strongPairs.add([members[i].id, members[j].id].sort().join('|'));
        consider(members[i], members[j], true);
      }
    }
  }
  for (const members of byLast.values()) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        if (strongPairs.has([members[i].id, members[j].id].sort().join('|'))) continue;
        consider(members[i], members[j], false);
      }
    }
  }

  for (const [a, b] of edges) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }
  for (const [a, , strong] of edges) if (strong) strongRoots.add(find(a));

  const byRoot = new Map<string, Player[]>();
  const inEdge = new Set(edges.flatMap(([a, b]) => [a, b]));
  for (const p of pool) {
    if (!inEdge.has(p.id)) continue;
    const r = find(p.id);
    byRoot.set(r, [...(byRoot.get(r) ?? []), p]);
  }

  const out: SiblingCandidate[] = [];
  for (const [root, members] of byRoot) {
    if (members.length < 2) continue;
    const ids = members.sort((x, y) => x.name.localeCompare(y.name)).map((m) => m.id);
    out.push({ key: [...ids].sort().join('|'), playerIds: ids, reason: strongRoots.has(root) ? 'parent_email' : 'last_name' });
  }
  const lastOf = (c: SiblingCandidate) => siblingLastNameKey(pool.find((p) => p.id === c.playerIds[0])!.name);
  return out.sort(
    (a, b) => (a.reason === b.reason ? 0 : a.reason === 'parent_email' ? -1 : 1) || lastOf(a).localeCompare(lastOf(b)),
  );
}

/**
 * Players to write when the commissioner links `linkIds` as siblings and leaves `notIds`
 * unticked on the same card: the linked kids share one group (an existing group is kept, and
 * any other group they were in joins it); each unticked kid is marked "Not related" to them.
 */
export function planSiblingLink(
  players: readonly Player[],
  linkIds: readonly string[],
  notIds: readonly string[] = [],
  newGroupId: () => string = () => `sib-${crypto.randomUUID()}`,
): Player[] {
  const byId = new Map(players.map((p) => [p.id, p]));
  const linked = linkIds.map((id) => byId.get(id)).filter((p): p is Player => !!p);
  const changed = new Map<string, Player>();
  let family: Player[] = [];
  if (linked.length >= 2) {
    const groups = [...new Set(linked.map(groupOf).filter(Boolean))].sort();
    const target = groups[0] ?? newGroupId();
    const members = players.filter((p) => linked.includes(p) || (groupOf(p) && groups.includes(groupOf(p))));
    family = members;
    for (const p of members) {
      const notSiblingOf = (p.notSiblingOf ?? []).filter((id) => !members.some((m) => m.id === id));
      const next: Player = { ...p, siblingGroupId: target };
      if (notSiblingOf.length) next.notSiblingOf = notSiblingOf;
      else delete next.notSiblingOf;
      if (groupOf(p) !== target || (p.notSiblingOf?.length ?? 0) !== notSiblingOf.length) changed.set(p.id, next);
    }
  }
  const others = notIds.map((id) => byId.get(id)).filter((p): p is Player => !!p);
  // Unticked kids are not related to anyone in the family they were left out of.
  const against = linked.length >= 2 ? family : [...linked, ...others];
  for (const p of others) {
    const cur = changed.get(p.id) ?? p;
    const add = against.filter((o) => o.id !== p.id && !(cur.notSiblingOf ?? []).includes(o.id)).map((o) => o.id);
    if (add.length) changed.set(p.id, { ...cur, notSiblingOf: [...(cur.notSiblingOf ?? []), ...add] });
  }
  return [...changed.values()];
}

/** Players to write when the commissioner says none of these kids are related. */
export function planNotSiblings(players: readonly Player[], ids: readonly string[]): Player[] {
  return planSiblingLink(players, [], ids);
}
