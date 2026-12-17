// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ENROLLMENT_SOURCE } from '../../core';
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
import { PlayerDetailsScreen } from '../review/PlayerDetailsScreen';

afterEach(() => cleanup());

const NOW = Date.UTC(2027, 2, 1, 17, 0);

/** Drags one Player details row onto another (HTML5 drag and drop). */
function dragRow(fromId: string, toId: string) {
  const dataTransfer = { effectAllowed: '', setData: () => undefined, getData: () => fromId };
  fireEvent.dragStart(screen.getByTestId(`player-row-${fromId}`), { dataTransfer });
  fireEvent.dragOver(screen.getByTestId(`player-row-${toId}`), { dataTransfer });
  fireEvent.drop(screen.getByTestId(`player-row-${toId}`), { dataTransfer });
}

function renderDetails(opts: {
  signedInAs?: string;
  mode?: 'commissioner' | 'coach';
  phase?: 'setup' | 'review' | 'drafting';
  coachesCanView?: boolean;
  withOpenItems?: boolean;
  now?: number;
  teamCount?: number;
  rounds?: number;
  readSpreadsheet?: (file: File) => Promise<string[][]>;
  mutate?: (fixture: ReturnType<typeof buildAaaFixture>) => void;
} = {}) {
  const now = opts.now ?? NOW;
  const fixture = buildAaaFixture({
    now: NOW,
    phase: opts.phase ?? 'review',
    coachesCanView: opts.coachesCanView ?? true,
    withOpenItems: opts.withOpenItems ?? false,
  });
  const teamCount = opts.teamCount ?? 4;
  const rounds = opts.rounds ?? 3;
  fixture.config.teams = fixture.config.teams.slice(0, teamCount);
  fixture.config.rounds = rounds;
  fixture.players = fixture.players.slice(0, teamCount * rounds);
  fixture.preDraft = [];
  fixture.suggestions = [];
  opts.mutate?.(fixture);
  const backend = createMockBackend({
    now: () => now,
    divisions: [fixture],
    signedInAs: opts.signedInAs ?? MOCK_COMMISSIONER,
  });
  const hooks = createMockHooks(backend);
  const view = render(
    <AppHooksProvider hooks={hooks}>
      <PlayerDetailsScreen divisionId={MOCK_AAA_ID} mode={opts.mode} readSpreadsheet={opts.readSpreadsheet} />
    </AppHooksProvider>,
  );
  return { backend, view };
}

