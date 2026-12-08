/**
 * The production hooks: Firestore + Firebase Auth behind the same contract as the mock.
 *
 *   const hooks = createFirestoreHooks();
 *   <AppHooksProvider hooks={hooks}>…</AppHooksProvider>
 */
import {
  completeEmailLinkIfPresent,
  isEmailLink,
  loadAppConfig,
  loadRoleChoices,
  sendEmailLink,
  signInWithGoogle,
  signOut,
  stampSignedIn,
  watchAuth,
} from '../../data/authRepo';
import { getFirebase } from '../../data/firebase';
import type { AppHooks } from '../contracts';
import { AuthGateway, createAuthStore } from './authStore';
import { browserConnectivity, createDivisionStore } from './divisionStore';
import { createLeagueStore } from './leagueStore';
import { createStoreHooks } from './storeHooks';

export * from './authStore';
export * from './divisionStore';
export * from './leagueStore';
export * from './storeHooks';

/** The page without the sign-in link's query, so the emailed link returns here. */
function returnUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function firebaseAuthGateway(): AuthGateway {
  const { auth, db } = getFirebase();
  return {
    watch: (cb) => watchAuth(auth, cb),
    hasEmailLink: () => typeof window !== 'undefined' && isEmailLink(auth, window.location.href),
    completeEmailLink: async (emailIfAsked) => {
      const result = await completeEmailLinkIfPresent(auth, window.location.href, emailIfAsked);
      // Drop the one-time link from the address bar once it has been used.
      if (result?.ok) window.history.replaceState(null, '', returnUrl());
      return result;
    },
    signInWithGoogle: () => signInWithGoogle(auth),
    sendEmailLink: (email) => sendEmailLink(auth, email, returnUrl()),
    signOut: () => signOut(auth),
    loadApp: () => loadAppConfig(db),
    loadChoices: (email, app) => loadRoleChoices(db, email, app),
    stampSignedIn: (email, choices) => stampSignedIn(db, email, choices),
  };
}

export function createFirestoreHooks(): AppHooks {
  const { db } = getFirebase();
  const clock = browserConnectivity();
  return createStoreHooks({
    auth: createAuthStore(firebaseAuthGateway()),
    openDivision: (divisionId, viewer) => createDivisionStore(db, divisionId, viewer, clock),
    openLeague: (email) => createLeagueStore(db, email, clock),
  });
}
