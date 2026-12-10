import { useEffect, useState, type CSSProperties } from 'react';
import type { RoleChoice } from '../../state';
import { useAppHooks } from '../../state';
import { AuthGate } from '../auth/AuthGate';
import { LiveDraftScreen } from '../board/LiveDraftScreen';
import { LeagueHQScreen } from '../hq/LeagueHQScreen';
import { PlayerDetailsScreen, type ReadSpreadsheet } from '../review/PlayerDetailsScreen';
import { TeamsSetupScreen } from '../setup/TeamsSetupScreen';
import { TabRowSlotContext } from '../shared/tabRowSlot';
import { BRAND } from '../shared/theme';
import { defaultTab, formatRoute, parseRoute, visibleTabs, type DivisionTab, type Route } from './route';
import { DivisionStageTracker } from './StageTracker';
import { TestRosterButton } from './TestRosterButton';

export interface AppShellProps {
  /** Show test-only tools (Load test roster). The entry point turns this off on production. */
  testTools?: boolean;
  /** Reads an uploaded .csv/.xlsx into rows; supplied by the entry point (the `data` layer). */
  readSpreadsheet?: ReadSpreadsheet;
}

/**
 * The v2 app: sign-in (AuthGate) → the chosen role → its screens.
 * - League admin: League HQ, and any division from it.
 * - Commissioner: their division (Teams & coaches, Player details, Draft board).
 * - Coach: their division, read-only (Player details with Suggest, Draft board).
 * The current screen lives in the URL hash, so a refresh returns to it.
 */
export function AppShell({ testTools = false, readSpreadsheet }: AppShellProps) {
  return (
    <AuthGate>
      <SignedInApp testTools={testTools} readSpreadsheet={readSpreadsheet} />
    </AuthGate>
  );
}

function readHash(): Route | null {
  return typeof window === 'undefined' ? null : parseRoute(window.location.hash);
}

/** The route this role may see: a non-admin is always kept inside their own division. */
function allowedRoute(active: RoleChoice, wanted: Route | null): Route {
  if (active.role === 'super_admin') return wanted ?? { screen: 'hq' };
  const divisionId = active.divisionId ?? '';
  if (wanted?.screen === 'division' && wanted.divisionId === divisionId) return wanted;
  return { screen: 'division', divisionId, tab: null };
}

