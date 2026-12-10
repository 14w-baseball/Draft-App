// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppHooksProvider,
  buildAaaFixture,
  createMockBackend,
  createMockHooks,
  MOCK_AAA_ID,
  MOCK_COACH,
  MOCK_COMMISSIONER,
  MOCK_SUPER_ADMIN,
  type MockBackend,
} from '../../state';
import { AppShell } from '../shell/AppShell';
import { defaultTab, formatRoute, parseRoute, visibleTabs } from '../shell/route';

const NOW = Date.UTC(2027, 2, 1, 17, 0);

beforeEach(() => window.history.replaceState(null, '', '/v2.html'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderShell(backend: MockBackend, testTools = false) {
  return render(
    <AppHooksProvider hooks={createMockHooks(backend)}>
      <AppShell testTools={testTools} />
    </AppHooksProvider>,
  );
}

const TAB_NAMES = ['Teams & coaches', 'Player details', 'Draft board'];
const tabNames = () =>
  screen
    .queryAllByRole('button')
    .filter((b) => b.closest('nav[aria-label="Division"]') && TAB_NAMES.includes(b.textContent ?? ''))
    .map((b) => b.textContent);

describe('route (URL hash)', () => {
  it('round-trips and rejects junk', () => {
    expect(parseRoute('#/hq')).toEqual({ screen: 'hq' });
    expect(parseRoute('#/d/2027_SPRING_aaa/board')).toEqual({ screen: 'division', divisionId: '2027_SPRING_aaa', tab: 'board' });
    expect(parseRoute('#/d/2027_SPRING_aaa/nope')).toEqual({ screen: 'division', divisionId: '2027_SPRING_aaa', tab: null });
    expect(parseRoute('')).toBeNull();
    expect(parseRoute('#/elsewhere')).toBeNull();
    expect(parseRoute('#/d/%E0%A4%A/board')).toBeNull(); // malformed escape: no route, no crash
    expect(formatRoute({ screen: 'division', divisionId: 'a b', tab: 'players' })).toBe('#/d/a%20b/players');
    expect(parseRoute(formatRoute({ screen: 'division', divisionId: 'a b', tab: 'players' }))).toEqual({ screen: 'division', divisionId: 'a b', tab: 'players' });
  });

  it('opens on the tab the stage needs; coaches never get Teams & coaches', () => {
    expect(defaultTab('setup', true)).toBe('teams');
    expect(defaultTab('setup', false)).toBe('players');
    expect(defaultTab('review', true)).toBe('players');
    expect(defaultTab('drafting', false)).toBe('board');
    expect(defaultTab('complete', true)).toBe('board');
    expect(visibleTabs(false)).toEqual(['players', 'board']);
  });
});

describe('AppShell', () => {
  it('shows only the sign-in panel until signed in', () => {
    renderShell(createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW })] }));
    expect(screen.queryByText('14th Ward Draft')).toBeNull();
    expect(screen.getByRole('button', { name: /Google/ })).toBeTruthy();
    expect(document.body.textContent).not.toContain('Draft Draft');
  });

  it('league admin: League HQ, then a division with all three tabs, and back', async () => {
    renderShell(createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW })], signedInAs: MOCK_SUPER_ADMIN }));
    expect(screen.getByText('14th Ward Draft')).toBeTruthy();
    expect(screen.getByRole('heading', { name: /League HQ/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Open AAA ›' }));
    await waitFor(() => expect(tabNames()).toEqual(['Teams & coaches', 'Player details', 'Draft board']));
    expect(window.location.hash).toBe(`#/d/${MOCK_AAA_ID}`);

    fireEvent.click(screen.getByRole('button', { name: 'Draft board' }));
    expect(window.location.hash).toBe(`#/d/${MOCK_AAA_ID}/board`);
    expect(screen.getByRole('button', { name: 'Draft board' }).getAttribute('aria-current')).toBe('page');

    fireEvent.click(screen.getByRole('button', { name: '‹ League HQ' }));
    expect(window.location.hash).toBe('#/hq');
    expect(screen.getByRole('heading', { name: /League HQ/ })).toBeTruthy();
  });

  it('a refresh comes back to the same tab', () => {
    window.history.replaceState(null, '', `/v2.html#/d/${MOCK_AAA_ID}/board`);
    renderShell(createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW })], signedInAs: MOCK_SUPER_ADMIN }));
    expect(screen.getByRole('button', { name: 'Draft board' }).getAttribute('aria-current')).toBe('page');
    // Export and Team names sit in the tab row, once (M); Undo last pick joins them once picks exist (agy #52).
    const actions = screen.getByRole('group', { name: 'Draft board actions' });
    expect(actions.closest('nav[aria-label="Division"]')).toBeTruthy();
    expect(within(actions).queryByRole('button', { name: /Undo last pick/ })).toBeNull();
    expect(within(actions).getByRole('button', { name: 'Export' })).toBeTruthy();
    expect(within(actions).getByRole('button', { name: 'Team names' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Export' })).toHaveLength(1);
  });

  it('coach: only their division, Player details + Draft board, and a hash for elsewhere is ignored', () => {
    window.history.replaceState(null, '', '/v2.html#/hq');
    renderShell(createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW })], signedInAs: MOCK_COACH }));
    expect(screen.queryByRole('heading', { name: /League HQ/ })).toBeNull();
    expect(tabNames()).toEqual(['Player details', 'Draft board']);
    expect(screen.getByLabelText('App').textContent).toContain('Coach · AAA');
    expect(screen.queryByRole('button', { name: 'Switch role' })).toBeNull();
  });

  it('commissioner who also coaches: chooser, then Switch role returns to it', async () => {
    const backend = createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW })], signedInAs: MOCK_COMMISSIONER });
    renderShell(backend);
    act(() => backend.auth.chooseRole(backend.authSnapshot().choices.find((c) => c.role === 'commissioner')!));
    expect(tabNames()).toEqual(['Teams & coaches', 'Player details', 'Draft board']);
    fireEvent.click(screen.getByRole('button', { name: 'Switch role' }));
    await waitFor(() => expect(backend.authSnapshot().status).toBe('choose_role'));
  });
});

