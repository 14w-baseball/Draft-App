import { useState, type FormEvent } from 'react';
import {
  DIVISION_STAGES,
  MAX_TEAMS,
  seasonId,
  type DivisionId,
  type SeasonType,
} from '../../core';
import { useAppHooks } from '../../state';
import { DraftTimeModal } from '../review/DraftModals';
import { formatDateTime, S5_BRAND } from '../s5Tokens';

export interface LeagueHQScreenProps {
  onOpenDivision?: (divisionId: string) => void;
  /** Optional clock override for deterministic countdown rendering in tests. */
  now?: () => number;
}

/**
 * League HQ — super-admin home screen (`docs/mocks/LeagueHQ.png`, D23).
 *
 * Bound exclusively to `useAppHooks().useLeagueHQ()`.
 */
export function LeagueHQScreen({
  onOpenDivision,
  now = () => Date.now(),
}: LeagueHQScreenProps) {
  const { useLeagueHQ } = useAppHooks();
  const hq = useLeagueHQ();

  const [newSeasonOpen, setNewSeasonOpen] = useState(false);
  const [newYear, setNewYear] = useState(() => String(new Date(now()).getFullYear()));
  const [newType, setNewType] = useState<SeasonType>('SPRING');

  const [addingCommishDiv, setAddingCommishDiv] = useState<string | null>(null);
  const [commishName, setCommishName] = useState('');
  const [commishEmail, setCommishEmail] = useState('');

  const [draftTimeOpen, setDraftTimeOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [creatingDiv, setCreatingDiv] = useState<DivisionId | null>(null);
  const [newTeams, setNewTeams] = useState('');
  const [newRounds, setNewRounds] = useState('10');
  const [newCommishName, setNewCommishName] = useState('');
  const [newCommishEmail, setNewCommishEmail] = useState('');

  const [addingAdmin, setAddingAdmin] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');

  const [actionError, setActionError] = useState<string | null>(null);

  if (hq.loading) {
    return (
      <div style={pageStyle}>
        <p style={{ color: S5_BRAND.inkMuted, fontSize: 15 }}>Loading League HQ…</p>
      </div>
    );
  }

  if (hq.error) {
    return (
      <div style={pageStyle}>
        <div role="alert" style={errorCardStyle}>
          <strong style={{ display: 'block', marginBottom: 4 }}>League HQ unavailable</strong>
          <span>{hq.error}</span>
        </div>
      </div>
    );
  }

  const activeSeason = hq.seasons.find((s) => s.id === hq.activeSeasonId) ?? null;

  const firstCommandError =
    actionError ??
    Object.values(hq.status).find((s) => s.error)?.error ??
    null;

  async function handleCreateSeason(ev: FormEvent) {
    ev.preventDefault();
    setActionError(null);
    const yearNum = Number(newYear);
    const created = await hq.commands.createSeason(yearNum, newType);
    if (!created.ok) {
      setActionError(created.reason ?? 'Could not create season.');
      return;
    }
    const id = seasonId(yearNum, newType);
    const activated = await hq.commands.setActiveSeason(id);
    if (!activated.ok) {
      setActionError(activated.reason ?? 'Season created, but could not activate it.');
      return;
    }
    setNewSeasonOpen(false);
  }

  function openCreateDivision(division: DivisionId) {
    setActionError(null);
    setCreatingDiv(division);
    setNewTeams('');
    setNewRounds('10');
    setNewCommishName('');
    setNewCommishEmail('');
  }

  async function handleCreateDivision(ev: FormEvent, division: DivisionId) {
    ev.preventDefault();
    setActionError(null);
    const teamCount = Number(newTeams);
    if (!newTeams.trim() || !Number.isInteger(teamCount) || teamCount < 2) {
      setActionError(`Enter the number of teams (2 to ${MAX_TEAMS}).`);
      return;
    }
    const res = await hq.commands.createDivision(division, {
      teamCount,
      rounds: Number(newRounds),
      commissioner: { name: newCommishName, email: newCommishEmail },
    });
    if (!res.ok) {
      setActionError(res.reason ?? 'Could not create division.');
      return;
    }
    setCreatingDiv(null);
  }

  async function handleSaveDraftTime(draftAt: number | null): Promise<boolean> {
    if (!activeSeason) return false;
    setNotice(null);
    const res = await hq.commands.setSeasonDraftAt(activeSeason.id, draftAt);
    if (!res.ok) return false;
    if (res.warnings.length > 0) setNotice(res.warnings.join(' '));
    return true;
  }

  async function handleAddCommissioner(ev: FormEvent, divisionId: string) {
    ev.preventDefault();
    setActionError(null);
    const res = await hq.commands.addCommissioner(divisionId, commishName, commishEmail);
    if (!res.ok) {
      setActionError(res.reason ?? 'Could not add commissioner.');
      return;
    }
    setCommishName('');
    setCommishEmail('');
    setAddingCommishDiv(null);
  }

  async function handleRemoveCommissioner(divisionId: string, email: string) {
    setActionError(null);
    const res = await hq.commands.removeCommissioner(divisionId, email);
    if (!res.ok) setActionError(res.reason ?? 'Could not remove commissioner.');
  }

  async function handleAddLeagueAdmin(ev: FormEvent) {
    ev.preventDefault();
    setActionError(null);
    const res = await hq.commands.addLeagueAdmin(adminEmail);
    if (!res.ok) {
      setActionError(res.reason ?? 'Could not add league admin.');
      return;
    }
    setAdminEmail('');
    setAddingAdmin(false);
  }

  async function handleRemoveLeagueAdmin(email: string) {
    setActionError(null);
    const res = await hq.commands.removeLeagueAdmin(email);
    if (!res.ok) setActionError(res.reason ?? 'Could not remove league admin.');
  }

  const lockNote =
    activeSeason && typeof activeSeason.draftAt === 'number'
      ? `Coach suggestions lock ${formatDateTime(activeSeason.draftAt - 24 * 60 * 60 * 1000)}`
      : 'Every division drafts at this time. Coach suggestions lock 24 h before it.';

  return (
    <div style={pageStyle}>
      <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
        {/* Header + shared draft night */}
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, letterSpacing: '-0.02em', color: S5_BRAND.ink }}>
                League HQ{activeSeason ? ` · ${activeSeason.label}` : ''}
              </h1>
              <span style={{ fontSize: 13, color: S5_BRAND.inkSubtle }}>
                {hq.divisions.length} divisions
              </span>
            </div>
            {activeSeason && (
              <section
                aria-label="Season draft night"
                style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13, color: S5_BRAND.inkMuted }}
              >
                <span>Draft night:</span>
                {activeSeason.draftAt ? (
                  <>
                    <strong style={{ color: S5_BRAND.ink }}>{formatDateTime(activeSeason.draftAt)}</strong>
                    <span style={{ color: S5_BRAND.inkSubtle }}>· {lockNote}</span>
                  </>
                ) : (
                  <span style={{ color: S5_BRAND.warnOrange, fontWeight: 600 }}>Not scheduled yet</span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActionError(null);
                    setDraftTimeOpen(true);
                  }}
                  style={{
                    font: 'inherit',
                    fontSize: 13,
                    fontWeight: 600,
                    color: S5_BRAND.navy,
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    textUnderlineOffset: 2,
                  }}
                >
                  {activeSeason.draftAt ? 'Change draft time' : 'Set draft time'}
                </button>
              </section>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              aria-label="Season"
              value={hq.activeSeasonId ?? ''}
              disabled={hq.seasons.length === 0 || hq.status.setActiveSeason.pending}
              onChange={(ev) => {
                setActionError(null);
                setNotice(null);
                setCreatingDiv(null);
                setAddingCommishDiv(null);
                void hq.commands.setActiveSeason(ev.target.value);
              }}
              style={{ ...selectStyle, height: 36, fontSize: 13, borderRadius: 8, border: `1px solid ${S5_BRAND.borderStrong}` }}
            >
              {hq.seasons.length === 0 && <option value="">No seasons yet</option>}
              {hq.seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setNewSeasonOpen((v) => !v);
              }}
              style={{ ...secondaryButtonStyle, minHeight: 36, borderRadius: 8, border: `1px solid ${S5_BRAND.borderStrong}` }}
            >
              + New season
            </button>
          </div>
        </header>

        {/* Inline New Season form */}
        {newSeasonOpen && (
          <form
            onSubmit={handleCreateSeason}
            aria-label="Create new season"
            style={{
              background: S5_BRAND.surface,
              border: `1px solid ${S5_BRAND.navyBorder}`,
              borderRadius: 12,
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'flex-end',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <label style={fieldLabelStyle}>
              Year
              <input
                type="number"
                aria-label="Season year"
                min={2000}
                max={2100}
                value={newYear}
                onChange={(ev) => setNewYear(ev.target.value)}
                required
                style={{ ...inputStyle, width: 100, height: 36 }}
              />
            </label>
            <label style={fieldLabelStyle}>
              Term
              <select
                aria-label="Season term"
                value={newType}
                onChange={(ev) => setNewType(ev.target.value as SeasonType)}
                style={{ ...selectStyle, height: 36 }}
              >
                <option value="SPRING">Spring</option>
                <option value="FALL">Fall</option>
              </select>
            </label>
            <button type="submit" disabled={hq.status.createSeason.pending} style={{ ...primaryButtonStyle, minHeight: 36, borderRadius: 8 }}>
              Create season
            </button>
            <button type="button" onClick={() => setNewSeasonOpen(false)} style={{ ...secondaryButtonStyle, minHeight: 36, borderRadius: 8 }}>
              Cancel
            </button>
          </form>
        )}

        {notice && (
          <div role="status" style={{ ...errorBannerStyle, background: S5_BRAND.warnOrangeBg, borderColor: S5_BRAND.warnOrangeBorder, color: S5_BRAND.warnOrangeDark }}>
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice" style={dismissBtnStyle}>
              ✕
            </button>
          </div>
        )}

        {firstCommandError && (
          <div role="alert" style={errorBannerStyle}>
            <span>{firstCommandError}</span>
            <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss error" style={dismissBtnStyle}>
              ✕
            </button>
          </div>
        )}

        {/* 4 Divisions Compact Table */}
        <div
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 12,
            overflowX: 'auto',
          }}
        >
          <div style={{ minWidth: 900 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: tableCols,
                gap: 12,
                padding: '10px 16px',
                background: S5_BRAND.surfaceMuted,
                borderBottom: `1px solid ${S5_BRAND.border}`,
                fontSize: 12,
                fontWeight: 600,
                color: S5_BRAND.inkSubtle,
              }}
            >
              <span>Division</span>
              <span>Stage</span>
              <span>Roster</span>
              <span>Commissioners</span>
              <span>Status</span>
              <span />
            </div>

            {hq.divisions.map((card, idx) => {
              const rowBorder = idx > 0 ? `1px solid ${S5_BRAND.rowDivider}` : 'none';

              if (!card.exists) {
                const isCreating = creatingDiv === card.division;
                return (
                  <section
                    key={card.divisionId}
                    aria-label={`${card.divisionLabel} division`}
                    style={{ borderTop: rowBorder, background: '#FAFAFB' }}
                  >
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: tableCols,
                        gap: 12,
                        padding: '14px 16px',
                        alignItems: 'center',
                        fontSize: 13,
                      }}
                    >
                      <strong style={{ fontSize: 15, color: S5_BRAND.ink }}>{card.divisionLabel}</strong>
                      <span style={{ color: S5_BRAND.inkSubtle }}>Not created yet</span>
                      <span style={{ color: '#9CA3AF' }}>—</span>
                      <span style={{ color: '#9CA3AF' }}>—</span>
                      <span style={{ color: '#9CA3AF' }}>—</span>
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        {!isCreating && (
                          <button
                            type="button"
                            onClick={() => openCreateDivision(card.division)}
                            style={{
                              ...smallSecondaryBtnStyle,
                              height: 32,
                              border: `1px solid ${S5_BRAND.navy}`,
                              color: S5_BRAND.navy,
                              fontWeight: 600,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            + Set up {card.divisionLabel}
                          </button>
                        )}
                      </div>
                    </div>

                    {isCreating && (
                      <form
                        onSubmit={(ev) => void handleCreateDivision(ev, card.division)}
                        aria-label={`Create ${card.divisionLabel} division`}
                        style={{
                          padding: '12px 16px 16px',
                          borderTop: `1px dashed ${S5_BRAND.border}`,
                          background: S5_BRAND.surface,
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'flex-end',
                          gap: 10,
                        }}
                      >
                        <label style={fieldLabelStyle}>
                          Teams
                          <input
                            type="number"
                            aria-label={`${card.divisionLabel} number of teams`}
                            min={2}
                            max={MAX_TEAMS}
                            value={newTeams}
                            onChange={(ev) => setNewTeams(ev.target.value)}
                            required
                            style={{ ...smallInputStyle, width: 82 }}
                          />
                        </label>
                        <label style={fieldLabelStyle}>
                          Rounds
                          <input
                            type="number"
                            aria-label={`${card.divisionLabel} rounds`}
                            min={1}
                            max={30}
                            value={newRounds}
                            onChange={(ev) => setNewRounds(ev.target.value)}
                            required
                            style={{ ...smallInputStyle, width: 82 }}
                          />
                        </label>
                        <label style={{ ...fieldLabelStyle, flex: '1 1 150px' }}>
                          Commissioner name (optional)
                          <input
                            type="text"
                            placeholder="Full name"
                            aria-label={`New ${card.divisionLabel} commissioner name`}
                            value={newCommishName}
                            onChange={(ev) => setNewCommishName(ev.target.value)}
                            style={smallInputStyle}
                          />
                        </label>
                        <label style={{ ...fieldLabelStyle, flex: '1 1 180px' }}>
                          Commissioner email (optional)
                          <input
                            type="email"
                            placeholder="email@example.com"
                            aria-label={`New ${card.divisionLabel} commissioner email`}
                            value={newCommishEmail}
                            onChange={(ev) => setNewCommishEmail(ev.target.value)}
                            style={smallInputStyle}
                          />
                        </label>
                        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
                          <button type="button" onClick={() => setCreatingDiv(null)} style={smallSecondaryBtnStyle}>
                            Cancel
                          </button>
                          <button type="submit" disabled={hq.status.createDivision.pending} style={smallPrimaryBtnStyle}>
                            Create {card.divisionLabel}
                          </button>
                        </div>
                      </form>
                    )}
                  </section>
                );
              }

              const stage = card.stage ?? DIVISION_STAGES[0];
              const isAddingHere = addingCommishDiv === card.divisionId;

              return (
                <section
                  key={card.divisionId}
                  aria-label={`${card.divisionLabel} division`}
                  style={{ borderTop: rowBorder, background: S5_BRAND.surface }}
                >
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: tableCols,
                      gap: 12,
                      padding: '14px 16px',
                      alignItems: 'center',
                      fontSize: 13,
                    }}
                  >
                    <strong style={{ fontSize: 15, color: S5_BRAND.ink }}>{card.divisionLabel}</strong>

                    {/* Stage + thin 6-segment bar */}
                    <div aria-label={`${card.divisionLabel} stage progress`} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: S5_BRAND.ink }}>
                        {stage.label}{' '}
                        <span style={{ fontWeight: 400, color: S5_BRAND.inkSubtle }}>({stage.step}/6)</span>
                      </span>
                      <div style={{ display: 'flex', gap: 3, maxWidth: 140 }}>
                        {DIVISION_STAGES.map((step) => {
                          const isCurrent = step.step === stage.step;
                          const isDone = step.step < stage.step;
                          return (
                            <span
                              key={step.key}
                              title={step.label}
                              style={{
                                flex: 1,
                                height: 4,
                                borderRadius: 999,
                                background: isCurrent
                                  ? S5_BRAND.navy
                                  : isDone
                                    ? S5_BRAND.navyStepDone
                                    : S5_BRAND.headerRowGrey,
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* Roster */}
                    <span style={{ color: '#374151', fontVariantNumeric: 'tabular-nums' }}>
                      {card.rosterSize} {card.rosterSize === 1 ? 'player' : 'players'} · {card.teamCount}{' '}
                      {card.teamCount === 1 ? 'team' : 'teams'}
                    </span>

                    {/* Flat commissioner rows */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                      {card.commissioners.length === 0 && !isAddingHere && (
                        <span style={{ color: S5_BRAND.inkSubtle }}>No commissioner assigned</span>
                      )}
                      {card.commissioners.map((c) => (
                        <div key={c.email} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                          <span style={{ fontWeight: 600, color: S5_BRAND.ink }}>{c.name}</span>
                          <span style={{ fontSize: 12, color: S5_BRAND.inkSubtle, overflowWrap: 'anywhere' }}>{c.email}</span>
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: c.signedIn ? 600 : 400,
                              color: c.signedIn ? S5_BRAND.okGreen : S5_BRAND.inkMuted,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {c.signedIn ? '✓ Signed in' : 'Not signed in yet'}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${c.name}`}
                            disabled={hq.status.removeCommissioner.pending}
                            onClick={() => void handleRemoveCommissioner(card.divisionId, c.email)}
                            style={{
                              ...iconRemoveBtnStyle,
                              width: 22,
                              height: 22,
                              fontSize: 11,
                              background: 'transparent',
                              color: S5_BRAND.inkSubtle,
                              marginLeft: 'auto',
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                      {!isAddingHere && (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null);
                            setAddingCommishDiv(card.divisionId);
                            setCommishName('');
                            setCommishEmail('');
                          }}
                          style={{ ...textLinkButtonStyle, fontSize: 12, fontWeight: 600, padding: '2px 0' }}
                        >
                          + Add commissioner
                        </button>
                      )}
                    </div>

                    {/* Status */}
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: card.topOpenItem ? S5_BRAND.warnOrange : S5_BRAND.okGreen,
                      }}
                    >
                      {card.topOpenItem ?? 'Nothing missing'}
                    </span>

                    {/* Action */}
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        onClick={() => onOpenDivision?.(card.divisionId)}
                        style={{ ...smallPrimaryBtnStyle, height: 32, padding: '0 12px', whiteSpace: 'nowrap' }}
                      >
                        Open {card.divisionLabel} ›
                      </button>
                    </div>
                  </div>

                  {isAddingHere && (
                    <form
                      onSubmit={(ev) => void handleAddCommissioner(ev, card.divisionId)}
                      style={{
                        padding: '10px 16px 14px',
                        borderTop: `1px dashed ${S5_BRAND.border}`,
                        background: S5_BRAND.surfaceMuted,
                        display: 'flex',
                        gap: 8,
                        flexWrap: 'wrap',
                        alignItems: 'center',
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 600, color: S5_BRAND.inkMuted }}>
                        Add {card.divisionLabel} commissioner:
                      </span>
                      <input
                        type="text"
                        placeholder="Full name"
                        aria-label={`${card.divisionLabel} commissioner name`}
                        value={commishName}
                        onChange={(ev) => setCommishName(ev.target.value)}
                        required
                        style={{ ...smallInputStyle, flex: '1 1 150px', maxWidth: 220 }}
                      />
                      <input
                        type="email"
                        placeholder="email@example.com"
                        aria-label={`${card.divisionLabel} commissioner email`}
                        value={commishEmail}
                        onChange={(ev) => setCommishEmail(ev.target.value)}
                        required
                        style={{ ...smallInputStyle, flex: '1 1 180px', maxWidth: 260 }}
                      />
                      <button type="submit" disabled={hq.status.addCommissioner.pending} style={smallPrimaryBtnStyle}>
                        Add
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingCommishDiv(null);
                          setCommishName('');
                          setCommishEmail('');
                        }}
                        style={smallSecondaryBtnStyle}
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                </section>
              );
            })}
          </div>
        </div>

        {draftTimeOpen && activeSeason && (
          <DraftTimeModal
            draftAt={activeSeason.draftAt}
            pending={hq.status.setSeasonDraftAt.pending}
            error={hq.status.setSeasonDraftAt.error}
            onSave={handleSaveDraftTime}
            onClose={() => setDraftTimeOpen(false)}
          />
        )}

        {/* Quiet League Admins Footer */}
        <footer
          aria-label="League admins"
          style={{
            borderTop: `1px solid ${S5_BRAND.border}`,
            padding: '12px 2px 4px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            fontSize: 13,
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 600, color: S5_BRAND.inkSubtle, marginRight: 4 }}>
            League admins
          </span>
          {hq.leagueAdmins.map((email) => (
            <span
              key={email}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: S5_BRAND.surface,
                border: `1px solid ${S5_BRAND.border}`,
                borderRadius: 999,
                padding: '3px 10px',
                fontSize: 12,
                color: S5_BRAND.ink,
              }}
            >
              <strong>{email}</strong>
              {hq.leagueAdmins.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove league admin ${email}`}
                  disabled={hq.status.removeLeagueAdmin.pending}
                  onClick={() => void handleRemoveLeagueAdmin(email)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: S5_BRAND.inkSubtle,
                    cursor: 'pointer',
                    fontSize: 11,
                    padding: 0,
                  }}
                >
                  ✕
                </button>
              )}
            </span>
          ))}

          {addingAdmin ? (
            <form
              onSubmit={(ev) => void handleAddLeagueAdmin(ev)}
              style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}
            >
              <input
                type="email"
                placeholder="admin@example.com"
                aria-label="New league admin email"
                value={adminEmail}
                onChange={(ev) => setAdminEmail(ev.target.value)}
                required
                style={{ ...smallInputStyle, width: 210 }}
              />
              <button type="submit" disabled={hq.status.addLeagueAdmin.pending} style={smallPrimaryBtnStyle}>
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingAdmin(false);
                  setAdminEmail('');
                }}
                style={smallSecondaryBtnStyle}
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setAddingAdmin(true);
              }}
              style={{ ...textLinkButtonStyle, fontSize: 12, fontWeight: 600, marginLeft: 'auto' }}
            >
              + Add league admin
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

