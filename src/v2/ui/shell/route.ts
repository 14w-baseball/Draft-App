/**
 * Where the app shell is, kept in the URL hash so a refresh (or a dropped connection on draft
 * night) comes back to the same screen. Pure, so it is unit-tested without a browser.
 *
 *   #/hq                         League HQ
 *   #/d/<divisionId>/<tab>       a division: teams | players | board
 */
export type DivisionTab = 'teams' | 'players' | 'board';
export type Route = { screen: 'hq' } | { screen: 'division'; divisionId: string; tab: DivisionTab | null };

const TABS: readonly DivisionTab[] = ['teams', 'players', 'board'];

export function parseRoute(hash: string): Route | null {
  let parts: string[];
  try {
    parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null; // a malformed %-escape: treat as no route rather than crash on mount
  }
  if (parts[0] === 'hq') return { screen: 'hq' };
  if (parts[0] === 'd' && parts[1]) {
    const tab = TABS.includes(parts[2] as DivisionTab) ? (parts[2] as DivisionTab) : null;
    return { screen: 'division', divisionId: parts[1], tab };
  }
  return null;
}

export function formatRoute(route: Route): string {
  if (route.screen === 'hq') return '#/hq';
  const base = `#/d/${encodeURIComponent(route.divisionId)}`;
  return route.tab ? `${base}/${route.tab}` : base;
}

/** The tab a division opens on when none was chosen: whatever the current stage needs. */
export function defaultTab(phase: string | undefined, canManage: boolean): DivisionTab {
  if (phase === 'drafting' || phase === 'complete') return 'board';
  if (phase === 'setup' && canManage) return 'teams';
  return 'players';
}

/** Tabs this viewer may open. Teams & coaches is for commissioners and league admins only. */
export function visibleTabs(canManage: boolean): DivisionTab[] {
  return canManage ? ['teams', 'players', 'board'] : ['players', 'board'];
}
