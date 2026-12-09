import { useState } from 'react';
import { buildAaaFixture, useAppHooks } from '../../state';
import { BRAND } from '../shared/theme';

export interface TestRosterButtonProps {
  divisionId: string;
}

/**
 * Dev/test only (the shell hides it on the production database): fills an empty division with
 * the synthetic AAA roster used by the tests — 12 teams with coaches, 10 rounds, 120 made-up
 * players including twins. No real family data. The signed-in user becomes Team 1's coach, so
 * they can switch to the Coach role and see the coach view.
 */
export function TestRosterButton({ divisionId }: TestRosterButtonProps) {
  const { useDraft, useAuth } = useAppHooks();
  const draft = useDraft(divisionId);
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const players = draft.derived?.pool.length ?? 0;
  if (!draft.viewer.canManage || !draft.config || players > 0) return null;
  if (draft.config.phase !== 'setup' && draft.config.phase !== 'review') return null;

  async function load() {
    if (!draft.config || !auth.user) return;
    const ok = window.confirm(
      'Load the synthetic test roster into this division?\n\n12 teams, 10 rounds, 120 made-up players. ' +
        'It replaces the teams & coaches. You become Team 1’s coach. For testing only.',
    );
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const fixture = buildAaaFixture();
    const teams = fixture.config.teams.map((t) => ({ ...t, coaches: t.coaches.map((c) => ({ ...c })) }));
    const me = auth.user.email.toLowerCase();
    const myName = (auth.user.displayName ?? '').trim().split(/\s+/);
    teams[0].coaches[0] = {
      firstName: myName[0] || 'Test',
      lastName: myName.slice(1).join(' ') || 'Commissioner',
      email: me,
    };
    const saved = await draft.commands.saveTeams({ teams, rounds: fixture.config.rounds });
    if (!saved.ok) {
      setBusy(false);
      setMessage(saved.reason ?? 'Could not save the test teams.');
      return;
    }
    const imported = await draft.commands.importPlayers(fixture.players);
    setBusy(false);
    setMessage(imported.ok ? null : (imported.reason ?? 'Could not load the test players.'));
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
        padding: '10px 14px',
        margin: '12px 16px 0',
        border: `1px dashed ${BRAND.borderStrong}`,
        borderRadius: 10,
        background: BRAND.surfaceMuted,
        fontSize: 13,
        color: BRAND.inkMuted,
      }}
    >
      <span>
        <strong style={{ color: BRAND.ink }}>Test database:</strong> this division is empty.
      </span>
      <button
        type="button"
        onClick={() => void load()}
        disabled={busy}
        style={{
          padding: '6px 12px',
          borderRadius: 8,
          border: `1px solid ${BRAND.navy}`,
          background: BRAND.surface,
          color: BRAND.navy,
          fontWeight: 600,
          cursor: busy ? 'default' : 'pointer',
        }}
      >
        {busy ? 'Loading…' : 'Load test roster'}
      </button>
      {message && (
        <span role="alert" style={{ color: BRAND.warnRed }}>
          {message}
        </span>
      )}
    </div>
  );
}
