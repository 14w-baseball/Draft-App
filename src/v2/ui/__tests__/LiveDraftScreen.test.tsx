// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { LiveDraftScreen } from '../board/LiveDraftScreen';
import { RoundOrderLine } from '../board/RoundOrderLine';
import * as downloadFile from '../shared/downloadFile';
import { makeSlotKey } from '../../core';

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

function renderLiveDraft(opts: {
  signedInAs: string;
  mode?: 'commissioner' | 'coach';
  withOpenItems?: boolean;
  onOpenPlayerDetails?: () => void;
  phase?: 'review' | 'drafting';
  teamCount?: number;
}) {
  const backend = createMockBackend({
    signedInAs: opts.signedInAs,
    divisions: [
      buildAaaFixture({
        phase: opts.phase ?? 'drafting',
        teamCount: opts.teamCount ?? 4,
        rounds: opts.withOpenItems ? 30 : 17,
        withOpenItems: opts.withOpenItems,
      }),
    ],
  });
  const hooks = createMockHooks(backend);
  const view = render(
    <AppHooksProvider hooks={hooks}>
      <LiveDraftScreen
        divisionId={MOCK_AAA_ID}
        mode={opts.mode}
        onOpenPlayerDetails={opts.onOpenPlayerDetails}
      />
    </AppHooksProvider>,
  );
  return { backend, view };
}

/** The live round opens on the round screen (M); grid tests switch to Board first. */
function showBoardView() {
  const board = screen.queryByRole('button', { name: 'Board' });
  if (board) fireEvent.click(board);
}

