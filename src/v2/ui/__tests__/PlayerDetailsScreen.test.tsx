// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
import { suggestCoachKids } from '../review/coachKidSuggest';
import { PlayerDetailsScreen } from '../review/PlayerDetailsScreen';

afterEach(() => cleanup());

const NOW = Date.UTC(2027, 2, 1, 17, 0);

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
  const backend = createMockBackend({
    now: () => now,
    divisions: [fixture],
    signedInAs: opts.signedInAs ?? MOCK_COMMISSIONER,
  });
  const hooks = createMockHooks(backend);
  const view = render(
    <AppHooksProvider hooks={hooks}>
      <PlayerDetailsScreen divisionId={MOCK_AAA_ID} mode={opts.mode} now={() => now} readSpreadsheet={opts.readSpreadsheet} />
    </AppHooksProvider>,
  );
  return { backend, view };
}

describe('PlayerDetailsScreen (D10, D11, D13, D18, D20)', () => {
  it('supports Move to Round, ▲/▼ re-ranking, crossing badge, raw score preservation, and Undo (D13)', async () => {
    const { backend } = renderDetails();
    const initialPool = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool;
    const target = initialPool[initialPool.length - 1]; // bottom round
    const originalRaw = target.rawOverall!;

    // Move bottom player to Round 1 via Move-to-Round select
    const select = screen.getByLabelText(`Move ${target.name} to round`);
    fireEvent.change(select, { target: { value: '1' } });

    await waitFor(() => {
      const updated = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool.find((p) => p.id === target.id)!;
      expect(updated.fullPoolProjectedRound).toBe(1);
      expect(updated.rawOverall).toBe(originalRaw); // raw never changes
    });

    // "Moved ↑N" tag (eval rank → now) and the moved counter appear
    const movedTag = screen.getByText(/^Moved ↑\d+$/);
    expect(movedTag.getAttribute('title')).toMatch(/^Eval rank \d+ → now \d+/);
    expect(screen.getByText('1 player moved by the commissioner')).toBeTruthy();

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

  it('shows the eval sheet columns in sheet order, with only All / New / Siblings / Needs scores filters', () => {
    renderDetails();
    const table = screen.getByRole('table', { name: 'Player details' });
    const groups = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    const order = ['#', 'PLAYER', 'HITTING', 'FIELDING', 'THROWING', 'BASERUNNING', 'PITCHING', 'CATCHING', 'GAME IQ', 'FIELD POSITION', 'NOTES', 'RANKING'];
    const idx = order.map((g) => groups.indexOf(g));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    for (const sub of ['Power', 'Contact', 'Infield', 'Outfield', 'Accuracy', 'Aggr.', 'Pitcher', 'Strikes', 'Catcher', 'Awareness', 'Maturity']) {
      expect(groups).toContain(sub);
    }
    for (const gone of ['MIN-MAX', 'PRIOR TEAM', 'POTENTIAL DRAFT PICK']) expect(groups).not.toContain(gone);

    const filters = screen.getAllByRole('button', { pressed: false }).concat(screen.getAllByRole('button', { pressed: true }));
    const labels = filters.map((b) => b.textContent ?? '');
    expect(labels.some((l) => l.startsWith('All '))).toBe(true);
    expect(labels.some((l) => l.startsWith('Needs scores'))).toBe(true);
    for (const gone of ['Pitchers', 'Catchers', 'Coach flags']) expect(labels.some((l) => l.startsWith(gone))).toBe(false);
  });

  it('has no Export CSV, Teams & coaches or Start draft buttons (they live on the tabs / Draft board)', () => {
    renderDetails();
    for (const name of ['Export CSV', 'Teams & coaches', 'Start draft ›']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('lets a coach submit & remove a 2-tap round suggestion before lock, and becomes view-only after lock (D20)', async () => {
    const { backend } = renderDetails({ signedInAs: MOCK_COACH, mode: 'coach' });
    const firstPlayer = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool[0];

    expect(screen.getByText(/Suggestions close in/)).toBeTruthy();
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
    expect(screen.getByText(/Locked for coaches since/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Suggest change/ })).toBeNull();
    expect(screen.getAllByText('View only').length).toBeGreaterThan(0);
  });

  it('lets commissioners triage suggestions in the Most-Flagged inbox and Lock now', async () => {
    const { backend } = renderDetails();
    const p2 = backend.division(MOCK_AAA_ID)!.players[1];
    backend.division(MOCK_AAA_ID)!.suggestions = [
      { id: 'flag-1', playerId: p2.id, suggestedRound: 1, note: 'Top arm', coachEmail: MOCK_COACH, status: 'open', at: NOW },
    ];
    backend.tick();

    await waitFor(() => expect(screen.getByRole('button', { name: /Coach flags \(1 open\)/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Coach flags \(1 open\)/ }));
    const inbox = screen.getByRole('region', { name: 'Most-Flagged Inbox' });
    expect(within(inbox).getByText(new RegExp(p2.name))).toBeTruthy();
    fireEvent.click(within(inbox).getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.suggestions[0].status).toBe('resolved'));

    // Lock now button locks coaches early while commissioner stays able to edit
    fireEvent.click(screen.getByRole('button', { name: 'Lock now' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.coachLockedEarly).toBe(true));
    expect(screen.getByText(/Locked early for coaches/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Edit / }).length).toBeGreaterThan(0);
  });

  it('auto-suggests coach’s kids with sibling grouping and confirms pre-draft in 1 click', async () => {
    const { backend } = renderDetails({ teamCount: 3, rounds: 3 });
    const div = backend.division(MOCK_AAA_ID)!;
    // Give two siblings Team 1's unique coach last name ("Subramanian")
    div.players[2].name = 'Jordan Subramanian';
    div.players[2].siblingGroupId = 'fam-sub';
    div.players[7].name = 'Taylor Subramanian';
    div.players[7].siblingGroupId = 'fam-sub';
    backend.tick();

    const derived = backend.draftSnapshot(MOCK_AAA_ID).derived!;
    const matches = suggestCoachKids(derived.pool, div.config.teams, div.config.rounds, derived.board, derived.takenPlayerIds);
    expect(matches.some((m) => m.teamId === 'team-1' && m.players.length === 2)).toBe(true);

    await waitFor(() => expect(screen.getByRole('button', { name: /Coach’s Kids & Pre-Draft/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Coach’s Kids & Pre-Draft/ }));
    const panel = screen.getByRole('region', { name: "Coach's kids and pre-draft slots" });
    expect(within(panel).getByText(/Jordan Subramanian/)).toBeTruthy();
    expect(within(panel).getByText(/Taylor Subramanian/)).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: 'Confirm pre-draft' }));
    await waitFor(() => {
      const placed = backend.division(MOCK_AAA_ID)!.preDraft;
      expect(placed.some((x) => x.playerId === div.players[2].id && x.teamId === 'team-1')).toBe(true);
      expect(placed.some((x) => x.playerId === div.players[7].id && x.teamId === 'team-1')).toBe(true);
    });
  });

  it('walks 5-stage transitions (Review → Board set up → Open to coaches) and supports ▲/▼ re-ranking', async () => {
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false });
    expect(screen.getByText('Stage 1/5 · Review')).toBeTruthy();

    // ▲ button moves #2 player up to #1
    const second = backend.draftSnapshot(MOCK_AAA_ID).derived!.pool[1];
    fireEvent.click(screen.getByRole('button', { name: `Move ${second.name} up` }));
    await waitFor(() => expect(backend.draftSnapshot(MOCK_AAA_ID).derived!.pool[0].id).toBe(second.id));

    // Move to Stage 2 (Board set up)
    fireEvent.click(screen.getByRole('button', { name: 'Move to Board set up ›' }));
    await waitFor(() => {
      expect(screen.getByText('Stage 2/5 · Board set up')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Open to coaches ›' }) as HTMLButtonElement).disabled).toBe(false);
    });

    // Open to coaches (Stage 3)
    fireEvent.click(screen.getByRole('button', { name: 'Open to coaches ›' }));
    await waitFor(() => expect(screen.getByText('Stage 3/5 · Open to coaches')).toBeTruthy());
  });

  it('restricts Edit modal to 7 order-neutral fields during an emergency stop with live picks', async () => {
    const { backend } = renderDetails({ signedInAs: MOCK_SUPER_ADMIN, teamCount: 3, rounds: 3 });
    const cmd = backend.draftCommands(MOCK_AAA_ID);
    await cmd.startDraft();
    await cmd.makePick(backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0].id, { conflictOverride: true });
    await cmd.stopDraft();

    const p = backend.draftSnapshot(MOCK_AAA_ID).derived!.availablePlayers[0];
    await waitFor(() => expect(screen.getByText(/Emergency stop \(live picks exist\)/)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: `Edit ${p.name}` }));
    const editDialog = screen.getByRole('dialog', { name: `Edit ${p.name}` });
    expect(within(editDialog).queryByLabelText('Hit Power')).toBeNull();
    fireEvent.change(within(editDialog).getByLabelText('Scouting notes'), { target: { value: 'Emergency note' } });
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Save player' }));

    await waitFor(() =>
      expect(backend.division(MOCK_AAA_ID)!.players.find((x) => x.id === p.id)?.notes).toBe('Emergency note'),
    );
  });

  it('imports prior-season evals by season: newest season wins, older fills gaps (S5)', async () => {
    const HEADER = 'Player Name,Unavailable,Power,Contact,Infield,Outfield,Accuracy,Power,Speed,Aggresiveness,Pitcher,Speed,Strikes,Catcher';
    let sheet: string[][] = [];
    const { backend } = renderDetails({ phase: 'setup', coachesCanView: false, readSpreadsheet: async () => sheet });
    const existing = backend.draftSnapshot(MOCK_AAA_ID).backup!.players[0];
    const fileInput = screen.getByLabelText('Import prior-season evals spreadsheet');
    const upload = async (rows: string[], season: string) => {
      sheet = [HEADER, ...rows].map((r) => r.split(','));
      fireEvent.change(fileInput, { target: { files: [new File(['x'], 'evals.csv')] } });
      const preview = await screen.findByRole('region', { name: 'Players import preview' });
      fireEvent.change(within(preview).getByLabelText('Eval season'), { target: { value: season } });
      return preview;
    };

    // Spring 2026 first: updates the existing player and adds a new one.
    let preview = await upload([`${existing.name},,5,5,5,5,5,5,5,5,No,,,No`, 'New Kid,,3,3,3,3,3,3,3,3,No,,,No'], '2026_SPRING');
    expect(within(preview).getByLabelText('Import summary').textContent).toContain('1 new · 1 updated');
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply import' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Players import preview' })).toBeNull());

    // Then the older Spring 2025: the existing player keeps 2026 ratings; a 2025-only player fills the gap.
    preview = await upload([`${existing.name},,1,1,1,1,1,1,1,1,No,,,No`, 'Gap Year,,4,4,4,4,4,4,4,4,No,,,No'], '2025_SPRING');
    expect(within(preview).getByLabelText('Import summary').textContent).toContain('1 new · 0 updated with these ratings · 1 kept (a newer season is already loaded)');
    fireEvent.click(within(preview).getByRole('button', { name: 'Apply import' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Players import preview' })).toBeNull());

    const players = backend.draftSnapshot(MOCK_AAA_ID).backup!.players;
    expect(players.find((p) => p.id === existing.id)).toMatchObject({ powerH: 5, evalSeasonId: '2026_SPRING', scoreSource: 'Spring 2026 evals' });
    expect(players.find((p) => p.name === 'Gap Year')).toMatchObject({ powerH: 4, evalSeasonId: '2025_SPRING' });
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
});
