/**
 * App, Auth and Firestore set-up. The only place the Firebase app is initialised.
 * Reads the project from `firebase-applet-config.json` (written by AI Studio), so moving
 * to a new AI Studio project needs no code change.
 */
import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  Firestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../../firebase-applet-config.json';

export interface FirebaseHandles {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}

let handles: FirebaseHandles | null = null;

const viteEnv = (): Record<string, string | undefined> =>
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

/** `VITE_USE_EMULATORS=true` points the app at local emulators (Auth 9099, Firestore 8080). */
function useEmulators(): boolean {
  return viteEnv().VITE_USE_EMULATORS === 'true';
}

/**
 * The Firestore database: `VITE_FIRESTORE_DATABASE_ID`, else `draft-dev`. v2 never falls back
 * to v1's AI Studio database (in firebase-applet-config.json): v2 code must not write there.
 * The production build sets `draft-prod` (deploy-prod.yml).
 */
export function firestoreDatabaseId(): string {
  return viteEnv().VITE_FIRESTORE_DATABASE_ID || 'draft-dev';
}

/** True on the production database: test-only tools (e.g. "Load test roster") are hidden. */
export function isProductionDatabase(): boolean {
  return firestoreDatabaseId() === 'draft-prod';
}

/** Lazily creates the app with an offline-capable Firestore cache (IndexedDB, multi-tab). */
export function getFirebase(): FirebaseHandles {
  if (handles) return handles;
  const app = getApps().find((a) => a.name === 'v2') ?? initializeApp(firebaseConfig, 'v2');
  const db = initializeFirestore(
    app,
    { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
    firestoreDatabaseId(),
  );
  const auth = getAuth(app);
  if (useEmulators()) {
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  handles = { app, auth, db };
  return handles;
}

/** The Firestore handle type, for layers above `data/` (which may not import Firebase). */
export type Db = Firestore;
