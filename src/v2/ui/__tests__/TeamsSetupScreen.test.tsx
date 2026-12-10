// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AppHooksProvider,
  buildAaaFixture,
  createMockBackend,
  createMockHooks,
  MOCK_AAA_ID,
  MOCK_COMMISSIONER,
} from '../../state';
import { TeamsSetupScreen } from '../setup/TeamsSetupScreen';

afterEach(() => cleanup());

const NOW = Date.UTC(2027, 2, 1, 17, 0);

function renderSetup(
  options: { phase?: 'setup' | 'review' | 'drafting'; teamCount?: number; readSpreadsheet?: (file: File) => Promise<string[][]> } = {},
) {
  const fixture = buildAaaFixture({
    now: NOW,
    phase: options.phase ?? 'review',
  });
  const count = options.teamCount ?? 3;
  fixture.config.teams = fixture.config.teams.slice(0, count);
  fixture.config.rounds = 4;
  fixture.preDraft = [];
  const backend = createMockBackend({
    now: () => NOW,
    divisions: [fixture],
    signedInAs: MOCK_COMMISSIONER,
  });
  const hooks = createMockHooks(backend);
  const view = render(
    <AppHooksProvider hooks={hooks}>
      <TeamsSetupScreen divisionId={MOCK_AAA_ID} readSpreadsheet={options.readSpreadsheet} />
    </AppHooksProvider>,
  );
  return { backend, view };
}