describe('PlayerDetailsScreen (D10, D11, D13, D18, D20)', () => {
  it('re-ranks by dragging a row, keeps raw scores, shows the Moved tag, and undoes from it (D13)', async () => {
    const { backend } = renderDetails();
    const initialPool = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    const target = initialPool[initialPool.length - 1]; // bottom round
    const originalRaw = target.rawOverall!;
    // No ▲/▼ or round picker: commissioners drag (M).
    expect(screen.queryByRole('button', { name: `Move ${target.name} up` })).toBeNull();
    expect(screen.queryByLabelText(`Move ${target.name} to round`)).toBeNull();

    // Drag the bottom player onto the top row
    dragRow(target.id, initialPool[0].id);

    await waitFor(() => {
      const updated = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === target.id)!;
      expect(updated.fullPoolRank).toBe(0);
      expect(updated.fullPoolProjectedRound).toBe(1);
      expect(updated.rawOverall).toBe(originalRaw); // raw never changes
    });

    // "Moved ↑N" tag (eval rank → now) appears; there's no moved counter (M)
    const movedTag = screen.getByText(/^Moved ↑\d+ ✕$/);
    expect(movedTag.getAttribute('title')).toMatch(/^Eval rank \d+ → now \d+/);
    expect(screen.queryByText(/moved by the commissioner/)).toBeNull();

    // Undo restores original round. The button stays disabled until the move's save settles
    // (the backend can update first), so wait for it rather than clicking a disabled button.
    const undo = screen.getByRole('button', { name: `Undo adjustment for ${target.name}` }) as HTMLButtonElement;
    await waitFor(() => expect(undo.disabled).toBe(false));
    fireEvent.click(undo);
    await waitFor(() => {
      const restored = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === target.id)!;
      expect(restored.commishAdjustment).toBeUndefined();
    });
    await waitFor(() => expect(screen.queryByText(/moved by the commissioner/)).toBeNull());
    expect(screen.queryByText(/^Moved [↑↓]/)).toBeNull();
  });

  it('dragging down lands below the target, so #1 → #2 swaps and the last rank is reachable (D13)', async () => {
    const { backend } = renderDetails();
    const pool = () => backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    const [first, second] = pool();
    dragRow(first.id, second.id);
    await waitFor(() => expect(pool().find((p) => p.id === first.id)!.fullPoolRank).toBe(1));

    const top = pool()[0];
    const last = pool()[pool().length - 1];
    dragRow(top.id, last.id);
    await waitFor(() => expect(pool().find((p) => p.id === top.id)!.fullPoolRank).toBe(pool().length - 1));
  });

  it('drags an unscored player up: they take the average of their new neighbours and still need scores (M)', async () => {
    let unscoredId = '';
    const { backend } = renderDetails({
      mutate: (f) => {
        unscoredId = f.players[0].id;
        Object.assign(f.players[0], { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' });
      },
    });
    const pool = () => backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    expect(pool()[pool().length - 1].id).toBe(unscoredId); // at the bottom
    const [first, second] = pool();

    dragRow(unscoredId, second.id); // dropped between #1 and #2
    await waitFor(() => expect(pool().find((p) => p.id === unscoredId)!.fullPoolRank).toBe(1));
    const moved = pool().find((p) => p.id === unscoredId)!;
    expect(moved.effectiveRating).toBeCloseTo((first.effectiveRating! + second.effectiveRating!) / 2, 3);
    expect(moved.rawOverall).toBeNull();
    const row = screen.getByTestId(`player-row-${unscoredId}`);
    expect(within(row).getByText('Missing scores')).toBeTruthy();

    // ✕ on the Moved tag puts them back at the bottom.
    const undo = within(row).getByRole('button', { name: `Undo adjustment for ${moved.name}` }) as HTMLButtonElement;
    await waitFor(() => expect(undo.disabled).toBe(false)); // the drag's save has settled
    fireEvent.click(undo);
    await waitFor(() => expect(pool()[pool().length - 1].id).toBe(unscoredId));
  });

  it('drops onto the first unplaced row to land below the last rated player, ignores drops on later unplaced rows, and handles exact-zero drag targets', async () => {
    const unplacedIds: string[] = [];
    const { backend } = renderDetails({
      mutate: (f) => {
        const blank = { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' };
        const names = ['Amy Alpha', 'Ben Beta', 'Cam Gamma'];
        for (let i = 0; i < 3; i++) {
          Object.assign(f.players[i], { ...blank, name: names[i] });
          unplacedIds.push(f.players[i].id);
        }
      },
    });
    const pool = () => backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    // 9 rated (0..8), 3 unplaced A–Z (9: Amy, 10: Ben, 11: Cam).
    expect(pool().slice(9).map((p) => p.id)).toEqual(unplacedIds);

    // Dropping onto the second unplaced row (Ben) is ignored (no-op).
    dragRow(unplacedIds[2], unplacedIds[1]);
    expect(backend.division(MOCK_AAA_ID)!.players.find((p) => p.id === unplacedIds[2])!.commishAdjustment).toBeUndefined();

    // Dropping Cam onto the first unplaced row (Amy) lands Cam right below the last rated player (rank 9).
    dragRow(unplacedIds[2], unplacedIds[0]);
    await waitFor(() => expect(pool().find((p) => p.id === unplacedIds[2])!.fullPoolRank).toBe(9));
    expect(pool().find((p) => p.id === unplacedIds[2])!.effectiveRating).not.toBeNull();

    // Dropping the top rated player onto Amy (still the first unplaced row) puts them below Cam (rank 9).
    const topId = pool()[0].id;
    dragRow(topId, unplacedIds[0]);
    await waitFor(() => expect(pool().find((p) => p.id === topId)!.fullPoolRank).toBe(9));
    expect(pool().slice(10).map((p) => p.id)).toEqual([unplacedIds[0], unplacedIds[1]]);

    // Exact-zero midpoint drag target still places an unscored player instead of snapping back unplaced.
    cleanup();
    let zeroUnscoredId = '';
    let lowId = '';
    const zeroSetup = renderDetails({
      teamCount: 2,
      rounds: 2,
      mutate: (f) => {
        const flatOne = { powerH: 1, contactH: 1, infieldF: 1, outfieldF: 1, accuracyT: 1, powerT: 1, speedB: 1, aggrB: 1, speedP: 1, strikesP: 1, pitcherStatus: 'Pitched', newToDivision: true };
        Object.assign(f.players[0], { ...flatOne, commishAdjustment: 0.2 }); // effective = 0.2
        Object.assign(f.players[1], { ...flatOne, commishAdjustment: -0.2 }); // effective = -0.2
        lowId = f.players[1].id;
        Object.assign(f.players[2], { powerH: 5, contactH: 5, infieldF: 5, outfieldF: 5, accuracyT: 5, powerT: 5, speedB: 5, aggrB: 5, speedP: 5, strikesP: 5, pitcherStatus: 'Pitched', newToDivision: false });
        Object.assign(f.players[3], { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' });
        zeroUnscoredId = f.players[3].id;
      },
    });
    dragRow(zeroUnscoredId, lowId); // drops between 0.2 and -0.2 (midpoint 0)
    await waitFor(() => {
      const p = zeroSetup.backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((x) => x.id === zeroUnscoredId)!;
      expect(p.fullPoolRank).toBe(2);
      expect(p.effectiveRating).not.toBeNull();
    });
  });

  it('accepting a coach Suggest Round flag moves an unscored player to that round', async () => {
    let unscoredId = '';
    const { backend } = renderDetails({
      mutate: (f) => {
        const u = f.players[f.players.length - 1];
        unscoredId = u.id;
        Object.assign(u, { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' });
        f.suggestions = [{ id: 'flag-u', playerId: u.id, suggestedRound: 1, note: 'Move up', coachEmail: MOCK_COACH, status: 'open', at: NOW }];
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Review queue/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Coach flags \(1 open\)/ }));
    const inbox = screen.getByRole('region', { name: 'Most-Flagged Inbox' });
    fireEvent.click(within(inbox).getByRole('button', { name: 'Move to R1' }));

    await waitFor(() => {
      const moved = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === unscoredId)!;
      expect(moved.fullPoolProjectedRound).toBe(1);
      expect(moved.rawOverall).toBeNull();
    });
  });

  it('keeps an adjustment that nets to no move undoable, as an Adjusted tag (D13)', async () => {
    let adjustedId = '';
    const { backend } = renderDetails({
      mutate: (f) => {
        const top = f.players[0];
        adjustedId = top.id;
        top.commishAdjustment = 0.0001;
      },
    });
    const player = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === adjustedId)!;
    const undo = screen.getByRole('button', { name: `Undo adjustment for ${player.name}` });
    expect(undo.textContent).toBe('Adjusted ✕');
    fireEvent.click(undo);
    await waitFor(() =>
      expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === adjustedId)!.commishAdjustment).toBeUndefined(),
    );
  });

  it('shows the eval sheet columns in sheet order, with only All and Needs scores filters', () => {
    renderDetails();
    const table = screen.getByRole('table', { name: 'Player details' });
    const groups = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    const order = ['#', 'PLAYER', 'HITTING', 'FIELDING', 'THROWING', 'BASERUNNING', 'PITCHING', 'CATCHING', 'GAME IQ', 'FIELD POSITION', 'NOTES'];
    const idx = order.map((g) => groups.indexOf(g));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    for (const gone of ['RANKING', 'Overall', 'Proj. Rd', 'Scores from']) expect(groups).not.toContain(gone);
    for (const sub of ['Power', 'Contact', 'Infield', 'Outfield', 'Accuracy', 'Aggr.', 'Pitcher', 'Strikes', 'Catcher', 'Awareness', 'Maturity']) {
      expect(groups).toContain(sub);
    }
    for (const gone of ['MIN-MAX', 'PRIOR TEAM', 'POTENTIAL DRAFT PICK']) expect(groups).not.toContain(gone);

    const filterGroup = screen.getByRole('group', { name: 'Filter players' });
    const labels = within(filterGroup)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    expect(labels).toHaveLength(2);
    expect(labels[0]).toMatch(/^All /);
    expect(labels[1]).toMatch(/^Needs scores/);
    for (const gone of ['New to', 'Siblings', 'Pitchers', 'Catchers', 'Coach flags']) {
      expect(labels.some((l) => l.startsWith(gone))).toBe(false);
    }
  });

  it('shows Needs scores in orange while any player is missing scores, and plain once everyone is scored (M)', () => {
    const chip = () => screen.getAllByRole('button').find((b) => (b.textContent ?? '').startsWith('Needs scores'))!;
    renderDetails({
      mutate: (f) =>
        Object.assign(f.players[0], { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' }),
    });
    expect(chip().textContent).toBe('Needs scores (1)');
    expect(chip().style.color).toBe('rgb(180, 83, 9)'); // warnOrange
    cleanup();
    renderDetails();
    expect(chip().textContent).toBe('Needs scores (0)');
    expect(chip().style.color).not.toBe('rgb(180, 83, 9)');
  });

  it('has no Export CSV, Teams & coaches, Start draft or Back to draft board buttons (they live on the tabs / Draft board)', () => {
    renderDetails();
    for (const name of ['Export CSV', 'Teams & coaches', 'Start draft ›', '‹ Back to draft board']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('lets a coach submit & remove a 2-tap round suggestion before lock, and becomes view-only after lock (D20)', async () => {
    const { backend } = renderDetails({ signedInAs: MOCK_COACH, mode: 'coach' });
    const firstPlayer = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool[0];

    expect(screen.queryByRole('button', { name: 'Start draft ›' })).toBeNull();

    // Submit 2-tap suggestion
    fireEvent.click(screen.getByRole('button', { name: `Suggest change for ${firstPlayer.name}` }));
    const dialog = screen.getByRole('dialog', { name: `Suggest round for ${firstPlayer.name}` });
    fireEvent.click(within(dialog).getByRole('button', { name: 'R2' }));
    fireEvent.change(within(dialog).getByPlaceholderText(/Pitched strongly/i), { target: { value: 'Great glove' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suggest R2' }));

    await waitFor(() =>
      expect(backend.division(MOCK_AAA_ID)!.suggestions.some((s) => s.playerId === firstPlayer.id && s.note === 'Great glove')).toBe(true),
    );

    // After coach lock: view-only, no Suggest change buttons
    cleanup();
    const lockedNow = backend.division(MOCK_AAA_ID)!.config.coachLockAt! + 1_000;
    renderDetails({ signedInAs: MOCK_COACH, mode: 'coach', now: lockedNow });
    expect(screen.queryByRole('button', { name: /Suggest change/ })).toBeNull();
    expect(screen.getAllByText('View only').length).toBeGreaterThan(0);
  });

  it('lets commissioners triage suggestions in the Most-Flagged inbox, and still edit once coaches are locked', async () => {
    const { backend } = renderDetails();
    const p2 = backend.division(MOCK_AAA_ID)!.players[1];
    backend.division(MOCK_AAA_ID)!.suggestions = [
      { id: 'flag-1', playerId: p2.id, suggestedRound: 1, note: 'Top arm', coachEmail: MOCK_COACH, status: 'open', at: NOW },
    ];
    backend.tick();

    await waitFor(() => expect(screen.getByRole('button', { name: /Review queue/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Review queue/ }));
    fireEvent.click(screen.getByRole('button', { name: /Coach flags \(1 open\)/ }));
    const inbox = screen.getByRole('region', { name: 'Most-Flagged Inbox' });
    expect(within(inbox).getByText(new RegExp(p2.name))).toBeTruthy();
    fireEvent.click(within(inbox).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.suggestions[0].status).toBe('resolved'));

    // Locking coaches early (from the stage tracker) leaves the commissioner able to edit
    await backend.draftCommands(MOCK_AAA_ID).setCoachLockedEarly(true);
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.coachLockedEarly).toBe(true));
    expect(screen.getAllByRole('button', { name: /^Edit / }).length).toBeGreaterThan(0);
  });

  it('has no Coach’s Kids panel: coaches’ kids are set up on the Draft board', () => {
    renderDetails();
    expect(screen.queryByRole('button', { name: /Coach’s Kids/ })).toBeNull();
  });

  it('supports drag re-ranking before the division is opened to coaches', async () => {
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false });
    // Dragging #2 onto #1 moves them to the top
    const [first, second] = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    dragRow(second.id, first.id);
    await waitFor(() => expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.pool[0].id).toBe(second.id));
  });

  it('restricts Edit modal to 7 order-neutral fields during an emergency stop with live picks', async () => {
    const { backend } = renderDetails({ signedInAs: MOCK_SUPER_ADMIN, teamCount: 3, rounds: 3 });
    const cmd = backend.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    await cmd.makePick(backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0].id, { conflictOverride: true });
    await cmd.stopDraft();

    const p = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0];
    await waitFor(() => expect(screen.getByRole('button', { name: `Edit ${p.name}` })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: `Edit ${p.name}` }));
    const editDialog = screen.getByRole('dialog', { name: `Edit ${p.name}` });
    expect(within(editDialog).queryByLabelText('Hit Power')).toBeNull();
    fireEvent.change(within(editDialog).getByLabelText('Scouting notes'), { target: { value: 'Emergency note' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Save player' }));

    await waitFor(() =>
      expect(backend.division(MOCK_AAA_ID)!.players.find((x) => x.id === p.id)?.notes).toBe('Emergency note'),
    );
  });

  it('builds players from three sheets: pre-season, then the two seasons before, post-season (M)', async () => {
    const HEADER = 'Player Name,Unavailable,Power,Contact,Infield,Outfield,Accuracy,Power,Speed,Aggresiveness,Pitcher,Speed,Strikes,Catcher';
    let sheet: string[][] = [];
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false, readSpreadsheet: async () => sheet });
    const existing = backend.draftSnapshot(MOCK_AAA_ID).backup!.players[0];
    const fileInput = screen.getByLabelText('Import prior-season evals spreadsheet');
    const upload = async (rows: string[], season: string) => {
      sheet = [HEADER, ...rows].map((r) => r.split(','));
      fireEvent.change(fileInput, { target: { files: [new File(['x'], 'evals.csv')] } });
      const preview = await screen.findByRole('region', { name: 'Players import preview' });
      const apply = within(preview).getByRole('button', { name: 'Apply import' }) as HTMLButtonElement;
      // No default sheet: Apply waits until the commissioner says which sheet this is.
      expect(apply.disabled).toBe(true);
      const select = within(preview).getByLabelText('Eval season') as HTMLSelectElement;
      expect([...select.options].filter((o) => o.value).map((o) => o.textContent)).toEqual([
        'Spring 2027 – pre-season',
        'Fall 2026 – post-season',
        'Spring 2026 – post-season',
      ]);
      fireEvent.change(select, { target: { value: season } });
      expect(apply.disabled).toBe(false);
      return preview;
    };
    const applyAndClose = async (preview: HTMLElement) => {
      fireEvent.click(within(preview).getByRole('button', { name: 'Apply import' }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Players import preview' })).toBeNull());
    };

    // Fall 2026 post-season: updates the existing player and adds a new one.
    let preview = await upload([`${existing.name},,4,4,4,4,4,4,4,4,No,,,No`, 'New Kid,,3,3,3,3,3,3,3,3,No,,,No'], '2026_FALL');
    expect(within(preview).getByLabelText('Import summary').textContent).toContain('1 new · 1 updated');
    await applyAndClose(preview);

    // Spring 2026 post-season (older): only fills in a player Fall 2026 doesn't have.
    preview = await upload([`${existing.name},,1,1,1,1,1,1,1,1,No,,,No`, 'Gap Year,,2,2,2,2,2,2,2,2,No,,,No'], '2026_SPRING');
    expect(within(preview).getByLabelText('Import summary').textContent).toContain('1 new · 0 updated with these ratings · 1 kept (a newer season is already loaded)');
    await applyAndClose(preview);

    // Spring 2027 pre-season (newest): wins for the kids it has.
    preview = await upload([`${existing.name},,5,5,5,5,5,5,5,5,No,,,No`], '2027_SPRING');
    await applyAndClose(preview);

    const players = backend.draftSnapshot(MOCK_AAA_ID).backup!.players;
    expect(players.find((p) => p.id === existing.id)).toMatchObject({
      powerH: 5,
      evalSeasonId: '2027_SPRING',
      scoreSource: 'Spring 2027 – pre-season evals',
    });
    expect(players.find((p) => p.name === 'New Kid')).toMatchObject({ powerH: 3, evalSeasonId: '2026_FALL' });
    expect(players.find((p) => p.name === 'Gap Year')).toMatchObject({ powerH: 2, evalSeasonId: '2026_SPRING' });

    // Sheets to upload: each sheet's file, size and how many players use its scores (M).
    fireEvent.click(screen.getByRole('button', { name: /Sheets · 3\/4/ }));
    const uploaded = screen.getByRole('region', { name: 'Sheets to upload' });
    await waitFor(() =>
      expect(within(uploaded).getByTestId('upload-2027_SPRING').textContent).toMatch(/Spring 2027 – pre-season.*evals\.csv · 1 player · .* · scores used for 1 player$/),
    );
    expect(within(uploaded).getByTestId('upload-2026_FALL').textContent).toMatch(/evals\.csv · 2 players/);
    expect(within(uploaded).getByTestId('upload-2026_SPRING').textContent).toMatch(/evals\.csv · 2 players · .* · scores used for 1 player$/);
    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
    expect(backend.division(MOCK_AAA_ID)!.config.uploads?.['2027_SPRING']).toMatchObject({ fileName: 'evals.csv', count: 1 });
    const row = screen.getByTestId(`player-row-${existing.id}`);
    expect(within(row).getByText("Pre '27").getAttribute('title')).toBe('Spring 2027 – pre-season evals');
  });

  it('shows Sheets · 4/4 ✓ in the header and opens all 4 rows expanded in the drawer (M)', () => {
    const rec = (fileName: string) => ({ fileName, count: 12, at: NOW, by: 'pat.commissioner@example.com' });
    renderDetails({
      mutate: (f) => {
        f.config.uploads = {
          '2027_SPRING': rec('spring27.csv'),
          '2026_FALL': rec('fall26.xlsx'),
          '2026_SPRING': rec('spring26.csv'),
          enrollment: rec('enrollment.csv'),
        };
      },
    });
    const trigger = screen.getByRole('button', { name: /Sheets · 4\/4 ✓/ });
    expect(screen.queryByRole('region', { name: 'Sheets to upload' })).toBeNull();
    fireEvent.click(trigger);
    const box = screen.getByRole('region', { name: 'Sheets to upload' });
    expect(box.textContent).toContain('✓ 4 of 4 sheets uploaded');
    const items = within(box).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    for (const li of items) expect(within(li).getByLabelText('Uploaded').textContent).toBe('✓');
    // No numbered list, so a copy never reads "1. 1)".
    expect(box.querySelector('ol')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
    expect(screen.queryByRole('region', { name: 'Sheets to upload' })).toBeNull();
  });

  it('lists the sheets to upload as a to-do, and an Upload button pre-picks its sheet (M)', async () => {
    const HEADER = 'Player Name,Unavailable,Power,Contact,Infield,Outfield,Accuracy,Power,Speed,Aggresiveness,Pitcher,Speed,Strikes,Catcher';
    const sheet = [HEADER, 'Pill Kid,,3,3,3,3,3,3,3,3,No,,,No'].map((r) => r.split(','));
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false, readSpreadsheet: async () => sheet });
    fireEvent.click(screen.getByRole('button', { name: /Sheets ·/ }));
    const todo = screen.getByRole('region', { name: 'Sheets to upload' });
    expect(todo.textContent).toContain('Please upload the below to prepare the player details:');
    expect(within(todo).getAllByRole('listitem').map((li) => li.textContent?.match(/^\d\) [^U]*?(evals|Enrollment)/)?.[0])).toEqual([
      '1) Spring 2027 – pre-season evals',
      '2) Fall 2026 – post-season evals',
      '3) Spring 2026 – post-season evals',
      '4) Enrollment',
    ]);
    expect(within(screen.getByTestId('upload-2026_FALL')).getByLabelText('Not uploaded')).toBeTruthy();
    // The old header buttons are gone: the list is the one place to upload.
    expect(screen.queryByRole('button', { name: 'Import evals' })).toBeNull();

    fireEvent.click(within(todo).getByRole('button', { name: 'Upload Fall 2026 – post-season evals' }));
    fireEvent.change(screen.getByLabelText('Import prior-season evals spreadsheet'), { target: { files: [new File(['x'], 'fall.csv')] } });
    const preview = await screen.findByRole('region', { name: 'Players import preview' });
    expect((within(preview).getByLabelText('Eval season') as HTMLSelectElement).value).toBe('2026_FALL');
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply import' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Players import preview' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /Sheets ·/ }));
    const reopened = screen.getByRole('region', { name: 'Sheets to upload' });
    await waitFor(() => expect(within(screen.getByTestId('upload-2026_FALL')).getByLabelText('Uploaded')).toBeTruthy());
    expect(within(reopened).getByRole('button', { name: 'Replace Fall 2026 – post-season evals' })).toBeTruthy();
    expect(backend.division(MOCK_AAA_ID)!.config.uploads?.['2026_FALL']).toMatchObject({ fileName: 'fall.csv', count: 1 });
  });

  it('refuses an eval sheet whose scores could not be read, instead of blanking players', async () => {
    const sheet = [['Player Name', 'Mystery A', 'Mystery B'], ['Test Kid', '5', '4']];
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false, readSpreadsheet: async () => sheet });
    const before = backend.draftSnapshot(MOCK_AAA_ID).backup!.players.length;
    fireEvent.change(screen.getByLabelText('Import prior-season evals spreadsheet'), {
      target: { files: [new File(['x'], 'evals.xlsx')] },
    });
    expect(await screen.findByText(/no scores could be read, so nothing was imported/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Players import preview' })).toBeNull();
    expect(backend.draftSnapshot(MOCK_AAA_ID).backup!.players.length).toBe(before);
  });
  it('uploads enrollment: matches names, fills Can’t play / Special needs, hides the not-enrolled, flags close names (M)', async () => {
    let sheet: string[][] = [];
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false, readSpreadsheet: async () => sheet });
    const div = backend.division(MOCK_AAA_ID)!;
    const [kept, renamed, dropped] = div.players;
    renamed.name = 'Jonathan Testkid';
    backend.tick();
    const total = div.players.length;
    const HEADER = 'Player First Name,Player Last Name,Division Name,Order Status,Unavailable Days,Special Needs,Parent Email';
    sheet = [
      HEADER,
      ...div.players
        .filter((p) => p.id !== renamed.id && p.id !== dropped.id)
        .map((p) => {
          const [first, ...last] = p.name.split(' ');
          const extra = p.id === kept.id ? 'Tuesday,Inhaler' : ',';
          return `${first},${last.join(' ')},AAA,Active,${extra},family@example.com`;
        }),
      'Jon,Testkid,AAA,Active,,,family@example.com',
    ].map((r) => r.split(','));

    fireEvent.click(screen.getByRole('button', { name: /Sheets ·/ }));
    expect(screen.getByTestId('upload-enrollment').textContent).toMatch(/Not uploaded yet$/);
    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
    fireEvent.change(screen.getByLabelText('Upload enrollment spreadsheet'), { target: { files: [new File(['x'], 'enrollment.csv')] } });
    const preview = await screen.findByRole('region', { name: 'Enrollment preview' });
    expect(within(preview).getByLabelText('Enrollment summary').textContent).toContain(`${total - 1} enrolled in AAA · ${total - 2} matched by name · 1 new (no evals)`);
    expect(preview.textContent).toContain('2 players here aren’t enrolled');
    // An edit made while the preview is open must survive Apply (the plan uses the live players).
    await backend.draftCommands(MOCK_AAA_ID).updatePlayer(kept.id, { notes: 'Edited while previewing' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply enrollment' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Enrollment preview' })).toBeNull());
    expect(backend.division(MOCK_AAA_ID)!.players.find((p) => p.id === kept.id)?.notes).toBe('Edited while previewing');
    fireEvent.click(screen.getByRole('button', { name: /Sheets ·/ }));
    await waitFor(() => expect(screen.getByTestId('upload-enrollment').textContent).toContain(`enrollment.csv · ${total - 1} enrolled`));
    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));

    const pool = () => backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    expect(pool()).toHaveLength(total - 1);
    expect(pool().some((p) => p.id === dropped.id || p.id === renamed.id)).toBe(false);
    expect(pool().find((p) => p.id === kept.id)).toMatchObject({ unavailableDays: ['TUE'], specialNeeds: 'Inhaler' });
    // No family contact data is stored.
    expect(JSON.stringify(backend.division(MOCK_AAA_ID)!.players)).not.toContain('example.com');
    expect(screen.getByText(/2 evaluated players aren’t enrolled this season/)).toBeTruthy();
    expect(screen.getByText('Name check')).toBeTruthy();

    // "Same player": Jonathan's evals come back under the enrollment name; the duplicate goes.
    fireEvent.click(screen.getByRole('button', { name: /Review queue/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Check names (1)' }));
    const checks = screen.getByRole('region', { name: 'Name checks' });
    expect(checks.textContent).toContain('Jon Testkid (enrolled) — could be Jonathan Testkid');
    fireEvent.click(within(checks).getByRole('button', { name: 'Same player' }));
    await waitFor(() => expect(pool().find((p) => p.id === renamed.id)?.name).toBe('Jon Testkid'));
    await waitFor(() => expect(pool()).toHaveLength(total - 1));
    expect(pool().find((p) => p.id === renamed.id)!.rawOverall).not.toBeNull();
    expect(screen.queryByRole('button', { name: /Check names/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
  });
  it('Check siblings after enrollment: same parent email or last name, Link and Not related; + Link siblings for misses (M)', async () => {
    let sheet: string[][] = [];
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false, readSpreadsheet: async () => sheet });
    const div = backend.division(MOCK_AAA_ID)!;
    // Synthetic names only. Unique last names everywhere except the kids under test.
    div.players.forEach((p, i) => (p.name = `Kid${i} Uniq${String.fromCharCode(65 + i)}lastname`));
    const [a, b, c, d, e, f] = div.players;
    a.name = 'Avery Quillon';
    b.name = 'Blake Quillon';
    c.name = 'Casey Wrenfield';
    d.name = 'Drew Pemberly';
    backend.tick();
    sheet = [
      'Player First Name,Player Last Name,Division Name,Parent 1 Email',
      ...div.players.map((p, i) => {
        const [first, ...last] = p.name.split(' ');
        const email = p.id === c.id || p.id === d.id ? 'shared.parent@example.com' : `parent${i}@example.com`;
        return `${first},${last.join(' ')},AAA,${email}`;
      }),
    ].map((r) => r.split(','));

    fireEvent.change(screen.getByLabelText('Upload enrollment spreadsheet'), { target: { files: [new File(['x'], 'enrollment.csv')] } });
    const preview = await screen.findByRole('region', { name: 'Enrollment preview' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply enrollment' }));

    // The check opens by itself: the parent-email family first, then the last-name one.
    const dialog = await screen.findByRole('dialog', { name: 'Check siblings' });
    const cards = within(dialog).getAllByRole('group');
    expect(cards.map((g) => g.getAttribute('aria-label'))).toEqual(['Casey Wrenfield, Drew Pemberly', 'Avery Quillon, Blake Quillon']);
    expect(cards[0].textContent).toContain('SAME PARENT EMAIL');
    expect(cards[1].textContent).toContain('SAME LAST NAME');
    // Same parent email starts ticked; same last name starts unticked, to confirm kid by kid.
    expect(within(cards[0]).getAllByRole('checkbox').map((b) => (b as HTMLInputElement).checked)).toEqual([true, true]);
    expect(within(cards[1]).getAllByRole('checkbox').map((b) => (b as HTMLInputElement).checked)).toEqual([false, false]);
    expect((within(cards[1]).getByRole('button', { name: 'Tick 2 or more to link' }) as HTMLButtonElement).disabled).toBe(true);
    // Emails are never stored.
    expect(JSON.stringify(backend.division(MOCK_AAA_ID)!.players)).not.toMatch(/example\.com|familyKeys/);

    const stored = (id: string) => backend.division(MOCK_AAA_ID)!.players.find((p) => p.id === id)!;
    fireEvent.click(within(cards[0]).getByRole('button', { name: 'Link 2 as siblings' }));
    await waitFor(() => expect(stored(c.id).siblingGroupId).toBeTruthy());
    expect(stored(d.id).siblingGroupId).toBe(stored(c.id).siblingGroupId);

    // Wait for the Link save to finish (buttons are disabled while it's pending).
    const notRelated = () =>
      within(within(dialog).getByRole('group', { name: 'Avery Quillon, Blake Quillon' })).getByRole('button', { name: 'Not related' }) as HTMLButtonElement;
    await waitFor(() => expect(notRelated().disabled).toBe(false));
    fireEvent.click(notRelated());
    await waitFor(() => expect(stored(a.id).notSiblingOf).toEqual([b.id]));
    expect(stored(a.id).siblingGroupId).toBeUndefined();
    await waitFor(() => expect(within(dialog).getByRole('status').textContent).toContain('Nothing left to check'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('button', { name: /Review queue/ })).toBeNull();

    // + Link siblings: for kids the app can't find (different last names, no shared email).
    fireEvent.click(screen.getByRole('button', { name: '+ Link siblings' }));
    const link = screen.getByRole('dialog', { name: 'Link siblings' });
    const find = within(link).getByLabelText('Find a player');
    fireEvent.change(find, { target: { value: e.name.slice(0, 6) } });
    fireEvent.click(within(link).getByRole('option', { name: `+ ${e.name}` }));
    fireEvent.change(find, { target: { value: f.name.slice(0, 6) } });
    fireEvent.click(within(link).getByRole('option', { name: `+ ${f.name}` }));
    fireEvent.click(within(link).getByRole('button', { name: 'Link 2 as siblings' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Link siblings' })).toBeNull());
    expect(stored(e.id).siblingGroupId).toBeTruthy();
    expect(stored(f.id).siblingGroupId).toBe(stored(e.id).siblingGroupId);
  });

  it('Check siblings finds same last names across eval sheets without enrollment (M)', () => {
    renderDetails({
      mutate: (fx) => {
        fx.players.forEach((p, i) => (p.name = `Kid${i} Uniq${String.fromCharCode(65 + i)}lastname`));
        fx.players[0].name = 'Avery Quillon';
        fx.players[5].name = 'Blake Quillon';
        fx.players[5].evalSeasonId = '2026_FALL';
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review queue/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Check siblings (1)' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Check siblings' });
    expect(within(dialog).getByRole('group', { name: 'Avery Quillon, Blake Quillon' })).toBeTruthy();
  });

  it('smart search: tags, pitching, rounds, days, scores and notes combine (M)', async () => {
    const { backend } = renderDetails();
    const div = backend.division(MOCK_AAA_ID)!;
    const [a, b, c] = div.players;
    Object.assign(a, { isCatcher: true, powerH: 5, pitcherStatus: 'Pitched', notes: 'Wears glasses', unavailableDays: ['TUE'] });
    Object.assign(b, { isCatcher: true, powerH: 2, pitcherStatus: 'Cannot Pitch', speedP: null, strikesP: null, notes: '', unavailableDays: [] });
    Object.assign(c, { isCatcher: false, powerH: 5, pitcherStatus: 'Can Pitch, But Did Not Pitch', notes: '', unavailableDays: [] });
    backend.tick();
    const box = screen.getByLabelText('Search players');
    const shown = (q: string) => {
      fireEvent.change(box, { target: { value: q } });
      return [a, b, c].filter((p) => screen.queryByTestId(`player-row-${p.id}`)).map((p) => p.name);
    };
    expect(shown('catcher')).toEqual(expect.arrayContaining([a.name, b.name]));
    expect(shown('catcher')).not.toContain(c.name);
    expect(shown('catcher power 5')).toEqual([a.name]);
    expect(shown('cannot pitch')).toContain(b.name);
    expect(shown('cannot pitch')).not.toContain(a.name);
    expect(shown('can pitch')).toEqual([c.name]);
    expect(shown('not tue')).toEqual([a.name]);
    expect(shown('tue')).not.toContain(a.name);
    expect(shown('glasses')).toEqual([a.name]);
    expect(shown(`${a.name.split(' ')[0].toLowerCase()} glasses`)).toEqual([a.name]);
    expect(screen.getByText(/1 match$/)).toBeTruthy();
    const round = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === a.id)!.fullPoolProjectedRound;
    expect(shown(`r${round} catcher power 5`)).toEqual([a.name]);
    expect(shown(`round ${round + 1} glasses`)).toEqual([]);
  });

  it('review drawer: falls back to Coach flags after resolving the last name check, and shows errors inside the drawer', async () => {
    const { backend } = renderDetails({
      mutate: (f) => {
        for (const p of f.players) p.enrolled = true;
        const [evaluated, flagged] = f.players;
        evaluated.name = 'Jonathan Testkid';
        evaluated.enrolled = false;
        f.players.push({
          ...evaluated,
          id: 'jon-enrolled',
          name: 'Jon Testkid',
          enrolled: true,
          scoreSource: ENROLLMENT_SOURCE,
          powerH: null,
          contactH: null,
          infieldF: null,
          outfieldF: null,
          accuracyT: null,
          powerT: null,
          speedB: null,
          aggrB: null,
          speedP: null,
          strikesP: null,
          pitcherStatus: '',
          newToDivision: true,
        });
        f.suggestions = [
          { id: 'flag-keep', playerId: flagged.id, suggestedRound: 1, note: 'Keep visible', coachEmail: MOCK_COACH, status: 'open', at: NOW },
        ];
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /Review queue/ }));
    const drawer = screen.getByRole('dialog', { name: 'Review queue' });

    // Switch to Check names and resolve the only one: pane should fall back to Coach flags (not go blank).
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check names (1)' }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Different players' }));
    await waitFor(() => expect(within(drawer).queryByRole('button', { name: /Check names/ })).toBeNull());
    expect(within(drawer).getByRole('region', { name: 'Most-Flagged Inbox' })).toBeTruthy();

    // If a save fails while the drawer is open, the error renders inside the drawer (not hidden behind it).
    backend.division(MOCK_AAA_ID)!.suggestions = [];
    fireEvent.click(within(drawer).getByRole('button', { name: 'Resolve' }));
    expect(await within(drawer).findByRole('alert')).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Dismiss error' }));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close drawer' }));
    expect(screen.queryByRole('dialog', { name: 'Review queue' })).toBeNull();
  });
});
