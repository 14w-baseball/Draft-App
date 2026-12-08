import { createContext, useContext, type ReactNode } from 'react';
import type { AppHooks } from './contracts';

const AppHooksContext = createContext<AppHooks | null>(null);

/**
 * Supplies the hook implementations at the app root: the in-memory mock for screen work
 * and tests, the Firestore-backed hooks in production. Pass a stable object.
 */
export function AppHooksProvider({ hooks, children }: { hooks: AppHooks; children: ReactNode }) {
  return <AppHooksContext.Provider value={hooks}>{children}</AppHooksContext.Provider>;
}

/** Screens call this, then the hook: `const { useDraft } = useAppHooks(); const draft = useDraft(id);` */
export function useAppHooks(): AppHooks {
  const hooks = useContext(AppHooksContext);
  if (!hooks) throw new Error('useAppHooks() needs an <AppHooksProvider> above it.');
  return hooks;
}
