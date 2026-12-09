// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppHooksProvider,
  buildAaaFixture,
  createMockBackend,
  createMockHooks,
  MOCK_AAA_ID,
  MOCK_COMMISSIONER,
  MOCK_SUPER_ADMIN,
} from '../../state';
import { LeagueHQScreen } from '../hq/LeagueHQScreen';

afterEach(() => cleanup());

const NOW = Date.UTC(2027, 2, 1, 17, 0);

function renderHQ(signedInAs = MOCK_SUPER_ADMIN, props: Partial<Parameters<typeof LeagueHQScreen>[0]> = {}) {
  const backend = createMockBackend({
    now: () => NOW,
    divisions: [buildAaaFixture({ now: NOW })],
    signedInAs,
  });
  const hooks = createMockHooks(backend);
  const view = render(
    <AppHooksProvider hooks={hooks}>
      <LeagueHQScreen now={() => NOW} {...props} />
    </AppHooksProvider>,
  );
  return { backend, view };
}

describe('LeagueHQScreen (D23)', () => {
  it('denies non-super-admins with a clear alert', () => {
    renderHQ(MOCK_COMMISSIONER);
    expect(screen.getByRole('alert').textContent).toContain('league admins');
  });

  it('renders 4 division cards, 5-step stage bar, roster + team counts, commissioners, and league admins', () => {
    const onOpenDivision = vi.fn();
    const onOpenDivisionSettings = vi.fn();
    renderHQ(MOCK_SUPER_ADMIN, { onOpenDivision, onOpenDivisionSettings });

    expect(screen.getByText('LEAGUE ADMIN')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'League HQ · Spring 2027' })).toBeTruthy();

    const aaaCard = screen.getByRole('region', { name: 'AAA division' });
    expect(within(aaaCard).getAllByText('Open to coaches')).toHaveLength(2);
    expect(within(aaaCard).getByText('120 players · 12 teams')).toBeTruthy();
    expect(within(aaaCard).getByText('2 coach suggestions waiting')).toBeTruthy();
    expect(within(aaaCard).getByText('Pat Subramanian')).toBeTruthy();
    expect(within(aaaCard).getByText('✓ Signed in')).toBeTruthy();

    fireEvent.click(within(aaaCard).getByRole('button', { name: 'Open AAA ›' }));
    expect(onOpenDivision).toHaveBeenCalledWith(MOCK_AAA_ID);

    fireEvent.click(within(aaaCard).getByRole('button', { name: 'Division settings' }));
    expect(onOpenDivisionSettings).toHaveBeenCalledWith(MOCK_AAA_ID);

    const adminsFooter = screen.getByLabelText('League admins');
    expect(within(adminsFooter).getByText(MOCK_SUPER_ADMIN)).toBeTruthy();
  });

  it('creates a missing division, adds and removes a commissioner, creates a season, and adds a league admin', async () => {
    renderHQ(MOCK_SUPER_ADMIN);

    // Create Majors division
    const majorsCard = screen.getByRole('region', { name: 'Majors division' });
    fireEvent.click(within(majorsCard).getByRole('button', { name: '+ Create Majors division' }));
    await waitFor(() => expect(within(majorsCard).getByText('0 players · 0 teams')).toBeTruthy());

    // Add a commissioner to AAA
    const aaaCard = screen.getByRole('region', { name: 'AAA division' });
    fireEvent.click(within(aaaCard).getByRole('button', { name: '+ Add commissioner' }));
    fireEvent.change(within(aaaCard).getByLabelText('AAA commissioner name'), { target: { value: 'Backup Commish' } });
    fireEvent.change(within(aaaCard).getByLabelText('AAA commissioner email'), { target: { value: 'backup@example.com' } });
    fireEvent.click(within(aaaCard).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(within(aaaCard).getByText('Backup Commish')).toBeTruthy());
    expect(within(aaaCard).getByText('Invite sent')).toBeTruthy();

    // Remove the backup commissioner
    fireEvent.click(within(aaaCard).getByRole('button', { name: 'Remove Backup Commish' }));
    await waitFor(() => expect(within(aaaCard).queryByText('Backup Commish')).toBeNull());

    // Add a league admin
    const adminsFooter = screen.getByLabelText('League admins');
    fireEvent.click(within(adminsFooter).getByRole('button', { name: '+ Add league admin' }));
    fireEvent.change(within(adminsFooter).getByLabelText('New league admin email'), { target: { value: 'admin2@example.com' } });
    fireEvent.click(within(adminsFooter).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(within(adminsFooter).getByText('admin2@example.com')).toBeTruthy());

    // Create and activate a new season
    fireEvent.click(screen.getByRole('button', { name: '+ New season' }));
    fireEvent.change(screen.getByLabelText('Season year'), { target: { value: '2028' } });
    fireEvent.change(screen.getByLabelText('Season term'), { target: { value: 'FALL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create season' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'League HQ · Fall 2028' })).toBeTruthy());
  });
});