const pageStyle: React.CSSProperties = {
  minHeight: '100vh',
  background: S5_BRAND.pageBg,
  color: S5_BRAND.ink,
  fontFamily: 'Inter, system-ui, sans-serif',
  padding: '28px 32px',
  boxSizing: 'border-box',
};

const tableCols = '100px 185px 150px minmax(240px, 1fr) 170px 128px';

const errorCardStyle: React.CSSProperties = {
  maxWidth: 480,
  margin: '60px auto',
  background: S5_BRAND.surface,
  border: `1px solid ${S5_BRAND.warnRedBorder}`,
  borderRadius: 14,
  padding: '20px 24px',
  color: S5_BRAND.warnRed,
  fontSize: 14,
};

const errorBannerStyle: React.CSSProperties = {
  background: S5_BRAND.warnRedBg,
  border: `1px solid ${S5_BRAND.warnRedBorder}`,
  color: S5_BRAND.warnRed,
  borderRadius: 10,
  padding: '10px 14px',
  fontSize: 13,
  fontWeight: 600,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 12,
};

const selectStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 14,
  fontWeight: 600,
  height: 40,
  padding: '0 10px',
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  borderRadius: 10,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
};

const inputStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 14,
  height: 40,
  padding: '0 10px',
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  borderRadius: 10,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  boxSizing: 'border-box',
};

const smallInputStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  height: 34,
  padding: '0 10px',
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  borderRadius: 8,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  boxSizing: 'border-box',
};

const fieldLabelStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: 12,
  fontWeight: 600,
  color: S5_BRAND.inkMuted,
};

const primaryButtonStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 700,
  minHeight: 40,
  padding: '0 14px',
  borderRadius: 10,
  border: 'none',
  background: S5_BRAND.navy,
  color: '#FFFFFF',
  cursor: 'pointer',
};

const secondaryButtonStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  minHeight: 40,
  padding: '0 14px',
  borderRadius: 10,
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  cursor: 'pointer',
};

const smallPrimaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  height: 34,
  padding: '0 12px',
  borderRadius: 8,
  border: 'none',
  background: S5_BRAND.navy,
  color: '#FFFFFF',
  cursor: 'pointer',
};

const smallSecondaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
  height: 34,
  padding: '0 10px',
  borderRadius: 8,
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  cursor: 'pointer',
};

const iconRemoveBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  width: 32,
  height: 32,
  borderRadius: 8,
  border: 'none',
  background: '#F3F4F6',
  color: '#374151',
  cursor: 'pointer',
};

const textLinkButtonStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 700,
  color: S5_BRAND.navy,
  background: 'transparent',
  border: 'none',
  padding: '4px 0',
  cursor: 'pointer',
  alignSelf: 'flex-start',
};

const dismissBtnStyle: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  color: S5_BRAND.warnRed,
  fontWeight: 700,
  cursor: 'pointer',
};