describe('Load test roster (test database only)', () => {
  function emptyDivision() {
    const d = buildAaaFixture({ now: NOW, phase: 'setup', coachesCanView: false });
    return { ...d, players: [], preDraft: [], suggestions: [], config: { ...d.config, teams: [] } };
  }

  it('fills an empty division with 12 teams + 120 synthetic players, and makes the user Team 1’s coach', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const backend = createMockBackend({ now: () => NOW, divisions: [emptyDivision()], signedInAs: MOCK_SUPER_ADMIN });
    window.history.replaceState(null, '', `/v2.html#/d/${MOCK_AAA_ID}/players`);
    renderShell(backend, true);

    fireEvent.click(screen.getByRole('button', { name: 'Load test roster' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.players).toHaveLength(120));
    const config = backend.division(MOCK_AAA_ID)!.config;
    expect(config.teams).toHaveLength(12);
    expect(config.teams[0].coaches[0].email).toBe(MOCK_SUPER_ADMIN);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load test roster' })).toBeNull());
  });

  it('is not offered when test tools are off (production), when players exist, or to coaches', () => {
    const backend = createMockBackend({ now: () => NOW, divisions: [emptyDivision()], signedInAs: MOCK_SUPER_ADMIN });
    window.history.replaceState(null, '', `/v2.html#/d/${MOCK_AAA_ID}/players`);
    renderShell(backend, false);
    expect(screen.queryByRole('button', { name: 'Load test roster' })).toBeNull();
    cleanup();

    renderShell(createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW })], signedInAs: MOCK_SUPER_ADMIN }), true);
    expect(screen.queryByRole('button', { name: 'Load test roster' })).toBeNull();
    cleanup();

    renderShell(createMockBackend({ now: () => NOW, divisions: [buildAaaFixture({ now: NOW })], signedInAs: MOCK_COACH }), true);
    expect(screen.queryByRole('button', { name: 'Load test roster' })).toBeNull();
  });
});