describe('LiveDraftScreen — board set up: coaches’ kids (M)', () => {
  const coachLabel = (div: { config: { teams: Array<{ id: string; coaches: Array<{ lastName: string }> }> } }, teamId: string) =>
    div.config.teams.find((t) => t.id === teamId)!.coaches.map((c) => c.lastName).join('/');

  it('the commissioner drags a coach’s kid to an empty round in its own column before the draft (M)', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    const kid = div.players.find((p) => !p.siblingGroupId)!;
    div.preDraft = [{ slotKey: '3-team-1', round: 3, teamId: 'team-1', playerId: kid.id, by: MOCK_COMMISSIONER, at: 1 }];
    act(() => backend.tick());

    const board = screen.getByRole('region', { name: 'Draft board' });
    const cell = board.querySelector('[data-slot="3-team-1"]') as HTMLElement;
    expect(cell.textContent).toBe(kid.name);
    expect(cell.getAttribute('draggable')).toBe('true');
    const dataTransfer = { setData: () => {}, effectAllowed: '', dropEffect: '' };

    fireEvent.dragStart(cell, { dataTransfer });
    // Only empty cells in the kid's own column are drop spots.
    expect(board.querySelector('[data-slot="6-team-1"]')!.getAttribute('data-drop-target')).toBe('true');
    expect(board.querySelector('[data-slot="6-team-2"]')!.getAttribute('data-drop-target')).toBeNull();
    expect(board.querySelector('[data-slot="3-team-1"]')!.getAttribute('data-drop-target')).toBeNull();

    const target = board.querySelector('[data-slot="6-team-1"]') as HTMLElement;
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    await waitFor(() => {
      const placed = backend.draftSnapshot(MOCK_AAA_ID).derived!.board['6-team-1'];
      expect(placed?.playerId).toBe(kid.id);
    });
    expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.board['3-team-1']).toBeUndefined();
    // The kid's rank moved with them, the same as the pre-draft popup's round picker.
    expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === kid.id)!.fullPoolProjectedRound).toBe(6);
  });

  it('lists each card’s kids in the same order as the coaches in its title (M)', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    const team = div.config.teams.find((t) => t.id === 'team-1')!;
    team.coaches = [
      { ...team.coaches[0], lastName: 'Zephyrine' },
      { ...(team.coaches[1] ?? team.coaches[0]), lastName: 'Abernath', email: 'abernath.coach@example.com' },
    ];
    const [x, y] = div.players.filter((p) => !p.siblingGroupId);
    x.name = 'Avery Abernath';
    y.name = 'Blake Zephyrine';
    div.preDraft = [
      { slotKey: '2-team-1', round: 2, teamId: 'team-1', playerId: x.id, by: MOCK_COMMISSIONER, at: 1 },
      { slotKey: '5-team-1', round: 5, teamId: 'team-1', playerId: y.id, by: MOCK_COMMISSIONER, at: 2 },
    ];
    act(() => backend.tick());
    fireEvent.click(await screen.findByRole('button', { name: /Initiate pre-draft/ }));
    const dialog = screen.getByRole('dialog', { name: 'Pre-draft: coaches’ kids' });
    const card = within(dialog).getByRole('region', { name: 'Zephyrine/Abernath' });
    const text = card.textContent!;
    expect(text.indexOf('Blake Zephyrine')).toBeGreaterThan(-1);
    expect(text.indexOf('Blake Zephyrine')).toBeLessThan(text.indexOf('Avery Abernath'));
  });

  it('lists every team in board order with its found kids unticked until confirmed, saves in one go after the practice-day confirm, moves one, and removes one by unticking', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    div.preDraft = [];
    // Two siblings with Team 1's coach last name ("Subramanian"), and one false match the commissioner leaves unticked.
    const [a, b, c] = [div.players[2], div.players[7], div.players[20]];
    a.name = 'Jordan Subramanian';
    a.siblingGroupId = 'fam-sub';
    b.name = 'Taylor Subramanian';
    b.siblingGroupId = 'fam-sub';
    c.name = 'Casey Subramanian';
    // Team 1 practices Monday and Jordan can't play Mondays: flagged, and saving needs an override.
    a.unavailableDays = [div.config.teams.find((t) => t.id === 'team-1')!.practiceDay];
    b.unavailableDays = [];
    backend.tick();

    fireEvent.click(await screen.findByRole('button', { name: /Initiate pre-draft \(0 placed\)/ }));
    const dialog = screen.getByRole('dialog', { name: 'Pre-draft: coaches’ kids' });
    // One card per team, in board column order, named by the coaches (no "Team N").
    const cards = within(dialog).getAllByRole('region');
    const ordered = [...div.config.teams].sort((x, y) => x.slotIndex - y.slotIndex).map((t) => coachLabel(div, t.id));
    expect(cards.map((el) => el.getAttribute('aria-label'))).toEqual(ordered);
    const team1Label = coachLabel(div, 'team-1');
    const team1 = within(dialog).getByRole('region', { name: team1Label });
    expect(within(team1).getByText(a.name).closest('label')!.textContent).toMatch(/⚠ can’t play \w+ \(.+ practices/);
    const box = (name: string) => within(team1).getByRole('checkbox', { name: `${name} on ${team1Label}` }) as HTMLInputElement;
    // Found by name, never ticked for the commissioner: each one is confirmed with the coaches (M).
    for (const n of [a.name, b.name, c.name]) expect(box(n).checked).toBe(false);
    expect(within(team1).getByText(c.name).closest('label')!.textContent).toContain('matches Subramanian');
    expect(within(team1).getByTestId('kid-count-team-1').textContent).toBe('⚠ 0 of 2');
    expect((within(dialog).getByRole('button', { name: 'Saved' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(box(a.name));
    fireEvent.click(box(b.name));
    expect(within(team1).getByTestId('kid-count-team-1').textContent).toBe('✓ 2 of 2');
    expect(within(dialog).getByRole('status', { name: 'Coach’s kids status' }).textContent).toMatch(/Not saved yet/);
    const toPlace = within(dialog)
      .getAllByRole('checkbox')
      .filter((el) => (el as HTMLInputElement).checked).length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    const conflicts = within(dialog).getByRole('alert', { name: 'Practice day conflicts' });
    expect(conflicts.textContent).toContain(a.name);
    expect(backend.division(MOCK_AAA_ID)!.preDraft).toHaveLength(0); // nothing placed until confirmed
    fireEvent.click(within(conflicts).getByRole('button', { name: 'Save anyway' }));

    const pool = () => backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.preDraft).toHaveLength(toPlace));
    const placed = backend.division(MOCK_AAA_ID)!.preDraft;
    expect(placed.filter((e) => [a.id, b.id].includes(e.playerId)).map((e) => e.teamId)).toEqual(['team-1', 'team-1']);
    expect(placed.some((e) => e.playerId === c.id)).toBe(false);
    expect(placed.find((e) => e.playerId === a.id)!.round).toBe(pool().find((p) => p.id === a.id)!.fullPoolProjectedRound);
    // The wrong guess stays unticked after saving, so there is nothing left to save.
    await waitFor(() => expect((within(dialog).getByRole('button', { name: 'Saved' }) as HTMLButtonElement).disabled).toBe(true));
    expect(box(c.name).checked).toBe(false);

    // Move Jordan to the last round: re-ranks them, and the placement follows.
    const last = div.config.rounds;
    fireEvent.change(within(team1).getByLabelText(`Round for ${a.name}`), { target: { value: String(last) } });
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.preDraft.find((e) => e.playerId === a.id)?.round).toBe(last));
    expect(backend.division(MOCK_AAA_ID)!.players.find((p) => p.id === a.id)?.adjustmentReason).toMatch(/board set up/);

    // Unticking a kid on the board and saving takes them off.
    await waitFor(() => expect(box(b.name).disabled).toBe(false));
    fireEvent.click(box(b.name));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.preDraft.some((e) => e.playerId === b.id)).toBe(false));
    // Off the board, Taylor is suggested again by name but stays unticked, with nothing left to save (agy #56).
    await waitFor(() => expect(box(b.name).checked).toBe(false));
    expect((within(dialog).getByRole('button', { name: 'Saved' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(team1).getAllByRole('checkbox', { name: `${b.name} on ${team1Label}` })).toHaveLength(1);
  });

  it('can change rounds for an unscored coach’s kid in the pre-draft popup', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    div.preDraft = [];
    const kid = div.players[2];
    Object.assign(kid, {
      name: 'Jordan Subramanian',
      unavailableDays: [],
      powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '',
    });
    backend.tick();

    fireEvent.click(await screen.findByRole('button', { name: /Initiate pre-draft \(0 placed\)/ }));
    const dialog = screen.getByRole('dialog', { name: 'Pre-draft: coaches’ kids' });
    const team1Label = coachLabel(div, 'team-1');
    const team1 = within(dialog).getByRole('region', { name: team1Label });
    fireEvent.click(within(team1).getByRole('checkbox', { name: `${kid.name} on ${team1Label}` }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.preDraft.some((e) => e.playerId === kid.id)).toBe(true));

    fireEvent.change(within(team1).getByLabelText(`Round for ${kid.name}`), { target: { value: '1' } });
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.preDraft.find((e) => e.playerId === kid.id)?.round).toBe(1));
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('+ Add kid on a kid already listed (unticked) on that team ticks that row instead of adding a second one', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    div.preDraft = [];
    const kid = div.players[20];
    kid.name = 'Casey Subramanian';
    kid.unavailableDays = [];
    backend.tick();

    fireEvent.click(await screen.findByRole('button', { name: /Initiate pre-draft \(0 placed\)/ }));
    const dialog = screen.getByRole('dialog', { name: 'Pre-draft: coaches’ kids' });
    const label = coachLabel(div, 'team-1');
    const card = within(dialog).getByRole('region', { name: label });
    const rowsFor = () => within(card).getAllByRole('checkbox', { name: `${kid.name} on ${label}` }) as HTMLInputElement[];
    expect(rowsFor()[0].checked).toBe(false);

    fireEvent.click(within(card).getByRole('button', { name: `Add a coach’s kid to ${label}` }));
    fireEvent.change(within(card).getByLabelText(`Coach’s kid for ${label}`), { target: { value: kid.id } });
    fireEvent.click(within(card).getByRole('button', { name: 'Add' }));
    expect(rowsFor()).toHaveLength(1);
    expect(rowsFor()[0].checked).toBe(true);
  });

  it('highlights a team with fewer than 2 coach’s kids, and + Add kid fills it by hand', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    div.preDraft = [];
    backend.tick();

    fireEvent.click(await screen.findByRole('button', { name: /Initiate pre-draft \(0 placed\)/ }));
    const dialog = screen.getByRole('dialog', { name: 'Pre-draft: coaches’ kids' });
    const label = coachLabel(div, 'team-4');
    const card = within(dialog).getByRole('region', { name: label });
    // Found kids start unticked, so the team starts short.
    expect(card.getAttribute('data-short')).toBe('true');
    expect(within(card).getByTestId('kid-count-team-4').textContent).toBe('⚠ 0 of 2');
    expect(within(card).getByText('⚠ 2 missing')).toBeTruthy();
    expect(within(dialog).getByRole('status', { name: 'Coach’s kids status' }).textContent).toMatch(/missing coach’s kids/);

    const free = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.filter((p) => !p.siblingGroupId).slice(-2);
    for (const p of free) {
      fireEvent.click(within(card).getByRole('button', { name: `Add a coach’s kid to ${label}` }));
      fireEvent.change(within(card).getByLabelText(`Coach’s kid for ${label}`), { target: { value: p.id } });
      fireEvent.click(within(card).getByRole('button', { name: 'Add' }));
    }
    expect(card.getAttribute('data-short')).toBeNull();
    expect(within(card).getByTestId('kid-count-team-4').textContent).toBe('✓ 2 of 2');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    const confirm = within(dialog).queryByRole('button', { name: 'Save anyway' });
    if (confirm) fireEvent.click(confirm);
    await waitFor(() =>
      expect(
        backend
          .division(MOCK_AAA_ID)!
          .preDraft.filter((e) => free.some((p) => p.id === e.playerId))
          .map((e) => e.teamId),
      ).toEqual(['team-4', 'team-4']),
    );
  });
});

