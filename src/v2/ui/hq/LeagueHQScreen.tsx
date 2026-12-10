import { useState, type FormEvent } from 'react';
import {
  DIVISION_STAGES,
  MAX_TEAMS,
  seasonId,
  type DivisionId,
  type SeasonType,
} from '../../core';
import { useAppHooks, type DivisionCard } from '../../state';
import { DraftTimeModal } from '../review/DraftModals';
import { formatCountdown, formatDateTime, S5_BRAND, STAGE_BADGE_COLORS } from '../s5Tokens';

export interface LeagueHQScreenProps {
  onOpenDivision?: (divisionId: string) => void;
  /** Optional clock override for deterministic countdown rendering in tests. */
  now?: () => number;
}

function lockSummary(card: DivisionCard, currentNow: number): string {
  if (!card.draftAt || !card.coachLockAt) return 'Coach lock sets 24 h before draft';
  if (card.coachLockedEarly) return 'Locked early for coaches';
  if (card.stage?.key === 'locked_for_coaches' || currentNow >= card.coachLockAt) {
    return `Locked for coaches since ${formatDateTime(card.coachLockAt)}`;
  }
  const remaining = card.coachLockAt - currentNow;
  if (remaining > 0 && remaining < 7 * 24 * 60 * 60 * 1000) {
    return `Locks for coaches in ${formatCountdown(remaining)}`;
  }
  return `Locks for coaches ${formatDateTime(card.coachLockAt)}`;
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
  const currentNow = now();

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

  return (
    <div style={pageStyle}>
      <div style={{ maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Header */}
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: S5_BRAND.redAccent, letterSpacing: '0.04em' }}>
              LEAGUE ADMIN
            </span>
            <h1 style={{ margin: 0, fontSize: 30, fontWeight: 700, color: S5_BRAND.ink }}>
              League HQ{activeSeason ? ` · ${activeSeason.label}` : ''}
            </h1>
            <span style={{ fontSize: 14, color: S5_BRAND.inkMuted }}>
              4 divisions · only league admins can add or remove commissioners
            </span>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: S5_BRAND.inkMuted }}>
              Season
              <select
                aria-label="Season"
                value={hq.activeSeasonId ?? ''}
                disabled={hq.seasons.length === 0 || hq.status.setActiveSeason.pending}
                onChange={(ev) => {
                  setActionError(null);
                  setNotice(null);
                  setCreatingDiv(null);
                  void hq.commands.setActiveSeason(ev.target.value);
                }}
                style={selectStyle}
              >
                {hq.seasons.length === 0 && <option value="">No seasons yet</option>}
                {hq.seasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setNewSeasonOpen((v) => !v);
              }}
              style={primaryButtonStyle}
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
              padding: '14px 18px',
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
                style={{ ...inputStyle, width: 110 }}
              />
            </label>
            <label style={fieldLabelStyle}>
              Term
              <select
                aria-label="Season term"
                value={newType}
                onChange={(ev) => setNewType(ev.target.value as SeasonType)}
                style={selectStyle}
              >
                <option value="SPRING">Spring</option>
                <option value="FALL">Fall</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={hq.status.createSeason.pending}
              style={primaryButtonStyle}
            >
              Create season
            </button>
            <button
              type="button"
              onClick={() => setNewSeasonOpen(false)}
              style={secondaryButtonStyle}
            >
              Cancel
            </button>
          </form>
        )}

        {/* Season draft night: one date for every division (D20) */}
        {activeSeason && (
          <section
            aria-label="Season draft night"
            style={{
              background: S5_BRAND.surface,
              border: `1px solid ${S5_BRAND.border}`,
              borderRadius: 12,
              padding: '12px 18px',
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 260px' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: S5_BRAND.inkMuted, letterSpacing: '0.04em' }}>
                DRAFT NIGHT · ALL DIVISIONS
              </span>
              <span style={{ fontSize: 16, fontWeight: 700 }}>
                {activeSeason.draftAt ? formatDateTime(activeSeason.draftAt) : 'Not scheduled yet'}
              </span>
              <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>
                Every division drafts at this time. Coach suggestions lock 24 h before it.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setActionError(null);
                setDraftTimeOpen(true);
              }}
              style={activeSeason.draftAt ? secondaryButtonStyle : primaryButtonStyle}
            >
              {activeSeason.draftAt ? 'Change draft time' : 'Set draft time'}
            </button>
          </section>
        )}

        {notice && (
          <div role="status" style={{ ...errorBannerStyle, background: S5_BRAND.warnOrangeBg, borderColor: S5_BRAND.warnOrangeBorder, color: S5_BRAND.warnOrangeDark }}>
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice" style={dismissBtnStyle}>
              ✕
            </button>
          </div>
        )}

        {/* Error banner */}
        {firstCommandError && (
          <div role="alert" style={errorBannerStyle}>
            <span>{firstCommandError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              style={dismissBtnStyle}
            >
              ✕
            </button>
          </div>
        )}

        {/* 4 Division Cards (2x2 grid) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))',
            gap: 16,
          }}
        >
          {hq.divisions.map((card) => {
            if (!card.exists) {
              return (
                <section
                  key={card.divisionId}
                  aria-label={`${card.divisionLabel} division`}
                  style={cardStyle}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 22, fontWeight: 700 }}>{card.divisionLabel}</span>
                    <span style={{ fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: '#F3F4F6', color: S5_BRAND.inkMuted }}>
                      Not created yet
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 13, color: S5_BRAND.inkMuted, lineHeight: 1.5 }}>
                    No {card.divisionLabel} division exists for {activeSeason?.label ?? 'this season'} yet.
                  </p>
                  {creatingDiv === card.division ? (
                    <form
                      onSubmit={(ev) => void handleCreateDivision(ev, card.division)}
                      aria-label={`Create ${card.divisionLabel} division`}
                      style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 4 }}
                    >
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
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
                            style={{ ...inputStyle, width: 90 }}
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
                            style={{ ...inputStyle, width: 90 }}
                          />
                        </label>
                      </div>
                      <span style={{ fontSize: 11, fontWeight: 700, color: S5_BRAND.inkMuted, letterSpacing: '0.04em' }}>
                        COMMISSIONER (OPTIONAL, ADD MORE LATER)
                      </span>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <input
                          type="text"
                          placeholder="Full name"
                          aria-label={`New ${card.divisionLabel} commissioner name`}
                          value={newCommishName}
                          onChange={(ev) => setNewCommishName(ev.target.value)}
                          style={{ ...smallInputStyle, flex: '1 1 130px' }}
                        />
                        <input
                          type="email"
                          placeholder="email@example.com"
                          aria-label={`New ${card.divisionLabel} commissioner email`}
                          value={newCommishEmail}
                          onChange={(ev) => setNewCommishEmail(ev.target.value)}
                          style={{ ...smallInputStyle, flex: '1 1 170px' }}
                        />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 10, borderTop: `1px solid ${S5_BRAND.rowDivider}` }}>
                        <button type="button" onClick={() => setCreatingDiv(null)} style={secondaryButtonStyle}>
                          Cancel
                        </button>
                        <button type="submit" disabled={hq.status.createDivision.pending} style={primaryButtonStyle}>
                          Create {card.divisionLabel}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'auto', paddingTop: 10, borderTop: `1px solid ${S5_BRAND.rowDivider}` }}>
                      <button
                        type="button"
                        onClick={() => openCreateDivision(card.division)}
                        style={primaryButtonStyle}
                      >
                        + Create {card.divisionLabel} division
                      </button>
                    </div>
                  )}
                </section>
              );
            }

            const stage = card.stage ?? DIVISION_STAGES[0];
            const stageColors = STAGE_BADGE_COLORS[stage.key];
            const isAddingHere = addingCommishDiv === card.divisionId;

            return (
              <section
                key={card.divisionId}
                aria-label={`${card.divisionLabel} division`}
                style={cardStyle}
              >
                {/* Card top */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 22, fontWeight: 700 }}>{card.divisionLabel}</span>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '4px 10px',
                      borderRadius: 999,
                      background: stageColors.bg,
                      color: stageColors.fg,
                    }}
                  >
                    {stage.label}
                  </span>
                </div>

                {/* 6-step progress bar */}
                <div
                  aria-label={`${card.divisionLabel} stage progress`}
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 4 }}
                >
                  {DIVISION_STAGES.map((step) => {
                    const isCurrent = step.step === stage.step;
                    const isDone = step.step < stage.step;
                    return (
                      <span key={step.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span
                          style={{
                            height: 6,
                            borderRadius: 999,
                            background: isCurrent
                              ? S5_BRAND.navy
                              : isDone
                                ? S5_BRAND.navyStepDone
                                : S5_BRAND.headerRowGrey,
                          }}
                        />
                        <span
                          title={step.label}
                          style={{
                            fontSize: 11,
                            fontWeight: isCurrent ? 700 : 500,
                            color: isCurrent ? S5_BRAND.navyDark : S5_BRAND.inkSubtle,
                          }}
                        >
                          {step.short}
                        </span>
                      </span>
                    );
                  })}
                </div>

                {/* Draft + Roster summary */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, fontSize: 13 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 11, color: S5_BRAND.inkSubtle, fontWeight: 600 }}>DRAFT</span>
                    <span style={{ fontWeight: 700 }}>{formatDateTime(card.draftAt)}</span>
                    <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>{lockSummary(card, currentNow)}</span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 11, color: S5_BRAND.inkSubtle, fontWeight: 600 }}>ROSTER</span>
                    <span style={{ fontWeight: 700 }}>
                      {card.rosterSize} {card.rosterSize === 1 ? 'player' : 'players'} · {card.teamCount}{' '}
                      {card.teamCount === 1 ? 'team' : 'teams'}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: card.topOpenItem ? S5_BRAND.warnOrange : S5_BRAND.okGreen,
                      }}
                    >
                      {card.topOpenItem ?? 'Nothing missing'}
                    </span>
                  </div>
                </div>

                {/* Commissioners list */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: S5_BRAND.inkMuted, letterSpacing: '0.04em' }}>
                    COMMISSIONERS
                  </span>
                  {card.commissioners.length === 0 && (
                    <span style={{ fontSize: 13, color: S5_BRAND.inkSubtle }}>No commissioner assigned yet.</span>
                  )}
                  {card.commissioners.map((c) => (
                    <div
                      key={c.email}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        border: `1px solid ${S5_BRAND.border}`,
                        borderRadius: 8,
                        padding: '6px 6px 6px 10px',
                      }}
                    >
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                        <span style={{ fontSize: 14, fontWeight: 600 }}>{c.name}</span>
                        <span style={{ fontSize: 12, color: S5_BRAND.inkMuted, overflowWrap: 'anywhere' }}>{c.email}</span>
                      </div>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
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
                        style={iconRemoveBtnStyle}
                      >
                        ✕
                      </button>
                    </div>
                  ))}

                  {isAddingHere ? (
                    <form
                      onSubmit={(ev) => void handleAddCommissioner(ev, card.divisionId)}
                      style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}
                    >
                      <input
                        type="text"
                        placeholder="Full name"
                        aria-label={`${card.divisionLabel} commissioner name`}
                        value={commishName}
                        onChange={(ev) => setCommishName(ev.target.value)}
                        required
                        style={{ ...smallInputStyle, flex: '1 1 130px' }}
                      />
                      <input
                        type="email"
                        placeholder="email@example.com"
                        aria-label={`${card.divisionLabel} commissioner email`}
                        value={commishEmail}
                        onChange={(ev) => setCommishEmail(ev.target.value)}
                        required
                        style={{ ...smallInputStyle, flex: '1 1 170px' }}
                      />
                      <button
                        type="submit"
                        disabled={hq.status.addCommissioner.pending}
                        style={smallPrimaryBtnStyle}
                      >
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
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        setAddingCommishDiv(card.divisionId);
                        setCommishName('');
                        setCommishEmail('');
                      }}
                      style={textLinkButtonStyle}
                    >
                      + Add commissioner
                    </button>
                  )}
                </div>

                {/* Card actions */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    gap: 8,
                    borderTop: `1px solid ${S5_BRAND.rowDivider}`,
                    paddingTop: 10,
                    marginTop: 'auto',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onOpenDivision?.(card.divisionId)}
                    style={primaryButtonStyle}
                  >
                    Open {card.divisionLabel} ›
                  </button>
                </div>
              </section>
            );
          })}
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

        {/* League Admins strip */}
        <footer
          aria-label="League admins"
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 14,
            padding: '12px 18px',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            flexWrap: 'wrap',
            fontSize: 13,
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 700, color: S5_BRAND.inkMuted, letterSpacing: '0.04em' }}>
            LEAGUE ADMINS
          </span>
          {hq.leagueAdmins.map((email) => (
            <span
              key={email}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: S5_BRAND.surfaceMuted,
                border: `1px solid ${S5_BRAND.border}`,
                borderRadius: 999,
                padding: '4px 10px',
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
                    color: S5_BRAND.inkMuted,
                    cursor: 'pointer',
                    fontSize: 12,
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
              <button
                type="submit"
                disabled={hq.status.addLeagueAdmin.pending}
                style={smallPrimaryBtnStyle}
              >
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
              style={{ ...textLinkButtonStyle, marginLeft: 'auto' }}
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

const cardStyle: React.CSSProperties = {
  background: S5_BRAND.surface,
  border: `1px solid ${S5_BRAND.border}`,
  borderRadius: 14,
  padding: '16px 18px',
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
};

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
