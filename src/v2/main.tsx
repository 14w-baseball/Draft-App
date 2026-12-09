/**
 * v2 entry point (served at /v2.html until cutover, S6). Picks the hook implementation:
 * - default: Firestore + Firebase Auth on `VITE_FIRESTORE_DATABASE_ID` (else `draft-dev`);
 * - `?mock=admin|commissioner|coach`: the in-memory mock with the synthetic AAA division, for
 *   clicking through screens with no Firebase at all.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { isProductionDatabase } from './data/firebase';
import { readSpreadsheetFile } from './data/spreadsheetReader';
import {
  AppHooksProvider,
  buildAaaFixture,
  createMockBackend,
  createMockHooks,
  MOCK_COACH,
  MOCK_COMMISSIONER,
  MOCK_SUPER_ADMIN,
  type AppHooks,
} from './state';
import { createFirestoreHooks } from './state/firestore';
import { AppShell } from './ui/shell/AppShell';

const MOCK_USERS: Record<string, string> = {
  admin: MOCK_SUPER_ADMIN,
  commissioner: MOCK_COMMISSIONER,
  coach: MOCK_COACH,
};

function pickHooks(): { hooks: AppHooks; testTools: boolean } {
  const mock = new URLSearchParams(window.location.search).get('mock');
  if (mock !== null) {
    const backend = createMockBackend({ divisions: [buildAaaFixture({ now: Date.now() })], signedInAs: MOCK_USERS[mock] ?? MOCK_SUPER_ADMIN });
    return { hooks: createMockHooks(backend), testTools: false };
  }
  return { hooks: createFirestoreHooks(), testTools: !isProductionDatabase() };
}

const { hooks, testTools } = pickHooks();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppHooksProvider hooks={hooks}>
      <AppShell testTools={testTools} readSpreadsheet={async (file) => (await readSpreadsheetFile(file)).rows} />
    </AppHooksProvider>
  </StrictMode>,
);