describe('LiveDraftScreen — board preview (M)', () => {
  it('fits the board to the window so only the player cards scroll', async () => {
    renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const screenEl = await screen.findByTestId('draft-board-screen');
    // jsdom: a 1024×768 window with the board at the top.
    await waitFor(() => expect(screenEl.style.height).toBe(`${window.innerHeight}px`));
    expect(screenEl.style.overflow).toBe('hidden');
  });

  it('before pre-draft starts shows no Round 1 order or numbers, only a pulsing Initiate pre-draft (M)', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    const saved = div.preDraft;
    div.preDraft = [];
    act(() => backend.tick());
    expect(screen.queryByRole('region', { name: 'Round 1 order' })).toBeNull();
    expect(document.querySelector('[data-round-pick]')).toBeNull();
    expect(screen.queryByText('Pre-draft')).toBeNull(); // no big preview banner either
    const bar = screen.getByRole('group', { name: 'Before the draft' });
    const initiate = within(bar).getByRole('button', { name: 'Initiate pre-draft (0 placed)' });
    expect(initiate.getAttribute('data-pulse')).toBe('true');
    expect(within(bar).getByRole('button', { name: 'Start draft ›' })).toBeTruthy();

    // Once a coach's kid is placed, the order and numbers appear and the pulse stops.
    div.preDraft = saved;
    act(() => backend.tick());
    const line = await screen.findByRole('region', { name: 'Round 1 order' });
    expect(within(line).getByRole('button', { name: /Initiate pre-draft \(\d+ placed\)/ }).getAttribute('data-pulse')).toBeNull();
    expect(document.querySelector('[data-round-pick="1"]')).not.toBeNull();
  });

  it('before the draft shows Round 1’s order and numbered Round 1 cells, with no one on the clock (M)', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const line = await screen.findByRole('region', { name: 'Round 1 order' });
    expect(line.textContent).toMatch(/^Round 1 order/);
    expect(within(line).queryByTestId('order-on-clock')).toBeNull();
    expect(line.textContent).not.toMatch(/on the clock|on deck/);
    const snap = backend.draftSnapshot(MOCK_AAA_ID);
    const order = snap.derived!.currentRoundOrder;
    const firstCoaches = snap.columns.find((c) => c.team.id === order[0])!.coachLastNames;
    expect(line.textContent).toContain(firstCoaches);
    // Round 1 cells numbered 1, 2, 3… in that order; no green next-pick cell yet.
    order.forEach((teamId, i) =>
      expect(document.querySelector(`[data-slot="1-${teamId}"]`)?.getAttribute('data-round-pick')).toBe(String(i + 1)),
    );
    expect(document.querySelector('[data-on-clock="true"]')).toBeNull();
    expect(screen.queryByText('Pre-draft')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /\(practice day conflict\)/ })).toHaveLength(0);
  });

  it('coaches see the same Round 1 order before the draft (M)', async () => {
    renderLiveDraft({ signedInAs: MOCK_COACH, mode: 'coach', phase: 'review' });
    expect(await screen.findByRole('region', { name: 'Round 1 order' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Draft board actions' })).toBeNull();
  });

  it('says Draft paused, not Pre-draft, after Pause draft with live picks; Restart draft resumes (M)', async () => {
    // Once picks exist only a league admin can stop the draft.
    const { backend } = renderLiveDraft({ signedInAs: MOCK_SUPER_ADMIN });
    const cmds = backend.draftCommands(MOCK_AAA_ID);
    const first = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers.find((p) => !p.siblingGroupId)!;
    await act(async () => {
      expect((await cmds.makePick(first.id, { conflictOverride: true })).ok).toBe(true);
      expect((await cmds.stopDraft()).ok).toBe(true);
    });
    expect(await screen.findByText('Draft paused')).toBeTruthy();
    expect(screen.getByText('Picks resume when the draft restarts')).toBeTruthy();
    expect(screen.queryByText('Pre-draft')).toBeNull();
    // Paused with picks: Restart draft, here and in the checklist (M).
    expect(screen.getByText('The draft is paused. Restart draft picks up from the saved picks.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restart draft ›' }));
    const checklist = screen.getByRole('dialog', { name: 'Get ready to draft' });
    expect(within(checklist).getByRole('button', { name: 'Restart draft' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Start draft/ })).toBeNull();
  });
});

describe('LiveDraftScreen — new-round card (M)', () => {
  async function finishRoundOne(backend: ReturnType<typeof createMockBackend>) {
    const cmds = backend.draftCommands(MOCK_AAA_ID);
    await act(async () => {
      for (let i = 0; i < 20; i++) {
        const d = backend.draftSnapshot(MOCK_AAA_ID).derived!;
        if (!d.nextTurn || d.nextTurn.round !== 1) break;
        const p = d.availablePlayers.find((x) => !x.siblingGroupId)!;
        expect((await cmds.makePick(p.id, { conflictOverride: true })).ok).toBe(true);
      }
    });
  }

  it('after the last pick of a round, the commissioner sees the next round’s order and starts it', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting', teamCount: 4 });
    expect(screen.queryByRole('dialog', { name: /^Round \d+$/ })).toBeNull();
    await finishRoundOne(backend);

    const card = await screen.findByRole('dialog', { name: 'Round 2' });
    expect(card.textContent).toContain('ROUND 1 COMPLETE');
    const d = backend.draftSnapshot(MOCK_AAA_ID).derived!;
    const items = within(within(card).getByRole('list', { name: 'Round 2 pick order' })).getAllByRole('listitem');
    expect(items).toHaveLength(d.currentRoundOrder.length);
    expect(items[0].textContent).toContain('picks first');
    expect(items[0].style.textTransform).toBe('uppercase');

    // Starting a round that isn't next is refused while Round 2 waits.
    expect(await backend.draftCommands(MOCK_AAA_ID).startRound(3)).toMatchObject({ ok: false, reason: 'Round 2 is next, not Round 3.' });
    fireEvent.click(within(card).getByRole('button', { name: 'Start Round 2 ›' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Round 2' })).toBeNull());
    expect(backend.division(MOCK_AAA_ID)!.config.openedRound).toBe(2);
    // Nothing waiting: Start Round is a no-op.
    expect((await backend.draftCommands(MOCK_AAA_ID).startRound(4)).ok).toBe(true);
    expect(backend.division(MOCK_AAA_ID)!.config.openedRound).toBe(2);
  });

  it('coaches see the same card and wait for the commissioner', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, mode: 'coach', phase: 'drafting', teamCount: 4 });
    await finishRoundOne(backend);
    act(() => backend.signInAs(MOCK_COACH));
    const card = await screen.findByRole('dialog', { name: 'Round 2' });
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).getByRole('status').textContent).toBe('Waiting for the commissioner to start Round 2');
  });
});

describe('LiveDraftScreen — sibling card and live round (M)', () => {
  it('coaches see the sibling card and wait; the commissioner can undo from it', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, mode: 'coach' });
    const d0 = backend.draftSnapshot(MOCK_AAA_ID).derived!;
    const twin = d0.availablePlayers.find((p) => p.siblingGroupId)!;
    await act(async () => {
      expect((await backend.draftCommands(MOCK_AAA_ID).makePick(twin.id, { conflictOverride: true })).ok).toBe(true);
    });
    const card = await screen.findByRole('dialog', { name: 'Sibling' });
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).getByRole('status').textContent).toMatch(/^Waiting for the commissioner to draft /);
    await act(async () => {
      expect((await backend.draftCommands(MOCK_AAA_ID).undoLastPick()).ok).toBe(true);
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sibling' })).toBeNull());
  });

  it('shades the round being drafted light green, only while picking live', () => {
    renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting' });
    showBoardView();
    const board = screen.getByRole('region', { name: 'Draft board' });
    const live = board.querySelectorAll('[data-live-round]');
    expect(live).toHaveLength(1);
    expect(live[0].getAttribute('data-round')).toBe('1');
    cleanup();
    renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    expect(screen.getByRole('region', { name: 'Draft board' }).querySelectorAll('[data-live-round]')).toHaveLength(0);
  });
});

