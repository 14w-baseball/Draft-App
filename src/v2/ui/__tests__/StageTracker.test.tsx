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
  const canManage = opts.canManage ?? true;
  render(
    <AppHooksProvider hooks={createMockHooks(backend)}>
      <DivisionStageTracker
        divisionId={MOCK_AAA_ID}
        canManage={canManage}
        tabs={canManage ? ['teams', 'players', 'board'] : ['players', 'board']}
        onGoTo={onGoTo}
        now={() => now}
      />
    </AppHooksProvider>,
  );
  return { backend, onGoTo };
}

/** Clicks a tracker button once it is enabled (the previous command may still be settling). */
async function clickWhenReady(name: string) {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
}

const pill = () => screen.getByText(/^Stage \d\/6 · /).textContent;
const todo = () => screen.getByRole('status').textContent ?? '';
const currentStep = () => within(screen.getByRole('list', { name: 'Division stage progress' })).getAllByRole('listitem').findIndex((li) => li.getAttribute('aria-current') === 'step') + 1;

describe('StageTracker (6 stages, M)', () => {
  it('stage 1: a team without a coach keeps the division on Teams & coaches, and the page name links there', () => {
    const { onGoTo } = renderTracker({ mutate: (f) => (f.config.teams[1].coaches = []) });
    expect(pill()).toBe('Stage 1/6 · Teams & coaches set up');
    expect(currentStep()).toBe(1);
    expect(screen.getByText('2 of 3 teams have coaches')).toBeTruthy();
    expect(todo()).toBe('To do now: Add a coach for Team 2 on Teams & coaches, then save.');
    expect(screen.queryAllByRole('button').filter((b) => !b.closest('ol'))).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'on Teams & coaches' }));
    expect(onGoTo).toHaveBeenCalledWith('teams');
  });

  it('stage 2: players without scores keep it on Player details', () => {
    renderTracker({
      mutate: (f) =>
        Object.assign(f.players[0], { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' }),
    });
    expect(pill()).toBe('Stage 2/6 · Player details set up');
    expect(screen.getByText(/of 4 sheets uploaded/)).toBeTruthy();
    expect(todo()).toMatch(/score 1 player with no scores/);
  });

  it('stage 3 → 4: Open to coaches moves on to Open and goes to the Draft board; it needs draft night', async () => {
    const { backend, onGoTo } = renderTracker();
    expect(pill()).toBe('Stage 3/6 · Draft board set up');
    expect(screen.getByText('0 coaches’ kids placed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open to coaches ›' }));
    await waitFor(() => expect(pill()).toBe('Stage 4/6 · Open to coaches'));
    expect(backend.division(MOCK_AAA_ID)!.config.coachesCanView).toBe(true);
    expect(onGoTo).toHaveBeenCalledWith('board');
    expect(screen.getByText(/^Suggestions close .* · in /)).toBeTruthy();

    cleanup();
    renderTracker({ mutate: (f) => (f.config.draftAt = null) });
    expect((screen.getByRole('button', { name: 'Open to coaches ›' }) as HTMLButtonElement).disabled).toBe(true);
    expect(todo()).toMatch(/Draft night isn’t set yet/);
  });

  it('stage 4 → 5 → 4 → 3: Lock now, Re-open suggestions, Hide from coaches', async () => {
    const { backend } = renderTracker({ phase: 'review', coachesCanView: true });
    expect(pill()).toBe('Stage 4/6 · Open to coaches');

    await clickWhenReady('Lock now');
    await waitFor(() => expect(pill()).toBe('Stage 5/6 · Locked for coaches'));
    expect(backend.division(MOCK_AAA_ID)!.config.coachLockedEarly).toBe(true);
    expect(todo()).toMatch(/Locked early\./);

    await clickWhenReady('Re-open suggestions');
    await waitFor(() => expect(pill()).toBe('Stage 4/6 · Open to coaches'));

    await clickWhenReady('Hide from coaches');
    await waitFor(() => expect(pill()).toBe('Stage 3/6 · Draft board set up'));
    expect(backend.division(MOCK_AAA_ID)!.config.coachesCanView).toBe(false);
  });

  it('stage 5 starts 24 h before the draft, with no Re-open (it was not locked early)', () => {
    const lockedNow = buildAaaFixture({ now: NOW }).config.coachLockAt! + 1_000;
    renderTracker({ phase: 'review', coachesCanView: true, now: lockedNow });
    expect(pill()).toBe('Stage 5/6 · Locked for coaches');
    expect(screen.queryByRole('button', { name: 'Re-open suggestions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Hide from coaches' })).toBeTruthy();
  });

  it('coaches see the stage and countdown, with no buttons and no to-do prefix', () => {
    renderTracker({ signedInAs: MOCK_COACH, canManage: false, phase: 'review', coachesCanView: true });
    expect(pill()).toBe('Stage 4/6 · Open to coaches');
    expect(todo()).toMatch(/^Suggestions close in /);
    expect(screen.queryAllByRole('button').filter((b) => !b.closest('ol'))).toEqual([]);
    // Coaches have no Teams & coaches tab, so that page name is plain text.
    expect(screen.queryByRole('button', { name: 'on Teams & coaches' })).toBeNull();

    cleanup();
    const lockedNow = buildAaaFixture({ now: NOW }).config.coachLockAt! + 1_000;
    renderTracker({ signedInAs: MOCK_COACH, canManage: false, phase: 'review', coachesCanView: true, now: lockedNow });
    expect(pill()).toBe('Stage 5/6 · Locked for coaches');
    expect(todo()).toMatch(/^Locked for coaches since /);
  });

  it('stage 5 past draft time shows the draft time without a countdown', () => {
    const draftAt = buildAaaFixture({ now: NOW }).config.draftAt!;
    renderTracker({ phase: 'review', coachesCanView: true, now: draftAt + 60_000 });
    expect(pill()).toBe('Stage 5/6 · Locked for coaches');
    expect(screen.getByText(/^Draft time: /)).toBeTruthy();
    expect(document.body.textContent).not.toContain('in now');
  });

  it('coaches see Draft paused after an emergency stop, and Draft complete once every pick is in', async () => {
    const { backend } = renderTracker({ signedInAs: MOCK_SUPER_ADMIN, canManage: false, phase: 'review', coachesCanView: true });
    const cmd = backend.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    await waitFor(() => expect(todo()).toBe('The draft is live: watch the board.'));
    await cmd.makePick(backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0].id, { conflictOverride: true });
    await cmd.stopDraft();
    await waitFor(() => expect(screen.getByText('Draft paused')).toBeTruthy());
    expect(todo()).toMatch(/^Draft paused by the commissioner/);

    await cmd.startDraft();
    while (backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers.length > 0) {
      const res = await cmd.makePick(backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0].id, { conflictOverride: true });
      expect(res.ok).toBe(true);
    }
    await waitFor(() => expect(screen.getByText('Draft complete')).toBeTruthy());
    expect(todo()).toMatch(/^Draft complete: every pick is in/);
  });

  it('stage 6: live draft, then an emergency stop with live picks stays on Draft', async () => {
    const { backend } = renderTracker({ signedInAs: MOCK_SUPER_ADMIN, phase: 'review', coachesCanView: true });
    const cmd = backend.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    await waitFor(() => expect(pill()).toBe('Stage 6/6 · Draft'));
    expect(screen.getByText('Live draft in progress')).toBeTruthy();
    await cmd.makePick(backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0].id, { conflictOverride: true });

    fireEvent.click(await screen.findByRole('button', { name: 'Emergency stop draft' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.phase).not.toBe('drafting'));
    expect(pill()).toBe('Stage 6/6 · Draft');
    await waitFor(() => expect(todo()).toMatch(/Emergency stop \(live picks exist\)/));
    expect(screen.queryByRole('button', { name: 'Hide from coaches' })).toBeNull();
  });
});
