import { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, Firestore, setDoc, writeBatch } from 'firebase/firestore';
import { DivisionConfig } from '../../src/v2/core';
import { computeExpireAt, divisionToDoc, playerToDoc } from '../../src/v2/data/convert';
import { Actor } from '../../src/v2/data/draftRepo';
import { buildAaaFixture, MOCK_AAA_ID, MOCK_COACH, MOCK_COMMISSIONER, MOCK_SUPER_ADMIN } from '../../src/v2/state/mock/fixtures';

export const DAY = 86_400_000;
export const NOW = Date.now();
export const COMMISH: Actor = { email: MOCK_COMMISSIONER, isSuperAdmin: false, isCommissioner: true, isCoach: true };
export const BACKUP: Actor = { email: 'backup@example.com', isSuperAdmin: false, isCommissioner: true, isCoach: false };
export const ADMIN: Actor = { email: MOCK_SUPER_ADMIN, isSuperAdmin: true, isCommissioner: false, isCoach: false };
export const COACH: Actor = { email: MOCK_COACH, isSuperAdmin: false, isCommissioner: false, isCoach: true };

/** 4 teams × 17 rounds (68 players incl. twins p-021/p-065), draft in 3 days. */
export function fixture(phase: DivisionConfig['phase'] = 'review') {
  const f = buildAaaFixture({ phase, teamCount: 4, rounds: 17, now: NOW });
  return f;
}

export async function seed(env: RulesTestEnvironment, phase: DivisionConfig['phase'] = 'review'): Promise<void> {
  const f = fixture(phase);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(db, 'config/app'), {
      superAdminEmails: [MOCK_SUPER_ADMIN],
      activeSeasonId: '2027_SPRING',
      seasons: [{ id: '2027_SPRING', year: 2027, type: 'SPRING', label: 'Spring 2027' }],
    });
    await setDoc(doc(db, `divisions/${MOCK_AAA_ID}`), divisionToDoc(f.config));
    const expireAt = computeExpireAt(f.config);
    let batch = writeBatch(db);
    for (const p of f.players) batch.set(doc(db, `divisions/${MOCK_AAA_ID}/players/${p.id}`), playerToDoc(p, expireAt));
    for (const m of [...f.members, { email: BACKUP.email, name: 'Backup', roles: ['commissioner'] as const }]) {
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/members/${m.email}`), { ...m, expireAt });
    }
    await batch.commit();
    batch = writeBatch(db);
    for (const x of f.suggestions) batch.set(doc(db, `divisions/${MOCK_AAA_ID}/roundSuggestions/${x.id}`), { ...x, expireAt });
    for (const p of f.preDraft) {
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/preDraft/${p.slotKey}`), { ...p, expireAt });
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/taken/${p.playerId}`), { playerId: p.playerId, source: 'pre_draft', slotKey: p.slotKey, expireAt });
      batch.set(doc(db, `divisions/${MOCK_AAA_ID}/slots/${p.slotKey}`), { slotKey: p.slotKey, round: p.round, teamId: p.teamId, source: 'pre_draft', expireAt });
    }
    await batch.commit();
  });
}

