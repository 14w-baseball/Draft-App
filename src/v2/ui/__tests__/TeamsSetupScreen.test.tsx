// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  it('adds a team, assigns practice day + coach, saves, syncs members', async () => {
    const { backend } = renderSetup({ teamCount: 2 });

    expect(screen.getByRole('heading', { name: 'Teams & coaches' })).toBeTruthy();
    expect(screen.getByPlaceholderText('Team 1')).toBeTruthy();
    expect(screen.getByText('Subramanian/Jones')).toBeTruthy();

    // Add Team 3
    fireEvent.click(screen.getByRole('button', { name: '+ Add team' }));
    expect(screen.getByPlaceholderText('Team 3')).toBeTruthy();

    // Change Team 3 practice day to THU
    fireEvent.change(screen.getByLabelText('Team 3 practice day'), { target: { value: 'THU' } });

    // Add a coach to Team 3: the fields are already on every row, no extra click.
    fireEvent.change(screen.getByLabelText('Team 3 coach first name'), { target: { value: 'Jamie' } });
    fireEvent.change(screen.getByLabelText('Team 3 coach last name'), { target: { value: 'Rivera' } });
    fireEvent.change(screen.getByLabelText('Team 3 coach email'), { target: { value: 'Jamie.Rivera@Example.com' } });
    fireEvent.click(within(screen.getByRole('form', { name: 'Add a coach to Team 3' })).getByRole('button', { name: 'Add' }));

    expect(screen.getByText('Rivera')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Team 3 coach email').value).toBe('');

    // Save changes
    fireEvent.click(screen.getByRole('button', { name: 'Save teams & coaches' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Saved 3 teams'));

    const div = backend.division(MOCK_AAA_ID)!;
    expect(div.config.teams).toHaveLength(3);
    expect(div.config.teams[2].practiceDay).toBe('THU');
    expect(div.members.some((m) => m.email === 'jamie.rivera@example.com' && m.roles.includes('coach'))).toBe(true);

    // The tie-break seed lives on the Draft board now (M), not here.
    expect(screen.queryByRole('button', { name: 'Re-roll tie-break seed' })).toBeNull();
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