describe('LiveDraftScreen — Commissioner view (D17, D21, D25)', () => {
  it('renders Grid headers (Practice, Team N, coach last names), opens Details Modal on card click (never direct draft), drafts, and undoes twins together', async () => {
    const onOpenDetails = vi.fn();
    const { backend } = renderLiveDraft({
      signedInAs: MOCK_COMMISSIONER,
      onOpenPlayerDetails: onOpenDetails,
    });
    showBoardView();

    // Headers: Practice day, Team N, blue coach last names stacked on two centered lines
    const board = screen.getByRole('region', { name: 'Draft board' });
    expect(within(board).getByText('Team 1')).toBeTruthy();
    const team1Coaches = board.querySelector('[data-team-coaches="team-1"]')!;
    expect(Array.from(team1Coaches.children).map((el) => el.textContent)).toEqual(['Subramanian', 'Jones']);
    expect(within(board).getByText('MON')).toBeTruthy();
    // Board must NOT show team totals or averages (D17)
    expect(within(board).queryByText(/Min-Max/i)).toBeNull();

    // Expand button invokes Player Details callback
    fireEvent.click(screen.getByRole('button', { name: 'Open Player Details' }));
    expect(onOpenDetails).toHaveBeenCalledTimes(1);

    // Find the first twin player in the available pool
    const draftSnap = backend.draftSnapshot(MOCK_AAA_ID);
    const twin = draftSnap.derived!.availablePlayers.find((p) => p.siblingGroupId)!;
    const sibling = draftSnap.derived!.availablePlayers.find(
      (p) => p.siblingGroupId === twin.siblingGroupId && p.id !== twin.id,
    )!;

    // Clicking the card opens Details Modal and does NOT draft directly (D21)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Open details for ${twin.name}`) }));
    const dialog = screen.getByRole('dialog', { name: `Player details: ${twin.name}` });
    expect(dialog).toBeTruthy();
    expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.lastLivePick).toBeNull();
    // Modal shows sibling auto-slot preview chip
    expect(within(dialog).getByText(new RegExp(`Sibling ${sibling.name}`))).toBeTruthy();

    // Confirming "Draft to <coaches>" drafts BOTH twins onto the board
    fireEvent.click(within(dialog).getByRole('button', { name: /^Draft to / }));
    // If the twin happened to have a practice conflict, confirm the conflict modal too
    const conflictDialog = screen.queryByRole('dialog', { name: 'Practice day conflict' });
    if (conflictDialog) {
      fireEvent.click(within(conflictDialog).getByRole('button', { name: /^Draft to / }));
    }

    // The sibling card pops up (M): the twin waits until the commissioner drafts them to the team.
    const sibCard = await screen.findByRole('dialog', { name: 'Sibling' });
    expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.takenPlayerIds.has(sibling.id)).toBe(false);
    const sibItems = within(within(sibCard).getByRole('list', { name: 'Siblings to draft' })).getAllByRole('listitem');
    expect(sibItems).toHaveLength(1);
    expect(sibItems[0].textContent).toContain(sibling.name);
    fireEvent.click(within(sibCard).getByRole('button', { name: /^Draft .+ to .+ ›$/ }));

    await waitFor(() => {
      const latest = backend.draftSnapshot(MOCK_AAA_ID).derived!;
      expect(latest.takenPlayerIds.has(twin.id)).toBe(true);
      expect(latest.takenPlayerIds.has(sibling.id)).toBe(true);
    });
    expect(screen.queryByRole('dialog', { name: 'Sibling' })).toBeNull();

    // Both names appear on the board grid
    expect(within(board).getByText(twin.name)).toBeTruthy();
    expect(within(board).getByText(sibling.name)).toBeTruthy();

    // Undo last pick asks confirmation naming BOTH twins and removes them atomically
    fireEvent.click(screen.getByRole('button', { name: /Undo last pick/ }));
    const undoDialog = screen.getByRole('dialog', { name: 'Undo last pick' });
    expect(undoDialog.textContent).toContain(twin.name);
    expect(undoDialog.textContent).toContain(sibling.name);
    fireEvent.click(within(undoDialog).getByRole('button', { name: 'Confirm undo' }));
    await waitFor(() => {
      const latest = backend.draftSnapshot(MOCK_AAA_ID).derived!;
      expect(latest.takenPlayerIds.has(twin.id)).toBe(false);
      expect(latest.takenPlayerIds.has(sibling.id)).toBe(false);
    });
  });

  it('triggers Practice day conflict confirmation modal using "Draft to <coaches>" and logs override when confirmed', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER });
    showBoardView();
    const snap = backend.draftSnapshot(MOCK_AAA_ID);
    const onClockCol = snap.columns.find((c) => c.team.id === snap.derived!.nextTurn!.teamId)!;
    const expectedLabel = `Draft to ${onClockCol.coachLastNames}`;
    expect(expectedLabel).not.toMatch(/Team \d+/);
    const conflicted = snap.derived!.availablePlayers.find((p) =>
      p.unavailableDays.includes(onClockCol.practiceDay),
    )!;
    expect(conflicted).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: `Open details for ${conflicted.name} (practice day conflict)` }),
    );
    const detailsDialog = screen.getByRole('dialog', { name: `Player details: ${conflicted.name}` });
    fireEvent.click(within(detailsDialog).getByRole('button', { name: expectedLabel }));

    // Conflict modal appears with "Draft to <coaches>"; cancelling does NOT draft
    const conflictDialog = screen.getByRole('dialog', { name: 'Practice day conflict' });
    expect(within(conflictDialog).getByRole('button', { name: expectedLabel })).toBeTruthy();
    fireEvent.click(within(conflictDialog).getByRole('button', { name: 'Pick someone else' }));
    expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.takenPlayerIds.has(conflicted.id)).toBe(false);

    // Re-open and confirm override
    fireEvent.click(
      screen.getByRole('button', { name: `Open details for ${conflicted.name} (practice day conflict)` }),
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: expectedLabel }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Practice day conflict' })).getByRole('button', {
        name: expectedLabel,
      }),
    );

    await waitFor(() => {
      const latest = backend.draftSnapshot(MOCK_AAA_ID).derived!;
      expect(latest.takenPlayerIds.has(conflicted.id)).toBe(true);
      expect(latest.lastLivePick?.conflictOverride).toBe(true);
    });
    // The drafted kid's cell keeps a red outline for the practice-day conflict (M); other cells don't.
    const slot = backend.draftSnapshot(MOCK_AAA_ID).derived!.lastLivePick!;
    const cell = screen.getByRole('region', { name: 'Draft board' }).querySelector(`[data-slot="${slot.round}-${slot.teamId}"]`) as HTMLElement;
    await waitFor(() => expect(cell.getAttribute('data-conflict')).toBe('true'));
    expect(cell.style.boxShadow).toContain('rgb(220, 38, 38)'); // #DC2626
    expect(cell.getAttribute('title')).toMatch(/^Can’t make \w+ practice$/);
    expect(screen.getByRole('region', { name: 'Draft board' }).querySelectorAll('[data-conflict]')).toHaveLength(1);
  });

  it('rejects a stale conflict confirmation if the turn moved on and lets the commissioner dismiss the error', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER });
    const snap = backend.draftSnapshot(MOCK_AAA_ID);
    const onClockTeam = snap.config!.teams.find((t) => t.id === snap.derived!.nextTurn!.teamId)!;
    const conflicted = snap.derived!.availablePlayers.find((p) =>
      p.unavailableDays.includes(onClockTeam.practiceDay),
    )!;
    const otherPlayer = snap.derived!.availablePlayers.find(
      (p) => p.id !== conflicted.id && !p.siblingGroupId,
    )!;

    // Open conflict modal on pick #1
    fireEvent.click(
      screen.getByRole('button', { name: `Open details for ${conflicted.name} (practice day conflict)` }),
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Draft to / }));
    const conflictDialog = screen.getByRole('dialog', { name: 'Practice day conflict' });

    // Meanwhile, pick #1 happens elsewhere so the turn advances
    await act(async () => {
      await backend.draftCommands(MOCK_AAA_ID).makePick(otherPlayer.id);
    });

    // Confirming the stale conflict modal must NOT draft conflicted onto the next team
    fireEvent.click(within(conflictDialog).getByRole('button', { name: /^Draft to / }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/moved on/i);
    });
    expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.takenPlayerIds.has(conflicted.id)).toBe(false);

    // Command error banner can be dismissed
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('exports faithful Full Division Backup JSON straight from stored draft.backup records', () => {
    const downloadSpy = vi.spyOn(downloadFile, 'downloadTextFile').mockImplementation(() => {});
    const fixture = buildAaaFixture({ phase: 'drafting', teamCount: 4, rounds: 17 });
    const seedBackend = createMockBackend({ signedInAs: MOCK_COMMISSIONER, divisions: [fixture] });
    const seedSnap = seedBackend.draftSnapshot(MOCK_AAA_ID).derived!;
    const pickedPlayer = seedSnap.availablePlayers.find((p) => !p.siblingGroupId)!;
    const secondPlayer = seedSnap.availablePlayers.find(
      (p) => p.id !== pickedPlayer.id && !p.siblingGroupId,
    )!;
    const firstTurn = seedSnap.nextTurn!;
    fixture.picks.push(
      {
        n: firstTurn.nextPickNumber,
        round: firstTurn.round,
        teamId: firstTurn.teamId,
        playerId: pickedPlayer.id,
        by: 'other.commish@example.com',
        at: 1700000123456,
      },
      {
        n: firstTurn.nextPickNumber + 1,
        round: firstTurn.round,
        teamId: firstTurn.teamId, // wrong team — triggers integrity issue; backup must still include it
        playerId: secondPlayer.id,
        by: 'other.commish@example.com',
        at: 1700000999999,
      },
    );

    const backend = createMockBackend({ signedInAs: MOCK_COMMISSIONER, divisions: [fixture] });
    const hooks = createMockHooks(backend);
    render(
      <AppHooksProvider hooks={hooks}>
        <LiveDraftScreen divisionId={MOCK_AAA_ID} />
      </AppHooksProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const modal = screen.getByRole('dialog', { name: 'Export draft data' });
    fireEvent.click(within(modal).getByRole('button', { name: /Full Division Backup \(JSON\)/ }));

    expect(downloadSpy).toHaveBeenCalledTimes(1);
    const [, content] = downloadSpy.mock.calls[0];
    const parsed = JSON.parse(content);
    expect(parsed.picks).toHaveLength(2);
    expect(parsed.picks[0].by).toBe('other.commish@example.com');
    expect(parsed.picks[0].at).toBe(1700000123456);
    expect(parsed.picks[1].playerId).toBe(secondPlayer.id);
    expect(parsed.picks[1].at).toBe(1700000999999);
    expect(parsed.preDraft).toEqual(fixture.preDraft);
  });

  it('supports Available Players search (name, pitcher, catcher, new, free-day) and Card/List toggle with zero filter chips', () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER });
    const pool = screen.getByRole('region', { name: 'Available players' });
    const search = within(pool).getByRole('searchbox', { name: 'Search available players' });
    const available = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers;

    // Free-day keyword "mon" excludes players unavailable on MON
    const monUnavailable = available.find((p) => p.unavailableDays.includes('MON'))!;
    const monFree = available.find((p) => !p.unavailableDays.includes('MON'))!;
    fireEvent.change(search, { target: { value: 'mon' } });
    expect(within(pool).queryByText(monUnavailable.name)).toBeNull();
    expect(within(pool).getByText(monFree.name)).toBeTruthy();

    // "catcher" keyword filters to catchers only
    const nonCatcher = available.find((p) => !p.isCatcher)!;
    const catcher = available.find((p) => p.isCatcher)!;
    fireEvent.change(search, { target: { value: 'catcher' } });
    expect(within(pool).queryByText(nonCatcher.name)).toBeNull();
    expect(within(pool).getByText(catcher.name)).toBeTruthy();

    // "pitcher" keyword excludes "Cannot Pitch" players
    const nonPitcher = available.find((p) => p.pitcherStatus === 'Cannot Pitch')!;
    const pitcher = available.find((p) => p.pitcherStatus === 'Pitched')!;
    fireEvent.change(search, { target: { value: 'pitcher' } });
    expect(within(pool).queryByText(nonPitcher.name)).toBeNull();
    expect(within(pool).getByText(pitcher.name)).toBeTruthy();

    // "new" keyword filters to newToDivision players only
    const returning = available.find((p) => !p.newToDivision)!;
    const newcomer = available.find((p) => p.newToDivision)!;
    fireEvent.change(search, { target: { value: 'new' } });
    expect(within(pool).queryByText(returning.name)).toBeNull();
    expect(within(pool).getByText(newcomer.name)).toBeTruthy();

    // Switch to List view
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.click(within(pool).getByRole('button', { name: 'List view' }));
    expect(within(pool).getByText('OVR')).toBeTruthy();
  });

  it('updates post-draft team names and reacts to offline status', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER });
    showBoardView();
    fireEvent.click(screen.getByRole('button', { name: 'Team names' }));
    const modal = screen.getByRole('dialog', { name: 'Edit team names' });
    fireEvent.change(within(modal).getByLabelText('Team 1 name'), { target: { value: 'Cardinals' } });
    fireEvent.click(within(modal).getByRole('button', { name: 'Save team names' }));

    await waitFor(() => {
      expect(within(screen.getByRole('region', { name: 'Draft board' })).getByText('Cardinals')).toBeTruthy();
    });

    // Live shows a pulsing green dot (M); offline replaces it.
    expect(screen.getByRole('status').textContent).toBe('Live');
    expect(screen.getByRole('status').querySelector('[data-live-dot="true"]')).toBeTruthy();
    act(() => backend.setOffline(true));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Offline'));
    expect(screen.getByRole('status').querySelector('[data-live-dot]')).toBeNull();
  });

  it('shows IntegrityBanner and disables drafting when integrityIssues exist during drafting', () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER });
    // A pre-draft slot for a player who no longer exists (unscored players no longer pause picks, M).
    const div = backend.division(MOCK_AAA_ID)!;
    div.preDraft = [...div.preDraft, { slotKey: makeSlotKey(3, 'team-3'), round: 3, teamId: 'team-3', playerId: 'p-gone', by: MOCK_COMMISSIONER, at: 0 }];
    act(() => backend.tick());
    expect(screen.getByRole('alert').textContent).toContain('Draft integrity issue — live picks are paused');

    const first = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0];
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Open details for ${first.name}`) }));
    const dialog = screen.getByRole('dialog', { name: `Player details: ${first.name}` });
    expect(within(dialog).queryByRole('button', { name: /^Draft to / })).toBeNull();
  });
});

describe('LiveDraftScreen — Coach Live View (D19, D22)', () => {
  it('renders read-only board without commissioner controls, shows Available Players with scores & specialNeeds, and Close-only Details Modal', () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COACH, mode: 'coach' });

    // Coach identity pill present; NO commissioner controls; NO "My team" panel
    expect(screen.getByText(/Coach Okafor · Team 3/)).toBeTruthy();
    expect(screen.getByText(/View only/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Undo last pick/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Team names' })).toBeNull();
    expect(screen.queryByText(/My team/i)).toBeNull();

    // Available Players panel includes scores and specialNeeds in Details Modal (D14, D19)
    const snap = backend.draftSnapshot(MOCK_AAA_ID);
    const specialPlayer = snap.derived!.availablePlayers.find((p) => p.specialNeeds.length > 0)!;
    expect(specialPlayer).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Open details for ${specialPlayer.name}`) }));
    const dialog = screen.getByRole('dialog', { name: `Player details: ${specialPlayer.name}` });
    expect(within(dialog).getByText(specialPlayer.specialNeeds)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
    // Coach MUST NEVER see a Draft button (D22)
    expect(within(dialog).queryByRole('button', { name: /^Draft to / })).toBeNull();
  });
});