function SignedInApp({ testTools, readSpreadsheet }: { testTools: boolean; readSpreadsheet?: ReadSpreadsheet }) {
  const { useAuth } = useAppHooks();
  const auth = useAuth();
  const active = auth.active;
  const [wanted, setWanted] = useState<Route | null>(readHash);

  useEffect(() => {
    const onHash = () => setWanted(readHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (!active) return null; // AuthGate shows the chooser until a role is active.
  const route = allowedRoute(active, wanted);

  const go = (next: Route) => {
    setWanted(next);
    const hash = formatRoute(next);
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
  };

  return (
    <div style={{ minHeight: '100vh', background: BRAND.pageBg, color: BRAND.ink }}>
      <TopBar
        active={active}
        canSwitch={auth.choices.length > 1}
        onHome={active.role === 'super_admin' && route.screen !== 'hq' ? () => go({ screen: 'hq' }) : undefined}
        onSwitchRole={auth.switchRole}
        onSignOut={() => void auth.signOut()}
      />
      {active.role === 'evaluator' ? (
        <p style={{ padding: 24 }}>Tryout scoring isn’t available yet. Ask your commissioner.</p>
      ) : route.screen === 'hq' ? (
        <LeagueHQScreen
          onOpenDivision={(divisionId) => go({ screen: 'division', divisionId, tab: null })}
        />
      ) : (
        <DivisionView
          key={`${route.divisionId}:${active.role}`}
          divisionId={route.divisionId}
          mode={active.role === 'coach' ? 'coach' : 'commissioner'}
          tab={route.tab}
          onTab={(tab) => go({ screen: 'division', divisionId: route.divisionId, tab })}
          testTools={testTools}
          readSpreadsheet={readSpreadsheet}
        />
      )}
    </div>
  );
}

const TAB_LABEL: Record<DivisionTab, string> = {
  teams: 'Teams & coaches',
  players: 'Player details',
  board: 'Draft board',
};

function DivisionView({
  divisionId,
  mode,
  tab,
  onTab,
  testTools,
  readSpreadsheet,
}: {
  divisionId: string;
  mode: 'commissioner' | 'coach';
  tab: DivisionTab | null;
  onTab: (tab: DivisionTab) => void;
  testTools: boolean;
  readSpreadsheet?: ReadSpreadsheet;
}) {
  const { useDraft } = useAppHooks();
  const draft = useDraft(divisionId);
  const manage = mode === 'commissioner' && draft.viewer.canManage;
  const tabs = visibleTabs(manage);
  const phase = draft.derived?.phase ?? draft.config?.phase;
  const current = tab && tabs.includes(tab) ? tab : defaultTab(phase, manage);
  // Where the Draft board puts Undo last pick, Export and Team names (M).
  const [tabRowSlot, setTabRowSlot] = useState<HTMLElement | null>(null);

  return (
    <TabRowSlotContext.Provider value={tabRowSlot}>
      <nav aria-label="Division" style={{ display: 'flex', alignItems: 'flex-end', gap: 4, padding: '8px 16px 0', borderBottom: `1px solid ${BRAND.border}`, background: BRAND.surface, overflowX: 'auto' }}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            aria-current={t === current ? 'page' : undefined}
            onClick={() => onTab(t)}
            style={tabStyle(t === current)}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
        <div
          ref={setTabRowSlot}
          style={{ display: 'flex', alignItems: 'center', gap: 6, alignSelf: 'center', marginLeft: 12, paddingBottom: 4, flexShrink: 0 }}
        />
        <DivisionStageTracker divisionId={divisionId} canManage={manage} onGoTo={onTab} />
      </nav>
      {testTools && manage && <TestRosterButton divisionId={divisionId} />}
      {current === 'teams' && (
        <TeamsSetupScreen divisionId={divisionId} onBack={() => onTab('players')} readSpreadsheet={readSpreadsheet} />
      )}
      {current === 'players' && (
        <PlayerDetailsScreen
          divisionId={divisionId}
          mode={mode}
          readSpreadsheet={readSpreadsheet}
        />
      )}
      {current === 'board' && (
        <LiveDraftScreen divisionId={divisionId} mode={mode} onOpenPlayerDetails={() => onTab('players')} />
      )}
    </TabRowSlotContext.Provider>
  );
}

function TopBar({
  active,
  canSwitch,
  onHome,
  onSwitchRole,
  onSignOut,
}: {
  active: RoleChoice;
  canSwitch: boolean;
  onHome?: () => void;
  onSwitchRole: () => void;
  onSignOut: () => void;
}) {
  const roleLabel =
    active.role === 'super_admin'
      ? 'League admin'
      : active.role === 'commissioner'
        ? 'Commissioner'
        : active.role === 'coach'
          ? 'Coach'
          : 'Evaluator';
  const where = [active.divisionLabel, active.teamLabel].filter(Boolean).join(' · ');
  return (
    <header aria-label="App" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 16px', background: BRAND.navy, color: '#fff', borderBottom: `3px solid ${BRAND.redAccent}` }}>
      <strong style={{ fontSize: 15 }}>14th Ward Draft</strong>
      {onHome && (
        <button type="button" onClick={onHome} style={barButton}>
          ‹ League HQ
        </button>
      )}
      <span style={{ fontSize: 13, opacity: 0.9 }}>
        {roleLabel}
        {where ? ` · ${where}` : ''}
      </span>
      <span style={{ flex: 1 }} />
      {canSwitch && (
        <button type="button" onClick={onSwitchRole} style={barButton}>
          Switch role
        </button>
      )}
      <button type="button" onClick={onSignOut} style={barButton}>
        Sign out
      </button>
    </header>
  );
}

const barButton: CSSProperties = {
  padding: '5px 10px',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.5)',
  background: 'transparent',
  color: '#fff',
  fontSize: 13,
  cursor: 'pointer',
};

function tabStyle(selected: boolean): CSSProperties {
  return {
    padding: '8px 14px',
    border: 'none',
    borderBottom: `3px solid ${selected ? BRAND.navy : 'transparent'}`,
    background: 'transparent',
    color: selected ? BRAND.navy : BRAND.inkMuted,
    fontWeight: selected ? 700 : 500,
    fontSize: 14,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  };
}
