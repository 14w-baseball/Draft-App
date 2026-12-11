import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, Firestore, setDoc, Timestamp, writeBatch } from 'firebase/firestore';

export const DIV = '2027_SPRING_aaa';
export const ADMIN = 'admin@example.com';
/** Commissioner who also coaches t1 (D16). */
export const COMMISH = 'commish@example.com';
export const COACH = 'coach@example.com';
export const EVALUATOR = 'eval@example.com';
export const STRANGER = 'stranger@example.com';

const DAY = 24 * 60 * 60 * 1000;

/** Two years out: a valid `expireAt` (D15). */
export const futureExpire = () => Timestamp.fromMillis(Date.now() + 730 * DAY);
export const ts = (msFromNow: number) => Timestamp.fromMillis(Date.now() + msFromNow);

export async function setupEnv(): Promise<RulesTestEnvironment> {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  return initializeTestEnvironment({
    projectId: 'demo-draft-app',
    firestore: { rules: readFileSync('firestore.v2.rules', 'utf8'), host, port: Number(port) },
  });
}

/**
 * Clears the emulator database, retrying transient stream-teardown errors (HTTP 499 CANCELLED /
 * 500 "Stream is already completed") while the emulator finishes closing listeners from a prior test.
 */
export async function clearFirestore(env: RulesTestEnvironment): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await env.clearFirestore();
      return;
    } catch (e) {
      if (attempt === 5) throw e;
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
}

/** A verified signed-in user (or unverified when `verified` is false). */
export function as(env: RulesTestEnvironment, email: string, verified = true): Firestore {
  return env.authenticatedContext(email, { email, email_verified: verified }).firestore() as unknown as Firestore;
}

export interface SeedOptions {
  phase?: 'setup' | 'review' | 'drafting';
  coachesCanView?: boolean;
  /** ms from now; the lock is 24h before. */
  draftInMs?: number;
  coachLockedEarly?: boolean;
  livePicks?: boolean;
}

export function divisionData(o: SeedOptions = {}) {
  const draftAt = ts(o.draftInMs ?? 3 * DAY);
  return {
    id: DIV,
    seasonYear: 2027,
    seasonType: 'SPRING',
    division: 'aaa',
    teams: [
      { id: 't1', slotIndex: 1, practiceDay: 'MON', coaches: [] },
      { id: 't2', slotIndex: 2, practiceDay: 'TUE', coaches: [] },
    ],
    rounds: 4,
    phase: o.phase ?? 'review',
    coachesCanView: o.coachesCanView ?? true,
    draftAt,
    coachLockAt: Timestamp.fromMillis(draftAt.toMillis() - DAY),
    coachLockedEarly: o.coachLockedEarly ?? false,
    tradesOpen: false,
    tieBreakSeed: 'seed',
    expireAt: futureExpire(),
  };
}

export function player(id: string, extra: Record<string, unknown> = {}) {
  return { id, name: `Player ${id}`, notes: '', powerH: 3, expireAt: futureExpire(), ...extra };
}

/** Seeds config, one AAA division, members and six players (p3–p5 are triplets). */
export async function seed(env: RulesTestEnvironment, o: SeedOptions = {}): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(db, 'config/app'), { superAdminEmails: [ADMIN], activeSeasonId: '2027_SPRING' });
    await setDoc(doc(db, `divisions/${DIV}`), divisionData(o));
    const members = [
      { email: COMMISH, name: 'Commish', roles: ['commissioner', 'coach'], teamId: 't1' },
      { email: COACH, name: 'Coach', roles: ['coach'], teamId: 't2' },
      { email: EVALUATOR, name: 'Eval', roles: ['evaluator'] },
    ];
    for (const m of members) await setDoc(doc(db, `divisions/${DIV}/members/${m.email}`), { ...m, expireAt: futureExpire() });
    for (const id of ['p1', 'p2', 'p6']) await setDoc(doc(db, `divisions/${DIV}/players/${id}`), player(id));
    for (const id of ['p3', 'p4', 'p5']) {
      await setDoc(doc(db, `divisions/${DIV}/players/${id}`), player(id, { siblingGroupId: 'fam' }));
    }
    if (o.livePicks) {
      // A recorded live pick (e.g. before an emergency stop).
      await writePicksUnchecked(db, [{ n: 1, round: 1, teamId: 't1', playerId: 'p1', by: COMMISH }]);
    }
  });
}

export interface PickInput {
  n: number;
  round: number;
  teamId: string;
  playerId: string;
  by: string;
  linkedToPick?: number;
}

function pickDocs(p: PickInput) {
  const slotKey = `${p.round}-${p.teamId}`;
  const pick: Record<string, unknown> = {
    n: p.n,
    round: p.round,
    teamId: p.teamId,
    playerId: p.playerId,
    by: p.by,
    at: Date.now(),
    expireAt: futureExpire(),
  };
  if (p.linkedToPick !== undefined) pick.linkedToPick = p.linkedToPick;
  return {
    pick: [`divisions/${DIV}/picks/${p.n}`, pick] as const,
    taken: [`divisions/${DIV}/taken/${p.playerId}`, { playerId: p.playerId, source: 'live', pickNumber: p.n, slotKey, expireAt: futureExpire() }] as const,
    slot: [`divisions/${DIV}/slots/${slotKey}`, { slotKey, round: p.round, teamId: p.teamId, source: 'live', pickNumber: p.n, expireAt: futureExpire() }] as const,
  };
}

/** Writes picks with their taken/slots locks in one batch (what `makePick` does). */
export function writePicks(db: Firestore, picks: PickInput[], omit: 'taken' | 'slot' | null = null) {
  const batch = writeBatch(db);
  for (const p of picks) {
    const d = pickDocs(p);
    batch.set(doc(db, d.pick[0]), d.pick[1]);
    if (omit !== 'taken') batch.set(doc(db, d.taken[0]), d.taken[1]);
    if (omit !== 'slot') batch.set(doc(db, d.slot[0]), d.slot[1]);
  }
  return batch.commit();
}

async function writePicksUnchecked(db: Firestore, picks: PickInput[]) {
  await writePicks(db, picks);
}

/** Deletes picks with their locks in one batch (what `undoLastPick` does). */
export function deletePicks(db: Firestore, picks: PickInput[]) {
  const batch = writeBatch(db);
  for (const p of picks) {
    const d = pickDocs(p);
    batch.delete(doc(db, d.pick[0]));
    batch.delete(doc(db, d.taken[0]));
    batch.delete(doc(db, d.slot[0]));
  }
  return batch.commit();
}
