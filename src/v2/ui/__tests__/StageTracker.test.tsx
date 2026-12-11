// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppHooksProvider,
  buildAaaFixture,
  createMockBackend,
  createMockHooks,
  MOCK_AAA_ID,
  MOCK_COACH,
  MOCK_COMMISSIONER,
  MOCK_SUPER_ADMIN,
} from '../../state';
import { DivisionStageTracker } from '../shell/StageTracker';
import type { DivisionTab } from '../shell/route';

afterEach(() => cleanup());

const NOW = Date.UTC(2027, 2, 1, 17, 0);

function renderTracker(opts: {
  signedInAs?: string;
  canManage?: boolean;
  phase?: 'setup' | 'review' | 'drafting';
  coachesCanView?: boolean;
  now?: number;
  mutate?: (fixture: ReturnType<typeof buildAaaFixture>) => void;
} = {}) {
  const now = opts.now ?? NOW;
  const fixture = buildAaaFixture({ now: NOW, phase: opts.phase ?? 'setup', coachesCanView: opts.coachesCanView ?? false });
  fixture.config.teams = fixture.config.teams.slice(0, 3);
  fixture.config.rounds = 3;
  fixture.players = fixture.players.slice(0, 9);
  fixture.preDraft = [];
  fixture.suggestions = [];
  opts.mutate?.(fixture);
  const backend = createMockBackend({ now: () => now, divisions: [fixture], signedInAs: opts.signedInAs ?? MOCK_COMMISSIONER });
  const onGoTo = vi.fn<(tab: DivisionTab) => void>();
  const view = render(
    <AppHooksProvider hooks={createMockHooks(backend)}>
      <DivisionStageTracker divisionId={MOCK_AAA_ID} canManage={opts.canManage ?? true} onGoTo={onGoTo} now={() => now} />
    </AppHooksProvider>,
  );
  return { backend, onGoTo, view };
}

const steps = () => within(screen.getByRole('list', { name: 'Draft stages' })).getAllByRole('listitem');
const current = () => steps().find((li) => li.getAttribute('aria-current') === 'step')!.getAttribute('aria-label');
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent);

/** Clicks a tracker button once it is enabled (the previous command may still be settling). */
async function clickWhenReady(name: string) {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
}