describe('TeamsSetupScreen (D17)', () => {
  it('sets the number of teams, fills two coach slots, saves, syncs members', async () => {
    const { backend } = renderSetup({ teamCount: 2 });

    expect(screen.getByRole('heading', { name: 'Teams & coaches' })).toBeTruthy();
    expect(screen.getByText('Subramanian/Jones')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '+ Add team' })).toBeNull();

    // Three teams: Team 3 appears with two empty coach slots.
    fireEvent.change(screen.getByLabelText('Number of teams'), { target: { value: '3' } });
    expect(screen.getByRole('row', { name: 'Team 3' })).toBeTruthy();
    expect(screen.getByLabelText('Team 3 coach 2 email')).toBeTruthy();
    expect(screen.queryByLabelText('Team 3 coach 3 email')).toBeNull();

    fireEvent.change(screen.getByLabelText('Team 3 practice day'), { target: { value: 'THU' } });
    fireEvent.change(screen.getByLabelText('Team 3 coach 1 first name'), { target: { value: 'Jamie' } });
    fireEvent.change(screen.getByLabelText('Team 3 coach 1 last name'), { target: { value: 'Rivera' } });
    fireEvent.change(screen.getByLabelText('Team 3 coach 1 email'), { target: { value: 'Jamie.Rivera@Example.com' } });
    expect(screen.getByText('Rivera')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Rounds'), { target: { value: '12' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save teams & coaches' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Saved 3 teams, 12 rounds'));

    const div = backend.division(MOCK_AAA_ID)!;
    expect(div.config.teams).toHaveLength(3);
    expect(div.config.rounds).toBe(12);
    expect(div.config.teams[2].practiceDay).toBe('THU');
    expect(div.config.teams[2].coaches).toEqual([{ firstName: 'Jamie', lastName: 'Rivera', email: 'jamie.rivera@example.com' }]);
    expect(div.members.some((m) => m.email === 'jamie.rivera@example.com' && m.roles.includes('coach'))).toBe(true);

    // Fewer teams removes the highest-numbered team on save.
    await waitFor(() => expect(screen.queryByText('You have unsaved changes to Teams & coaches.')).toBeNull());
    fireEvent.change(screen.getByLabelText('Number of teams'), { target: { value: '2' } });
    expect(screen.queryByRole('row', { name: 'Team 3' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save teams & coaches' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.teams).toHaveLength(2));

    // The tie-break seed lives on the Draft board now (M), not here.
    expect(screen.queryByRole('button', { name: 'Re-roll tie-break seed' })).toBeNull();
  });

  it('blocks a coach without a valid email, and allows at most two coaches per team', async () => {
    const { backend } = renderSetup({ teamCount: 2 });
    fireEvent.change(screen.getByLabelText('Team 2 coach 2 last name'), { target: { value: 'Nobody' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save teams & coaches' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Team 2: enter a valid email');

    const res = await backend.draftCommands(MOCK_AAA_ID).saveTeams({
      teams: backend.division(MOCK_AAA_ID)!.config.teams.map((t, i) =>
        i === 0
          ? { ...t, coaches: [1, 2, 3].map((n) => ({ firstName: 'C', lastName: `L${n}`, email: `c${n}@example.com` })) }
          : t,
      ),
      rounds: 10,
    });
    expect(res.ok).toBe(false);
    expect(res.ok ? '' : res.reason).toContain('at most 2');
  });

  it('imports teams from CSV with preview and supports Undo import (D17)', async () => {
    const { backend } = renderSetup({ teamCount: 2 });

    const csv = [
      'Team #,Practice day,Coach first name,Coach last name,Coach email',
      '1,Fri,Priya,Subramanian,pat.commissioner@example.com',
      '1,Fri,Dan,Jones,dan.jones@example.com',
      '2,Wed,Mei,Chen,mei.chen@example.com',
      '3,Tue,Raj,Patel,raj.patel@example.com',
    ].join('\n');

    const file = new File([csv], 'Teams.csv', { type: 'text/csv' });
    const input = screen.getByLabelText('Import teams spreadsheet');
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(screen.getByRole('region', { name: 'Spreadsheet import preview' })).toBeTruthy());
    expect(screen.getByText(/3 teams, 4 coaches/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Apply import' }));
    await waitFor(() => expect(screen.getByText(/Imported 3 teams from Teams.csv/)).toBeTruthy());
    expect(backend.division(MOCK_AAA_ID)!.config.teams).toHaveLength(3);

    // Undo restores the original 2 teams
    fireEvent.click(screen.getByRole('button', { name: 'Undo import' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.teams).toHaveLength(2));
  });

  it('lets the admin type freely in Number of teams and Rounds without losing teams (agy #44)', async () => {
    const { backend } = renderSetup({ teamCount: 12 });
    const teamsBox = screen.getByLabelText<HTMLInputElement>('Number of teams');
    const team3Email = () => screen.getByLabelText<HTMLInputElement>('Team 3 coach 1 email').value;
    const keepEmail = team3Email();
    expect(keepEmail).not.toBe('');

    // Clearing the box, or passing through "1" on the way to "10", removes nothing.
    fireEvent.change(teamsBox, { target: { value: '' } });
    fireEvent.change(teamsBox, { target: { value: '1' } });
    expect(screen.getAllByRole('row')).toHaveLength(13);
    expect(team3Email()).toBe(keepEmail);
    fireEvent.change(teamsBox, { target: { value: '10' } });
    expect(screen.queryByRole('row', { name: 'Team 11' })).toBeNull();
    const team12Email = backend.division(MOCK_AAA_ID)!.config.teams[11].coaches[0]?.email ?? '';

    // Going back up restores Teams 11-12 as they were, not blank teams.
    fireEvent.change(teamsBox, { target: { value: '12' } });
    expect(screen.getByLabelText<HTMLInputElement>('Team 12 coach 1 email').value).toBe(team12Email);
    fireEvent.blur(teamsBox);
    expect(teamsBox.value).toBe('12');

    // Rounds: clear, then type 8 -> 8 (not 18).
    const roundsBox = screen.getByLabelText<HTMLInputElement>('Rounds');
    fireEvent.change(roundsBox, { target: { value: '' } });
    fireEvent.change(roundsBox, { target: { value: '8' } });
    expect(roundsBox.value).toBe('8');
    fireEvent.click(screen.getByRole('button', { name: 'Save teams & coaches' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.rounds).toBe(8));
    expect(backend.division(MOCK_AAA_ID)!.config.teams).toHaveLength(12);
  });

  it('loads an imported team with 3 coaches unsaved, so the extra coach can be removed (agy #44)', async () => {
    const { backend } = renderSetup({ teamCount: 2 });
    const csv = [
      'Team #,Practice day,Coach first name,Coach last name,Coach email',
      '1,Fri,Ana,Alpha,ana.alpha@example.com',
      '1,Fri,Ben,Bravo,ben.bravo@example.com',
      '1,Fri,Cal,Charlie,cal.charlie@example.com',
      '2,Wed,Dee,Delta,dee.delta@example.com',
    ].join('\n');
    fireEvent.change(screen.getByLabelText('Import teams spreadsheet'), {
      target: { files: [new File([csv], 'Three.csv', { type: 'text/csv' })] },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply import' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Apply import' }));

    await waitFor(() => expect(screen.getByText(/Team 1 has 3 coaches/)).toBeTruthy());
    expect(backend.division(MOCK_AAA_ID)!.config.teams[0].coaches.some((c) => c.lastName === 'Charlie')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '✕ Cal Charlie' }));
    expect(screen.queryByRole('button', { name: '✕ Cal Charlie' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Save teams & coaches' }));
    await waitFor(() =>
      expect(backend.division(MOCK_AAA_ID)!.config.teams[0].coaches.map((c) => c.lastName)).toEqual(['Alpha', 'Bravo']),
    );
  });

  it('imports the league’s .xlsx layout: one row per team, head and co-coach side by side', async () => {
    // Synthetic coaches; phones are in the sheet but never stored.
    const rows = [
      ['Head Coach', '', '', '', 'Co-Coach', '', '', '', 'PRACTICE DAY'],
      ['First Name', 'Last Name', 'Email Address', 'Cellphone', 'First Name', 'Last Name', 'Email Address', 'Cellphone', 'Practice Day'],
      ['Avery', 'Testcoach', 'avery@example.com', '555-0100', 'Blake', 'Sample', 'blake@example.com', '555-0101', 'Thursday'],
      ['Casey', 'Example', 'casey@example.com', '555-0102', 'Drew', 'Placeholder', 'drew@example.com', '555-0103', 'Tuesday'],
      ['Emery', 'Testcoach', 'emery@example.com', '555-0104', '', '', '', '', 'Monday'],
    ];
    const { backend } = renderSetup({ teamCount: 2, readSpreadsheet: async () => rows });
    fireEvent.change(screen.getByLabelText('Import teams spreadsheet'), { target: { files: [new File(['x'], 'Coaches.xlsx')] } });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Spreadsheet import preview' })).toBeTruthy());
    expect(screen.getByText(/3 teams, 5 coaches/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply import' }));
    await waitFor(() => expect(backend.division(MOCK_AAA_ID)!.config.teams).toHaveLength(3));
    const teams = backend.division(MOCK_AAA_ID)!.config.teams;
    expect(teams.map((t) => [t.slotIndex, t.practiceDay, t.coaches.map((c) => c.email)])).toEqual([
      [1, 'THU', ['avery@example.com', 'blake@example.com']],
      [2, 'TUE', ['casey@example.com', 'drew@example.com']],
      [3, 'MON', ['emery@example.com']],
    ]);
    expect(JSON.stringify(backend.division(MOCK_AAA_ID)!.config)).not.toContain('555-');
  });

  it('shows read-only frozen state once drafting starts', () => {
    renderSetup({ phase: 'drafting', teamCount: 2 });
    expect(screen.getByText(/frozen once the draft starts/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '+ Add team' })).toBeNull();
  });
});