describe('LiveDraftScreen — before the draft (M: Initiate pre-draft and Start draft)', () => {
  it('shows only Initiate pre-draft and Start draft (no Re-roll seed or preview boilerplate), warns about missing pitching, and can start anyway (M)', async () => {
    const onOpenDetails = vi.fn();
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review', onOpenPlayerDetails: onOpenDetails });
    // The buttons sit at the end of the Round 1 order line; no separate card above the board (M).
    const orderLine = screen.getByRole('region', { name: 'Round 1 order' });
    const bar = within(orderLine).getByRole('group', { name: 'Before the draft' });
    expect(screen.queryByRole('region', { name: 'Before the draft' })).toBeNull();

    expect(within(bar).queryByRole('button', { name: /Re-roll tie-break seed/ })).toBeNull();
    expect(within(bar).queryByText(/Board preview\. Start draft checks/)).toBeNull();
    expect(within(bar).getByRole('button', { name: /Initiate pre-draft/ })).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Start draft ›' })).toBeTruthy();

    const p = backend.division(MOCK_AAA_ID)!.players[5];
    p.pitcherStatus = '';
    p.speedP = null;
    p.strikesP = null;
    act(() => backend.tick());

    fireEvent.click(within(bar).getByRole('button', { name: 'Start draft ›' }));
    let dialog = screen.getByRole('dialog', { name: 'Get ready to draft' });
    expect(within(dialog).getByText(`1 player needs a pitching score: ${p.name}`)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Start draft now' })).toBeNull();
    expect((within(dialog).getByRole('button', { name: 'Start anyway' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fix scores ›' }));
    expect(onOpenDetails).toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole('group', { name: 'Before the draft' })).getByRole('button', { name: 'Start draft ›' }));
    dialog = screen.getByRole('dialog', { name: 'Get ready to draft' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start anyway' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.phase).toBe('drafting'));
    expect(screen.queryByRole('group', { name: 'Before the draft' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Before the draft' })).toBeNull();
  });

  it('does not list completely unscored players twice under missing pitching in the Start draft checklist', () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    const div = backend.division(MOCK_AAA_ID)!;
    const blank = div.players[4];
    Object.assign(blank, {
      name: 'Blank Kid',
      powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '',
    });
    const noPitch = div.players[5];
    Object.assign(noPitch, { name: 'NoPitch Kid', pitcherStatus: '', speedP: null, strikesP: null });
    act(() => backend.tick());

    const bar = within(screen.getByRole('region', { name: 'Round 1 order' })).getByRole('group', { name: 'Before the draft' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Start draft ›' }));
    const dialog = screen.getByRole('dialog', { name: 'Get ready to draft' });
    expect(within(dialog).getByText('1 player has no scores yet: Blank Kid. They rank at the bottom.')).toBeTruthy();
    expect(within(dialog).getByText('1 player needs a pitching score: NoPitch Kid')).toBeTruthy();

    noPitch.pitcherStatus = 'Cannot Pitch';
    act(() => backend.tick());
    expect(within(dialog).getByText('All scored players have a pitching score or "Cannot Pitch"')).toBeTruthy();
  });

  it('coaches never see the pre-draft controls', () => {
    renderLiveDraft({ signedInAs: MOCK_COACH, mode: 'coach', phase: 'review' });
    expect(screen.queryByRole('group', { name: 'Before the draft' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Before the draft' })).toBeNull();
  });
});

describe('LiveDraftScreen — Issue #49 redesign (order line, green next pick, current-round numbers, 2-line coach headers)', () => {
  it('rolls the order line left after each pick, drops picked teams, shows Round N+1 next at end of round, and shows +N overflow', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting', teamCount: 4 });
    showBoardView();
    const div = backend.division(MOCK_AAA_ID)!;
    // Clear pre-draft so all 4 teams pick in Round 1.
    div.preDraft = [];
    act(() => backend.tick());

    const snap = () => backend.draftSnapshot(MOCK_AAA_ID);
    const labelOf = (teamId: string) => snap().columns.find((c) => c.team.id === teamId)!.coachLastNames;
    const r1Order = [...snap().derived!.currentRoundOrder];
    expect(r1Order).toHaveLength(4);

    // Pick 1/4: team 0 on clock (green), team 1 on deck, teams 2 & 3 trailing.
    const orderRegion = screen.getByRole('region', { name: 'Draft order' });
    expect(orderRegion.textContent).toContain('R1 · pick 1/4');
    // The round and pick count stand out as a navy pill (M).
    const pickCount = within(orderRegion).getByTestId('order-pick-count');
    expect(pickCount.textContent).toBe('R1 · pick 1/4');
    expect(pickCount.style.background).toBe('rgb(31, 58, 104)');
    expect(within(orderRegion).getByTestId('order-on-clock').textContent).toBe(`▶ ${labelOf(r1Order[0])} · on the clock`);
    expect(within(orderRegion).getByTestId('order-on-deck').textContent).toBe(`${labelOf(r1Order[1])} · on deck`);
    expect(orderRegion.textContent).toContain(labelOf(r1Order[2]));
    expect(orderRegion.textContent).toContain(labelOf(r1Order[3]));

    const makeNonSiblingPick = async () => {
      const player = snap().derived!.availablePlayers.find((p) => !p.siblingGroupId)!;
      await act(async () => {
        expect((await backend.draftCommands(MOCK_AAA_ID).makePick(player.id, { conflictOverride: true })).ok).toBe(true);
      });
      return player;
    };

    // After pick 1: team 0 drops off, team 1 slides onto the clock, team 2 becomes on deck.
    await makeNonSiblingPick();
    expect(orderRegion.textContent).toContain('R1 · pick 2/4');
    expect(within(orderRegion).getByTestId('order-on-clock').textContent).toBe(`▶ ${labelOf(r1Order[1])} · on the clock`);
    expect(within(orderRegion).getByTestId('order-on-deck').textContent).toBe(`${labelOf(r1Order[2])} · on deck`);
    expect(orderRegion.textContent).not.toContain(labelOf(r1Order[0]));

    // Pick 2 and pick 3 -> now at last pick of Round 1 (4/4): shows "Round 2 next".
    await makeNonSiblingPick();
    await makeNonSiblingPick();
    expect(orderRegion.textContent).toContain('R1 · pick 4/4');
    expect(within(orderRegion).getByTestId('order-on-clock').textContent).toBe(`▶ ${labelOf(r1Order[3])} · on the clock`);
    expect(within(orderRegion).getByTestId('order-next-round').textContent).toBe('Round 2 next');
    expect(within(orderRegion).queryByTestId('order-on-deck')).toBeNull();

    // 12-team division shows +N overflow chip when teams exceed visible pills.
    cleanup();
    renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting', teamCount: 12 });
    showBoardView();
    const bigOrder = screen.getByRole('region', { name: 'Draft order' });
    expect(within(bigOrder).getByTestId('order-overflow').textContent).toMatch(/^\+\d+$/);
  });

  it('shows green next-pick cell and pick numbers 1..N in the current round only (skipping coach’s kids and finished/future rounds)', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting', teamCount: 4 });
    showBoardView();
    const div = backend.division(MOCK_AAA_ID)!;
    // Place a coach's kid on team-1 in Round 1 so team-1 skips R1 and R1 has 3 live picks (1, 2, 3).
    const r1Kid = div.players.find((p) => !p.siblingGroupId)!;
    div.preDraft = [{ slotKey: '1-team-1', round: 1, teamId: 'team-1', playerId: r1Kid.id, by: MOCK_COMMISSIONER, at: 1 }];
    // Make team-2 single-coach to verify 1-line vs 2-line coach headers.
    div.config.teams.find((t) => t.id === 'team-2')!.coaches = [div.config.teams.find((t) => t.id === 'team-2')!.coaches[0]];
    act(() => backend.tick());

    const snap = () => backend.draftSnapshot(MOCK_AAA_ID);
    const board = screen.getByRole('region', { name: 'Draft board' });

    // Coach headers: Team 1 has 2 lines, Team 2 has 1 line; long names never split mid-word and expose full names via title.
    const team1Header = board.querySelector('[data-team-coaches="team-1"]') as HTMLElement;
    const team2Header = board.querySelector('[data-team-coaches="team-2"]') as HTMLElement;
    expect(team1Header.children).toHaveLength(2);
    expect(team2Header.children).toHaveLength(1);
    expect(team1Header.getAttribute('title')).toContain('Subramanian');
    expect(team1Header.style.overflowWrap).toBe('');
    for (const child of Array.from(team1Header.children) as HTMLElement[]) {
      expect(child.style.whiteSpace).toBe('nowrap');
      expect(child.style.overflow).toBe('hidden');
      expect(child.style.textOverflow).toBe('ellipsis');
      expect(child.style.textTransform).toBe('uppercase'); // coach names in capitals (M)
    }

    const r1Order = [...snap().derived!.currentRoundOrder];
    expect(r1Order).toHaveLength(3);
    expect(r1Order).not.toContain('team-1');

    // Coach's kid cell in R1 shows just the name (no ★) and NO pick number; it can't be dragged once drafting.
    const kidCell = board.querySelector('[data-slot="1-team-1"]')!;
    expect(kidCell.textContent).toBe(r1Kid.name);
    expect(kidCell.getAttribute('data-round-pick')).toBeNull();
    expect(kidCell.getAttribute('draggable')).toBeNull();

    // Next pick cell (pick #1) is green with number 1; upcoming R1 cells have 2 and 3.
    const firstCell = board.querySelector(`[data-slot="1-${r1Order[0]}"]`) as HTMLElement;
    expect(firstCell.getAttribute('data-on-clock')).toBe('true');
    expect(firstCell.getAttribute('data-round-pick')).toBe('1');
    expect(firstCell.style.background).toBe('rgb(220, 252, 231)'); // #DCFCE7
    expect(firstCell.style.boxShadow).toContain('rgb(22, 163, 74)'); // #16A34A
    expect((firstCell.firstElementChild as HTMLElement).style.background).toBe('rgb(22, 163, 74)');
    expect(firstCell.textContent).toBe('1');
    // The on-the-clock team's coaches light up green too (M); no one else's.
    const onClockCoaches = board.querySelector(`[data-team-coaches="${r1Order[0]}"]`) as HTMLElement;
    expect(onClockCoaches.getAttribute('data-on-clock')).toBe('true');
    expect(onClockCoaches.style.background).toBe('rgb(22, 163, 74)');
    expect(board.querySelectorAll('[data-team-coaches][data-on-clock]')).toHaveLength(1);

    expect(board.querySelector(`[data-slot="1-${r1Order[1]}"]`)!.getAttribute('data-round-pick')).toBe('2');
    // Upcoming numbers pop (M): white circle, navy ring and number.
    const upcomingPill = board.querySelector(`[data-slot="1-${r1Order[1]}"]`)!.firstElementChild as HTMLElement;
    expect(upcomingPill.style.color).toBe('rgb(31, 58, 104)'); // BRAND.navy
    expect(upcomingPill.style.border).toContain('rgb(31, 58, 104)');
    expect(board.querySelector(`[data-slot="1-${r1Order[2]}"]`)!.getAttribute('data-round-pick')).toBe('3');
    // Future round (R2) has NO pick numbers.
    expect(board.querySelector('[data-round="2"] [data-round-pick]')).toBeNull();

    // Pick #1: player name fills the cell and corner number 1 stays; pick #2 turns green.
    const p1 = snap().derived!.availablePlayers.find((p) => !p.siblingGroupId)!;
    await act(async () => {
      expect((await backend.draftCommands(MOCK_AAA_ID).makePick(p1.id, { conflictOverride: true })).ok).toBe(true);
    });
    const pickedFirst = board.querySelector(`[data-slot="1-${r1Order[0]}"]`)!;
    expect(pickedFirst.textContent).toContain(p1.name);
    expect(within(pickedFirst as HTMLElement).getByTestId(`corner-pick-1-${r1Order[0]}`).textContent).toBe('1');
    // Full player name, never cut (M): wraps to a second line instead of an ellipsis.
    const nameEl = within(pickedFirst as HTMLElement).getByTestId(`cell-name-1-${r1Order[0]}`);
    expect(nameEl.textContent).toBe(p1.name);
    expect(nameEl.getAttribute('title')).toBe(p1.name);
    expect(nameEl.style.whiteSpace).toBe('normal');
    expect(nameEl.style.textOverflow).toBe('');
    expect(nameEl.style.overflow).toBe('');
    const secondCell = board.querySelector(`[data-slot="1-${r1Order[1]}"]`) as HTMLElement;
    expect(secondCell.getAttribute('data-on-clock')).toBe('true');
    expect(secondCell.style.background).toBe('rgb(220, 252, 231)');

    // Finish R1 (2 more picks) -> R1 is now finished (no numbers), R2 has numbers 1..4.
    for (let i = 0; i < 2; i++) {
      const p = snap().derived!.availablePlayers.find((x) => !x.siblingGroupId)!;
      await act(async () => {
        expect((await backend.draftCommands(MOCK_AAA_ID).makePick(p.id, { conflictOverride: true })).ok).toBe(true);
      });
    }
    expect(snap().derived!.currentRound).toBe(2);
    expect(board.querySelector('[data-round="1"] [data-round-pick]')).toBeNull();
    expect(board.querySelectorAll('[data-round="2"] [data-round-pick]')).toHaveLength(4);
  });

  it('grows the order line visible team count as the bar widens (measures real chip widths)', () => {
    const teamIds = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8'];
    const names: Record<string, string> = {
      t1: 'Carver/Doyle',
      t2: 'Walsh',
      t3: 'Lindgren/Brooks',
      t4: 'Okafor/Reyes',
      t5: 'Patel',
      t6: 'Kim/Chen',
      t7: 'Rivera',
      t8: 'Nguyen',
    };

    let barWidth = 600;
    let resizeCb: ResizeObserverCallback | null = null;
    const origRO = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCb = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const clientWidthSpy = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === 'Draft order' ? barWidth : 0;
    });
    const offsetWidthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const text = this.textContent ?? '';
      if (this.tagName === 'STRONG') return 120;
      if (this.getAttribute('data-testid') === 'order-on-clock') return 260;
      if (this.getAttribute('data-testid') === 'order-on-deck') return 160;
      if (text.length > 0) return 100;
      return 0;
    });

    try {
      render(
        <RoundOrderLine
          round={1}
          totalRounds={10}
          currentRoundOrder={teamIds}
          upcomingTeamIds={teamIds}
          teamLabel={(id) => names[id]}
        />,
      );

      const bar = screen.getByRole('region', { name: 'Draft order' });
      // At 600px (568px inner): prefix(120) + 9 + clock(260) + 9 + deck(160) + 9 + overflow(32) = 599 > 568 -> 1 chip (+7)
      // At 640px (608px inner): fits clock + deck (+6)
      expect(within(bar).getByTestId('order-overflow').textContent).toBe('+7');

      barWidth = 640;
      act(() => resizeCb?.([], {} as ResizeObserver));
      expect(within(bar).getByTestId('order-overflow').textContent).toBe('+6');
      expect(within(bar).getByTestId('order-on-deck').textContent).toBe('Walsh · on deck');

      // At 1000px (968px inner): fits clock + deck + 3 more trailing chips (+3)
      barWidth = 1000;
      act(() => resizeCb?.([], {} as ResizeObserver));
      expect(within(bar).getByTestId('order-overflow').textContent).toBe('+3');
      expect(bar.textContent).toContain('Lindgren/Brooks');
      expect(bar.textContent).toContain('Okafor/Reyes');
      expect(bar.textContent).toContain('Patel');
      expect(bar.textContent).not.toContain('Kim/Chen');

      // At 1400px (1368px inner): fits all 8 teams, no +N badge
      barWidth = 1400;
      act(() => resizeCb?.([], {} as ResizeObserver));
      expect(within(bar).queryByTestId('order-overflow')).toBeNull();
      expect(bar.textContent).toContain('Nguyen');
    } finally {
      clientWidthSpy.mockRestore();
      offsetWidthSpy.mockRestore();
      globalThis.ResizeObserver = origRO;
    }
  });
});

describe('LiveDraftScreen — coaches suggest from the board (M)', () => {
  it('a coach opens a player and suggests a round, into the commissioner’s inbox; nothing after the lock', async () => {
    const NOW = Date.UTC(2027, 2, 1, 17, 0);
    let now = NOW;
    const backend = createMockBackend({
      now: () => now,
      signedInAs: MOCK_COACH,
      divisions: [buildAaaFixture({ now: NOW, phase: 'review', teamCount: 4, rounds: 17 })],
    });
    render(
      <AppHooksProvider hooks={createMockHooks(backend)}>
        <LiveDraftScreen divisionId={MOCK_AAA_ID} mode="coach" />
      </AppHooksProvider>,
    );
    const player = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0];
    const before = backend.draftSnapshot(MOCK_AAA_ID).roundSuggestions.length;

    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^Open details for ${player.name}`) })[0]);
    const details = screen.getByRole('dialog', { name: `Player details: ${player.name}` });
    expect(within(details).queryByRole('button', { name: /^Draft to / })).toBeNull();
    fireEvent.click(within(details).getByRole('button', { name: 'Suggest round' }));

    const suggest = screen.getByRole('dialog', { name: `Suggest round for ${player.name}` });
    fireEvent.click(within(suggest).getByRole('button', { name: /Send|Submit|Suggest/ }));
    await waitFor(() => expect(backend.draftSnapshot(MOCK_AAA_ID).roundSuggestions).toHaveLength(before + 1));
    expect(backend.draftSnapshot(MOCK_AAA_ID).roundSuggestions.at(-1)).toMatchObject({ playerId: player.id });

    // After the lock the board is view only: the card has no Suggest round.
    act(() => {
      now = backend.division(MOCK_AAA_ID)!.config.coachLockAt!;
      backend.tick();
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Suggest round for ${player.name}` })).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^Open details for ${player.name}`) })[0]);
    const after = screen.getByRole('dialog', { name: `Player details: ${player.name}` });
    expect(within(after).queryByRole('button', { name: 'Suggest round' })).toBeNull();
  });
});

describe('LiveDraftScreen — round screen and Round | Board switch (M)', () => {
  it('opens a live round on the round screen: numbered diamonds, on the clock, On deck / In the hole, picks fill in', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting', teamCount: 4 });
    const div = backend.division(MOCK_AAA_ID)!;
    div.preDraft = [];
    act(() => backend.tick());
    const snap = () => backend.draftSnapshot(MOCK_AAA_ID);
    const labelOf = (teamId: string) => snap().columns.find((c) => c.team.id === teamId)!.coachLastNames;
    const order = [...snap().derived!.currentRoundOrder];

    const stage = screen.getByRole('region', { name: 'Round 1 picks' });
    expect(screen.queryByRole('region', { name: 'Draft board' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Draft order' })).toBeNull();
    const track = within(stage).getByRole('list', { name: 'Round 1 pick track' });
    expect(within(track).getAllByRole('listitem')).toHaveLength(4);
    expect(within(track).getByRole('listitem', { name: 'Pick 1, on the clock' })).toBeTruthy();
    expect(stage.textContent).toContain('Round 1 · Pick 1 of 4');
    expect(within(stage).getByRole('heading').textContent!.replace(/\s/g, '')).toBe(labelOf(order[0]).replace(/\s/g, ''));

    const rows = () => within(within(stage).getByRole('list', { name: 'Round 1 pick order' })).getAllByRole('listitem');
    expect(rows()[0].textContent).toContain('On the clock');
    expect(rows()[1].textContent).not.toContain('On deck');
    // On deck and In the hole are cards under the team on the clock (M).
    expect(within(stage).getByRole('group', { name: 'On deck' }).textContent).toContain(labelOf(order[1]).split('/').join(' / '));
    expect(within(stage).getByRole('group', { name: 'In the hole' }).textContent).toContain(labelOf(order[2]).split('/').join(' / '));

    const pick = snap().derived!.availablePlayers.find((p) => !p.siblingGroupId)!;
    await act(async () => {
      expect((await backend.draftCommands(MOCK_AAA_ID).makePick(pick.id, { conflictOverride: true })).ok).toBe(true);
    });
    await waitFor(() => expect(within(track).getByRole('listitem', { name: 'Pick 1, picked' })).toBeTruthy());
    expect(rows()[0].textContent).toContain(pick.name);
    expect(stage.textContent).toContain('Round 1 · Pick 2 of 4');
  });

  it('Round | Board switches between the round screen and the grid, per person', () => {
    renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting' });
    const view = screen.getByRole('group', { name: 'View' });
    expect(within(view).getByRole('button', { name: 'Round' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(view).getByRole('button', { name: 'Board' }));
    expect(screen.getByRole('region', { name: 'Draft board' })).toBeTruthy();
    expect(screen.queryByTestId('round-stage')).toBeNull();
    fireEvent.click(within(view).getByRole('button', { name: 'Round' }));
    expect(screen.getByTestId('round-stage')).toBeTruthy();
  });

  it('coaches see the same round screen with their team tagged YOU, and can switch to Board', () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COACH, mode: 'coach' });
    const stage = screen.getByTestId('round-stage');
    const youTeam = backend.draftSnapshot(MOCK_AAA_ID).viewer.teamId!;
    expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.currentRoundOrder).toContain(youTeam);
    expect(within(stage).getAllByText('YOU').length).toBeGreaterThan(0);
    fireEvent.click(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name: 'Board' }));
    expect(screen.getByRole('region', { name: 'Draft board' })).toBeTruthy();
  });

  it('keeps the grid behind the sibling card when a sibling waits after the round’s last pick', async () => {
    const { backend } = renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'drafting', teamCount: 4 });
    const div = backend.division(MOCK_AAA_ID)!;
    div.preDraft = [];
    act(() => backend.tick());
    const cmds = () => backend.draftCommands(MOCK_AAA_ID);
    for (let i = 0; i < 3; i++) {
      const p = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers.find((x) => !x.siblingGroupId)!;
      await act(async () => {
        expect((await cmds().makePick(p.id, { conflictOverride: true })).ok).toBe(true);
      });
    }
    expect(screen.getByTestId('round-stage')).toBeTruthy();
    const twin = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers.find((x) => x.siblingGroupId)!;
    await act(async () => {
      expect((await cmds().makePick(twin.id, { conflictOverride: true })).ok).toBe(true);
    });
    const d = backend.draftSnapshot(MOCK_AAA_ID).derived!;
    expect(d.pendingSiblings).not.toBeNull();
    expect(d.nextTurn!.round).toBe(2);
    await screen.findByRole('dialog', { name: 'Sibling' });
    expect(screen.queryByTestId('round-stage')).toBeNull();
    expect(screen.getByRole('region', { name: 'Draft board' })).toBeTruthy();
  });

  it('shows no switch before the draft starts', () => {
    renderLiveDraft({ signedInAs: MOCK_COMMISSIONER, phase: 'review' });
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    expect(screen.queryByTestId('round-stage')).toBeNull();
  });
});