const unscore = (p: object) =>
  Object.assign(p, { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' });

describe('StageTracker: thin, not clickable, Next to move on (M)', () => {
  it('stage 1: shows ✓ once every team has a coach but stays on stage 1 until Next', async () => {
    const { backend, onGoTo } = renderTracker({ mutate: (f) => (f.config.teams[1].coaches = []) });
    expect(current()).toBe('1. Teams & coaches set up');
    expect(buttons()).toEqual([]); // no Next until every team has a coach; the steps aren't buttons

    const teams = backend
      .division(MOCK_AAA_ID)!
      .config.teams.map((t, i) => (i === 1 ? { ...t, coaches: [{ firstName: 'Kim', lastName: 'Lee', email: 'kim@example.com' }] } : t));
    await backend.draftCommands(MOCK_AAA_ID).saveTeams({ teams, rounds: 3 });
    await waitFor(() => expect(current()).toBe('1. Teams & coaches set up, done'));

    await clickWhenReady('Next: Player details ›');
    await waitFor(() => expect(current()).toBe('2. Player details set up, done'));
    expect(backend.division(MOCK_AAA_ID)!.config.setupStep).toBe(2);
    expect(onGoTo).toHaveBeenCalledWith('players');
  });

  it('stage 2: Next: Draft board › always shows; with players missing scores it lists them and can continue anyway', async () => {
    let unscored = '';
    const first = renderTracker({ mutate: (f) => ((f.config.setupStep = 2), unscore(f.players[0]), (unscored = f.players[0].name)) });
    expect(current()).toBe('2. Player details set up');
    expect(steps()[0].getAttribute('aria-label')).toBe('1. Teams & coaches set up, done');

    // Fix scores: nothing moves.
    await clickWhenReady('Next: Draft board ›');
    let dialog = screen.getByRole('dialog', { name: 'Players missing scores' });
    expect(dialog.textContent).toContain('1 player is missing scores');
    expect(within(dialog).getByText(unscored).closest('li')!.textContent).toContain('no scores');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fix scores' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(first.backend.division(MOCK_AAA_ID)!.config.setupStep).toBe(2);

    // Continue anyway: on to the board.
    await clickWhenReady('Next: Draft board ›');
    dialog = screen.getByRole('dialog', { name: 'Players missing scores' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue anyway' }));
    await waitFor(() => expect(current()).toBe('3. Draft board set up'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(first.onGoTo).toHaveBeenCalledWith('board');

    // Everyone scored: no question, straight on.
    cleanup();
    const { onGoTo } = renderTracker({ mutate: (f) => (f.config.setupStep = 2) });
    await clickWhenReady('Next: Draft board ›');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(current()).toBe('3. Draft board set up'));
    expect(onGoTo).toHaveBeenCalledWith('board');
  });

  it('stage 3 → 4: Open to coaches ›, which needs draft night', async () => {
    const { backend, onGoTo } = renderTracker({ mutate: (f) => (f.config.setupStep = 3) });
    expect(current()).toBe('3. Draft board set up');
    await clickWhenReady('Open to coaches ›');
    await waitFor(() => expect(current()).toBe('4. Open to coaches'));
    expect(backend.division(MOCK_AAA_ID)!.config.coachesCanView).toBe(true);
    expect(onGoTo).toHaveBeenCalledWith('board');

    cleanup();
    renderTracker({ mutate: (f) => Object.assign(f.config, { setupStep: 3, draftAt: null }) });
    expect((screen.getByRole('button', { name: 'Open to coaches ›' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('stage 4 → 5 → 4 → 3: Lock now, Re-open suggestions, Hide from coaches', async () => {
    const { backend } = renderTracker({ phase: 'review', coachesCanView: true });
    expect(current()).toBe('4. Open to coaches');
    expect(buttons()).toEqual(['Hide from coaches', 'Lock now']);

    await clickWhenReady('Lock now');
    await waitFor(() => expect(current()).toBe('5. Locked for coaches'));
    await clickWhenReady('Re-open suggestions');
    await waitFor(() => expect(current()).toBe('4. Open to coaches'));
    await clickWhenReady('Hide from coaches');
    await waitFor(() => expect(current()).toBe('3. Draft board set up'));
    expect(backend.division(MOCK_AAA_ID)!.config.coachesCanView).toBe(false);
  });

  it('stage 6: the steps go away once the draft starts; Pause draft stays (a league admin keeps it once picks exist)', async () => {
    const { backend } = renderTracker({ signedInAs: MOCK_SUPER_ADMIN, phase: 'review', coachesCanView: true });
    const cmd = backend.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Draft stages' })).toBeNull());
    expect(buttons()).toEqual(['Pause draft']);
    await cmd.makePick(backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0].id, { conflictOverride: true });
    expect(screen.queryByRole('button', { name: /Emergency/ })).toBeNull();
    await clickWhenReady('Pause draft');
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.phase).not.toBe('drafting'));
    expect(screen.queryByRole('list', { name: 'Draft stages' })).toBeNull();
  });

  it('coaches: no tracker, only when suggestions close, and nothing once locked', () => {
    renderTracker({ signedInAs: MOCK_COACH, canManage: false, phase: 'review', coachesCanView: true });
    expect(screen.queryByRole('list', { name: 'Draft stages' })).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/^Suggestions close in /);

    cleanup();
    const lockedNow = buildAaaFixture({ now: NOW }).config.coachLockAt! + 1_000;
    const { view } = renderTracker({ signedInAs: MOCK_COACH, canManage: false, phase: 'review', coachesCanView: true, now: lockedNow });
    expect(view.container.textContent).toBe('');
  });
});
