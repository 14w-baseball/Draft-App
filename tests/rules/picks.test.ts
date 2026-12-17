import { assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, as, clearFirestore, COACH, COMMISH, deletePicks, DIV, PickInput, seed, setupEnv, writePicks } from './helpers';

let env: RulesTestEnvironment;
beforeAll(async () => {
  env = await setupEnv();
});
afterAll(async () => {
  await env.cleanup();
});
beforeEach(async () => {
  await clearFirestore(env);
  await seed(env, { phase: 'drafting' });
});

const pick = (n: number, playerId: string, round = 1, teamId = 't1', linkedToPick?: number): PickInput => ({
  n, round, teamId, playerId, by: COMMISH, ...(linkedToPick !== undefined ? { linkedToPick } : {}),
});

describe('single live picks (SPEC §3)', () => {
  it('a commissioner records pick 1 with its locks; coaches cannot', async () => {
    await assertFails(writePicks(as(env, COACH), [{ ...pick(1, 'p1'), by: COACH }]));
    await assertSucceeds(writePicks(as(env, COMMISH), [pick(1, 'p1')]));
    await assertSucceeds(writePicks(as(env, ADMIN), [{ ...pick(2, 'p2', 1, 't2'), by: ADMIN }]));
  });

  it('denies a pick missing either lock', async () => {
    await assertFails(writePicks(as(env, COMMISH), [pick(1, 'p1')], 'taken'));
    await assertFails(writePicks(as(env, COMMISH), [pick(1, 'p1')], 'slot'));
  });

  it('is sequential and create-only (no gaps, no overwrite, no swap)', async () => {
    const db = as(env, COMMISH);
    await assertFails(writePicks(db, [pick(2, 'p1')])); // no picks/1
    await assertSucceeds(writePicks(db, [pick(1, 'p1')]));
    await assertFails(writePicks(db, [pick(1, 'p2', 1, 't2')])); // overwrite
    await assertFails(updateDoc(doc(db, `divisions/${DIV}/picks/1`), { playerId: 'p2' }));
  });

  it('two commissioners racing for the same pick number: one wins', async () => {
    const a = writePicks(as(env, COMMISH), [pick(1, 'p1')]);
    const b = writePicks(as(env, ADMIN), [{ ...pick(1, 'p2', 1, 't2'), by: ADMIN }]);
    const results = await Promise.allSettled([a, b]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('denies drafting a taken player or into a filled slot', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(writePicks(db, [pick(1, 'p1')]));
    await assertFails(writePicks(db, [pick(2, 'p1', 1, 't2')])); // same player
    await assertFails(writePicks(db, [pick(2, 'p2', 1, 't1')])); // same slot
  });

  it('denies picks outside drafting', async () => {
    await clearFirestore(env);
    await seed(env, { phase: 'review' });
    await assertFails(writePicks(as(env, COMMISH), [pick(1, 'p1')]));
  });

  it('undo deletes only the last pick, with its locks', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(writePicks(db, [pick(1, 'p1')]));
    await assertSucceeds(writePicks(db, [pick(2, 'p2', 1, 't2')]));
    await assertFails(deletePicks(db, [pick(1, 'p1')])); // not the last
    await assertSucceeds(deletePicks(db, [pick(2, 'p2', 1, 't2')]));
    await assertSucceeds(deletePicks(db, [pick(1, 'p1')]));
  });
});

describe('sibling picks: linkedToPick (D9, M)', () => {
  const twins = [pick(1, 'p3', 1, 't1'), pick(2, 'p4', 3, 't1', 1)];
  const triplets = [pick(1, 'p3', 1, 't1'), pick(2, 'p4', 2, 't1', 1), pick(3, 'p5', 4, 't1', 1)];

  it('allows a 2-pick twins batch and a 3-pick triplets batch', async () => {
    await assertSucceeds(writePicks(as(env, COMMISH), twins));
    await clearFirestore(env);
    await seed(env, { phase: 'drafting' });
    await assertSucceeds(writePicks(as(env, COMMISH), triplets));
    const linked = await getDoc(doc(as(env, COMMISH), `divisions/${DIV}/picks/3`));
    expect(linked.data()?.linkedToPick).toBe(1);
  });

  it('allows siblings written right after their trigger, from the sibling card (M)', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(writePicks(db, [twins[0]]));
    await assertSucceeds(writePicks(db, [twins[1]]));
    await env.clearFirestore();
    await seed(env, { phase: 'drafting' });
    await assertSucceeds(writePicks(db, [triplets[0]]));
    await assertSucceeds(writePicks(db, triplets.slice(1)));
    await assertSucceeds(deletePicks(db, triplets));
  });

  it('denies a sibling once another pick follows its trigger', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(writePicks(db, [twins[0], pick(2, 'p1', 1, 't2')]));
    await assertFails(writePicks(db, [pick(3, 'p4', 3, 't1', 1)]));
  });

  it('denies a linked pick on another team, pointing forward, or more than 2 behind', async () => {
    const db = as(env, COMMISH);
    await assertFails(writePicks(db, [pick(1, 'p3'), pick(2, 'p4', 3, 't2', 1)]));
    await assertFails(writePicks(db, [pick(1, 'p3'), pick(2, 'p4', 3, 't1', 2)]));
    await assertFails(
      writePicks(db, [pick(1, 'p3'), pick(2, 'p4', 2, 't1', 1), pick(3, 'p5', 3, 't1', 1), pick(4, 'p6', 4, 't1', 1)]),
    );
  });

  it('denies a non-contiguous run (a linked pick after an unrelated pick)', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(writePicks(db, [pick(1, 'p1')]));
    // picks/3 links to 2, but picks/2 is the trigger only if written now; here 3 links to 1 across pick 2.
    await assertFails(writePicks(db, [pick(2, 'p3', 1, 't2'), pick(3, 'p4', 3, 't1', 1)]));
  });

  it('denies chained links (a linked pick as trigger) and siblings in the same or an earlier round', async () => {
    const db = as(env, COMMISH);
    // 2 → 1, 3 → 2: a chain would bypass the 2-sibling cap.
    await assertFails(writePicks(db, [pick(1, 'p3', 1), pick(2, 'p4', 2, 't1', 1), pick(3, 'p5', 3, 't1', 2)]));
    await assertFails(writePicks(db, [pick(1, 'p3', 2), pick(2, 'p4', 2, 't1', 1)])); // same round
    await assertFails(writePicks(db, [pick(1, 'p3', 3), pick(2, 'p4', 1, 't1', 1)])); // earlier round
  });

  it('worst case: a triplets batch at n > 1 by a super admin (config/app + picks/n-1 reads) creates and undoes', async () => {
    const admin = as(env, ADMIN);
    const asAdmin = (p: PickInput): PickInput => ({ ...p, by: ADMIN });
    await assertSucceeds(writePicks(admin, [asAdmin(pick(1, 'p1', 1, 't2'))]));
    const group = [pick(2, 'p3', 1, 't1'), pick(3, 'p4', 2, 't1', 2), pick(4, 'p5', 4, 't1', 2)].map(asAdmin);
    await assertSucceeds(writePicks(admin, group));
    await assertSucceeds(deletePicks(admin, group));
  });

  it('undoes a sibling group only as a whole', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(writePicks(db, triplets));
    await assertFails(deletePicks(db, [triplets[2]])); // last linked only
    await assertFails(deletePicks(db, [triplets[1], triplets[2]])); // both linked, no trigger
    await assertFails(deletePicks(db, [triplets[0]])); // trigger only
    await assertSucceeds(deletePicks(db, triplets));
  });

  it('undoes a twins group as a whole', async () => {
    const db = as(env, COMMISH);
    await assertSucceeds(writePicks(db, twins));
    await assertFails(deletePicks(db, [twins[1]]));
    await assertSucceeds(deletePicks(db, twins));
  });
});
