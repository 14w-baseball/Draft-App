import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ALL_DAYS,
  DIVISION_LABELS,
  parseDays,
  type Coach,
  type DayOfWeek,
  type DivisionMember,
  type Team,
} from '../../core';
import { useAppHooks } from '../../state';
import { S5_BRAND } from '../s5Tokens';

export interface TeamsImportPreview {
  teams: Team[];
  warnings: string[];
  fileName?: string;
}

export interface TeamsSetupScreenProps {
  divisionId: string;
  onBack?: () => void;
  /**
   * Optional spreadsheet parser wired at the app shell (`spreadsheetReader` + `parseTeamsCoachesSheet`).
   * When omitted, `.csv` files fall back to a built-in CSV parser for the standard 5 columns.
   */
  onParseTeamsFile?: (file: File) => Promise<TeamsImportPreview>;
}

interface LastImportUndo {
  fileName: string;
  teamCount: number;
  coachCount: number;
  previousTeams: Team[];
  previousRounds: number;
}

/** Lightweight CSV fallback for `Team #, Practice day, Coach first name, Coach last name, Coach email`. */
function parseSimpleTeamsCsv(text: string, existing: readonly Team[]): TeamsImportPreview {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { teams: [], warnings: ['Spreadsheet needs a header row and at least one coach row.'] };
  }
  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const existingBySlot = new Map(existing.map((t) => [t.slotIndex, t.id]));
  const bySlot = new Map<number, Team>();
  const warnings: string[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const slotNum = Number(cols[0]);
    if (!Number.isInteger(slotNum) || slotNum < 1) {
      warnings.push(`Row ${i + 1}: invalid Team # "${cols[0] ?? ''}" — skipped.`);
      continue;
    }
    const dayParsed = parseDays(cols[1] ?? '');
    const practiceDay: DayOfWeek = dayParsed[0] ?? 'MON';
    if (dayParsed.length === 0 && (cols[1] ?? '').trim()) {
      warnings.push(`Row ${i + 1}: unrecognised practice day "${cols[1]}" — defaulted to MON.`);
    }
    const firstName = (cols[2] ?? '').trim();
    const lastName = (cols[3] ?? '').trim();
    const email = (cols[4] ?? '').trim().toLowerCase();

    let team = bySlot.get(slotNum);
    if (!team) {
      team = {
        id: existingBySlot.get(slotNum) ?? crypto.randomUUID(),
        slotIndex: slotNum,
        practiceDay,
        coaches: [],
      };
      bySlot.set(slotNum, team);
    }
    if (email) {
      team.coaches.push({ firstName, lastName, email });
    }
  }

  const teams = [...bySlot.values()].sort((a, b) => a.slotIndex - b.slotIndex);
  return { teams, warnings };
}

function teamAccessSummary(
  team: Team,
  memberByEmail: ReadonlyMap<string, DivisionMember>,
): { label: string; color: string } {
  if (team.coaches.length === 0) return { label: 'Not invited', color: S5_BRAND.warnOrange };
  let invited = 0;
  let signedIn = 0;
  for (const c of team.coaches) {
    const m = memberByEmail.get(c.email.trim().toLowerCase());
    if (m) {
      invited++;
      if (typeof m.signedInAt === 'number') signedIn++;
    }
  }
  if (invited === 0) return { label: 'Not invited', color: S5_BRAND.warnOrange };
  if (signedIn === team.coaches.length) return { label: '✓ Signed in', color: S5_BRAND.okGreen };
  if (signedIn > 0) return { label: `${signedIn}/${team.coaches.length} signed in`, color: S5_BRAND.okGreen };
  return { label: 'Invite sent', color: S5_BRAND.inkMuted };
}

/**
 * Teams & Coaches Setup Screen (`docs/mocks/TeamsSetup.png`, D17).
 *
 * App is the source of truth: add/edit teams, structured practice days, structured coaches,
 * optional one-time spreadsheet import with preview + Undo, and Re-roll tie-break seed.
 */
export function TeamsSetupScreen({
  divisionId,
  onBack,
  onParseTeamsFile,
}: TeamsSetupScreenProps) {
  const { useDraft } = useAppHooks();
  const draft = useDraft(divisionId);

  const [teams, setTeams] = useState<Team[]>([]);
  const [rounds, setRounds] = useState(10);
  const [dirty, setDirty] = useState(false);

  const [addingCoachTeamId, setAddingCoachTeamId] = useState<string | null>(null);
  const [coachFirst, setCoachFirst] = useState('');
  const [coachLast, setCoachLast] = useState('');
  const [coachEmail, setCoachEmail] = useState('');

  const [importPreview, setImportPreview] = useState<TeamsImportPreview | null>(null);
  const [lastImport, setLastImport] = useState<LastImportUndo | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDirty(false);
    setImportPreview(null);
    setLastImport(null);
    setFeedback(null);
    setAddingCoachTeamId(null);
  }, [divisionId]);

  useEffect(() => {
    if (!draft.config || dirty) return;
    const sorted = [...draft.config.teams].sort((a, b) => a.slotIndex - b.slotIndex);
    setTeams(sorted);
    setRounds(draft.config.rounds);
  }, [draft.config, dirty]);

  const memberByEmail = useMemo(
    () => new Map(draft.members.map((m) => [m.email.toLowerCase(), m])),
    [draft.members],
  );

  if (draft.loading) {
    return (
      <div style={pageStyle}>
        <p style={{ color: S5_BRAND.inkMuted }}>Loading Teams & coaches…</p>
      </div>
    );
  }

  if (draft.error || !draft.config || !draft.derived) {
    return (
      <div style={pageStyle}>
        <div role="alert" style={errorCardStyle}>
          <strong style={{ display: 'block', marginBottom: 4 }}>Unable to open Teams & coaches</strong>
          <span>{draft.error ?? 'Division not found.'}</span>
        </div>
      </div>
    );
  }

  const { config, derived, viewer, commands, status } = draft;
  const hasLivePicks = (draft.backup?.picks.length ?? 0) > 0 || derived.canUndo;
  const isFrozen = !viewer.canManage || config.phase === 'drafting' || hasLivePicks;

  const totalCoaches = teams.reduce((sum, t) => sum + t.coaches.length, 0);

  function addTeam() {
    setFeedback(null);
    const maxSlot = teams.reduce((m, t) => Math.max(m, t.slotIndex), 0);
    const next: Team = {
      id: crypto.randomUUID(),
      slotIndex: maxSlot + 1,
      practiceDay: 'MON',
      coaches: [],
    };
    setTeams((prev) => [...prev, next]);
    setDirty(true);
  }

  function removeTeam(teamId: string) {
    setFeedback(null);
    setTeams((prev) => prev.filter((t) => t.id !== teamId));
    setDirty(true);
  }

  function updatePracticeDay(teamId: string, day: DayOfWeek) {
    setFeedback(null);
    setTeams((prev) => prev.map((t) => (t.id === teamId ? { ...t, practiceDay: day } : t)));
    setDirty(true);
  }

  function addCoachToTeam(ev: FormEvent, teamId: string) {
    ev.preventDefault();
    setFeedback(null);
    const email = coachEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFeedback({ kind: 'error', text: 'Enter a valid coach email address.' });
      return;
    }
    const newCoach: Coach = {
      firstName: coachFirst.trim(),
      lastName: coachLast.trim(),
      email,
    };
    if (!newCoach.lastName) {
      setFeedback({ kind: 'error', text: 'Enter the coach’s last name.' });
      return;
    }
    setTeams((prev) =>
      prev.map((t) => (t.id === teamId ? { ...t, coaches: [...t.coaches, newCoach] } : t)),
    );
    setCoachFirst('');
    setCoachLast('');
    setCoachEmail('');
    setAddingCoachTeamId(null);
    setDirty(true);
  }

  function removeCoachFromTeam(teamId: string, email: string) {
    setFeedback(null);
    setTeams((prev) =>
      prev.map((t) =>
        t.id === teamId
          ? { ...t, coaches: t.coaches.filter((c) => c.email.toLowerCase() !== email.toLowerCase()) }
          : t,
      ),
    );
    setDirty(true);
  }

  async function handleSave() {
    setFeedback(null);
    const res = await commands.saveTeams({ teams, rounds });
    if (!res.ok) {
      setFeedback({ kind: 'error', text: res.reason ?? 'Could not save teams.' });
      return;
    }
    setDirty(false);
    setFeedback({ kind: 'ok', text: `Saved ${teams.length} teams and ${totalCoaches} coaches.` });
  }

  async function handleFileChange(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setFeedback(null);
    try {
      let preview: TeamsImportPreview;
      if (onParseTeamsFile) {
        preview = await onParseTeamsFile(file);
      } else if (/\.xlsx?$/i.test(file.name)) {
        setFeedback({ kind: 'error', text: 'Please export as .csv, or use the full app spreadsheet importer.' });
        return;
      } else {
        const text = await file.text();
        preview = { ...parseSimpleTeamsCsv(text, config.teams), fileName: file.name };
      }
      if (preview.teams.length === 0) {
        setFeedback({
          kind: 'error',
          text: preview.warnings[0] ?? 'No valid teams found in that spreadsheet.',
        });
        return;
      }
      setImportPreview({ ...preview, fileName: preview.fileName ?? file.name });
    } catch (e) {
      setFeedback({ kind: 'error', text: e instanceof Error ? e.message : 'Could not read spreadsheet.' });
    }
  }

  async function confirmImport() {
    if (!importPreview) return;
    setFeedback(null);
    const prevTeams = config.teams;
    const prevRounds = config.rounds;
    const res = await commands.saveTeams({ teams: importPreview.teams, rounds });
    if (!res.ok) {
      setFeedback({ kind: 'error', text: res.reason ?? 'Could not import teams.' });
      return;
    }
    const coachCount = importPreview.teams.reduce((s, t) => s + t.coaches.length, 0);
    setTeams(importPreview.teams);
    setDirty(false);
    setLastImport({
      fileName: importPreview.fileName ?? 'spreadsheet',
      teamCount: importPreview.teams.length,
      coachCount,
      previousTeams: prevTeams,
      previousRounds: prevRounds,
    });
    setImportPreview(null);
  }

  async function undoImport() {
    if (!lastImport) return;
    setFeedback(null);
    const res = await commands.saveTeams({
      teams: lastImport.previousTeams,
      rounds: lastImport.previousRounds,
    });
    if (!res.ok) {
      setFeedback({ kind: 'error', text: res.reason ?? 'Could not undo import.' });
      return;
    }
    setTeams(lastImport.previousTeams);
    setRounds(lastImport.previousRounds);
    setDirty(false);
    setLastImport(null);
    setFeedback({ kind: 'ok', text: 'Reverted imported teams.' });
  }

  async function handleRerollSeed() {
    setFeedback(null);
    const res = await commands.rerollTieBreakSeed();
    if (!res.ok) {
      setFeedback({ kind: 'error', text: res.reason ?? 'Could not re-roll tie-break seed.' });
      return;
    }
    setFeedback({ kind: 'ok', text: 'Tie-break seed re-rolled.' });
  }

  return (
    <div style={pageStyle}>
      <div style={{ maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Header */}
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {onBack && (
              <button type="button" onClick={onBack} style={backLinkStyle}>
                ‹ Back
              </button>
            )}
            <span style={{ fontSize: 13, fontWeight: 700, color: S5_BRAND.navy, letterSpacing: '0.04em' }}>
              {DIVISION_LABELS[config.division]} · {config.seasonType} · COMMISSIONER SETUP
            </span>
            <h1 style={{ margin: 0, fontSize: 30, fontWeight: 700 }}>Teams &amp; coaches</h1>
            <span style={{ fontSize: 14, color: S5_BRAND.inkMuted }}>
              {teams.length} teams · {totalCoaches} coaches · enter coaches here, or start from a spreadsheet · team names are picked after the draft
            </span>
          </div>

          {!isFrozen && (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: S5_BRAND.inkMuted }}>
                Rounds
                <input
                  type="number"
                  aria-label="Rounds"
                  min={1}
                  max={30}
                  value={rounds}
                  onChange={(ev) => {
                    setRounds(Math.max(1, Number(ev.target.value) || 1));
                    setDirty(true);
                  }}
                  style={{ ...smallInputStyle, width: 64, textAlign: 'center' }}
                />
              </label>

              <button
                type="button"
                disabled={status.rerollTieBreakSeed.pending}
                onClick={() => void handleRerollSeed()}
                style={secondaryButtonStyle}
                title={`Current tie-break seed: ${config.tieBreakSeed}`}
              >
                Re-roll tie-break seed
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                aria-label="Import teams spreadsheet"
                onChange={(ev) => void handleFileChange(ev)}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                style={secondaryButtonStyle}
              >
                Import from spreadsheet
              </button>

              <button type="button" onClick={addTeam} style={primaryButtonStyle}>
                + Add team
              </button>
            </div>
          )}
        </header>

        {/* Tie-break seed info + frozen notice */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 12, color: S5_BRAND.inkMuted }}>
          <span>
            Tie-break seed: <code style={{ fontWeight: 600 }}>{config.tieBreakSeed}</code> (deterministic; re-rollable until Start draft)
          </span>
          {isFrozen && (
            <span style={{ color: S5_BRAND.warnOrangeDark, fontWeight: 600 }}>
              {viewer.canManage ? 'Teams & coaches are frozen once the draft starts.' : 'View only.'}
            </span>
          )}
        </div>

        {/* Import preview confirmation box */}
        {importPreview && (
          <div
            role="region"
            aria-label="Spreadsheet import preview"
            style={{
              background: S5_BRAND.navySoft,
              border: `1px solid ${S5_BRAND.navyBorder}`,
              borderRadius: 12,
              padding: '12px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              color: S5_BRAND.navyDark,
              fontSize: 13,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span>
                <strong>Preview ({importPreview.fileName}):</strong> {importPreview.teams.length} teams,{' '}
                {importPreview.teams.reduce((s, t) => s + t.coaches.length, 0)} coaches.
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  disabled={status.saveTeams.pending}
                  onClick={() => void confirmImport()}
                  style={smallPrimaryBtnStyle}
                >
                  Apply import
                </button>
                <button
                  type="button"
                  onClick={() => setImportPreview(null)}
                  style={smallSecondaryBtnStyle}
                >
                  Cancel
                </button>
              </div>
            </div>
            {importPreview.warnings.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18, color: S5_BRAND.warnOrangeDark }}>
                {importPreview.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Post-import summary + Undo banner (TeamsSetup.dc.html L30-33) */}
        {lastImport && (
          <div
            style={{
              background: S5_BRAND.navySoft,
              border: `1px solid ${S5_BRAND.navyBorder}`,
              borderRadius: 12,
              padding: '10px 14px',
              fontSize: 13,
              color: S5_BRAND.navyDark,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <span>
              <strong>
                Imported {lastImport.teamCount} teams from {lastImport.fileName}
              </strong>{' '}
              — {lastImport.coachCount} coaches, {lastImport.teamCount} practice days. Review below; from now on, edit here (no re-sync needed).
            </span>
            <button
              type="button"
              onClick={() => void undoImport()}
              style={{
                border: 'none',
                background: 'transparent',
                color: S5_BRAND.navy,
                fontWeight: 700,
                cursor: 'pointer',
                textDecoration: 'underline',
                whiteSpace: 'nowrap',
              }}
            >
              Undo import
            </button>
          </div>
        )}

        {/* Feedback / error banner */}
        {feedback && (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            style={{
              background: feedback.kind === 'error' ? S5_BRAND.warnRedBg : S5_BRAND.okBg,
              border: `1px solid ${feedback.kind === 'error' ? S5_BRAND.warnRedBorder : '#A7F3D0'}`,
              color: feedback.kind === 'error' ? S5_BRAND.warnRed : S5_BRAND.okGreen,
              borderRadius: 10,
              padding: '10px 14px',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {feedback.text}
          </div>
        )}

        {/* Unsaved changes bar */}
        {dirty && !isFrozen && (
          <div
            style={{
              background: S5_BRAND.warnOrangeBg,
              border: `1px solid ${S5_BRAND.warnOrangeBorder}`,
              borderRadius: 12,
              padding: '10px 14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 13,
              color: S5_BRAND.warnOrangeDark,
            }}
          >
            <span>You have unsaved changes to Teams &amp; coaches.</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={() => {
                  setTeams([...config.teams].sort((a, b) => a.slotIndex - b.slotIndex));
                  setRounds(config.rounds);
                  setDirty(false);
                }}
                style={smallSecondaryBtnStyle}
              >
                Discard
              </button>
              <button
                type="button"
                disabled={status.saveTeams.pending}
                onClick={() => void handleSave()}
                style={smallPrimaryBtnStyle}
              >
                {status.saveTeams.pending ? 'Saving…' : 'Save teams & coaches'}
              </button>
            </div>
          </div>
        )}

        {/* Teams Table (TeamsSetup.dc.html L34-65) */}
        <div
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 14,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '48px 170px 130px minmax(0, 1fr) 190px 130px',
              gap: 12,
              padding: '10px 16px',
              background: S5_BRAND.surfaceMuted,
              borderBottom: `1px solid ${S5_BRAND.border}`,
              fontSize: 11,
              fontWeight: 700,
              color: S5_BRAND.inkMuted,
              letterSpacing: '0.03em',
            }}
          >
            <span>#</span>
            <span>TEAM NAME</span>
            <span>PRACTICE DAY</span>
            <span>COACHES (NAME · EMAIL)</span>
            <span>BOARD SHOWS</span>
            <span>SIGN-IN</span>
          </div>

          {teams.length === 0 && (
            <div style={{ padding: '24px 16px', fontSize: 14, color: S5_BRAND.inkMuted }}>
              No teams yet. Click <strong>+ Add team</strong> or <strong>Import from spreadsheet</strong> to set up your division.
            </div>
          )}

          {teams.map((team) => {
            const boardLabel = team.coaches.map((c) => c.lastName.trim()).filter(Boolean).join('/') || '—';
            const access = teamAccessSummary(team, memberByEmail);
            const addingHere = addingCoachTeamId === team.id;

            return (
              <div
                key={team.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '48px 170px 130px minmax(0, 1fr) 190px 130px',
                  gap: 12,
                  padding: '12px 16px',
                  borderBottom: `1px solid ${S5_BRAND.rowDivider}`,
                  alignItems: 'start',
                }}
              >
                {/* Slot # + remove team */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: S5_BRAND.inkMuted }}>{team.slotIndex}</span>
                  {!isFrozen && (
                    <button
                      type="button"
                      aria-label={`Remove Team ${team.slotIndex}`}
                      onClick={() => removeTeam(team.id)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: S5_BRAND.inkSubtle,
                        fontSize: 11,
                        cursor: 'pointer',
                        padding: 0,
                        textAlign: 'left',
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>

                {/* Placeholder team name */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <input
                    aria-label={`Team ${team.slotIndex} name`}
                    disabled
                    value={config.teamNames?.[team.id] ?? ''}
                    placeholder={`Team ${team.slotIndex}`}
                    style={{
                      font: 'inherit',
                      fontSize: 14,
                      height: 38,
                      padding: '0 10px',
                      border: `1.5px dashed ${S5_BRAND.borderStrong}`,
                      borderRadius: 8,
                      background: S5_BRAND.surfaceMuted,
                      color: S5_BRAND.inkMuted,
                      boxSizing: 'border-box',
                    }}
                  />
                  <span style={{ fontSize: 11, color: S5_BRAND.inkSubtle }}>Named after the draft</span>
                </div>

                {/* Practice day */}
                <select
                  aria-label={`Team ${team.slotIndex} practice day`}
                  disabled={isFrozen}
                  value={team.practiceDay}
                  onChange={(ev) => updatePracticeDay(team.id, ev.target.value as DayOfWeek)}
                  style={{
                    font: 'inherit',
                    fontSize: 14,
                    fontWeight: 600,
                    height: 38,
                    padding: '0 8px',
                    border: `1.5px solid ${S5_BRAND.borderStrong}`,
                    borderRadius: 8,
                    background: S5_BRAND.surface,
                    color: S5_BRAND.warnOrangeDark,
                  }}
                >
                  {ALL_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                {/* Coaches list */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {team.coaches.map((c) => (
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
                        <span style={{ fontSize: 14, fontWeight: 600 }}>
                          {`${c.firstName} ${c.lastName}`.trim()}
                        </span>
                        <span style={{ fontSize: 12, color: S5_BRAND.inkMuted, overflowWrap: 'anywhere' }}>{c.email}</span>
                      </div>
                      {!isFrozen && (
                        <button
                          type="button"
                          aria-label={`Remove ${`${c.firstName} ${c.lastName}`.trim()}`}
                          onClick={() => removeCoachFromTeam(team.id, c.email)}
                          style={iconRemoveBtnStyle}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}

                  {!isFrozen &&
                    (addingHere ? (
                      <form
                        onSubmit={(ev) => addCoachToTeam(ev, team.id)}
                        style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}
                      >
                        <input
                          type="text"
                          placeholder="First name"
                          aria-label={`Team ${team.slotIndex} coach first name`}
                          value={coachFirst}
                          onChange={(ev) => setCoachFirst(ev.target.value)}
                          style={{ ...smallInputStyle, width: 105 }}
                        />
                        <input
                          type="text"
                          placeholder="Last name"
                          aria-label={`Team ${team.slotIndex} coach last name`}
                          value={coachLast}
                          onChange={(ev) => setCoachLast(ev.target.value)}
                          required
                          style={{ ...smallInputStyle, width: 115 }}
                        />
                        <input
                          type="email"
                          placeholder="coach@example.com"
                          aria-label={`Team ${team.slotIndex} coach email`}
                          value={coachEmail}
                          onChange={(ev) => setCoachEmail(ev.target.value)}
                          required
                          style={{ ...smallInputStyle, flex: '1 1 160px' }}
                        />
                        <button type="submit" style={smallPrimaryBtnStyle}>
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingCoachTeamId(null);
                            setCoachFirst('');
                            setCoachLast('');
                            setCoachEmail('');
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
                          setAddingCoachTeamId(team.id);
                          setCoachFirst('');
                          setCoachLast('');
                          setCoachEmail('');
                        }}
                        style={textLinkButtonStyle}
                      >
                        + Add coach
                      </button>
                    ))}
                </div>

                {/* Board label preview */}
                <span
                  style={{
                    fontSize: 14,
                    fontWeight: 700,
                    color: S5_BRAND.coachBlue,
                    background: S5_BRAND.headerRowGrey,
                    borderRadius: 6,
                    padding: '8px 10px',
                    alignSelf: 'start',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {boardLabel}
                </span>

                {/* Sign-in status */}
                <span style={{ fontSize: 12, fontWeight: 600, color: access.color, paddingTop: 10 }}>
                  {access.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Footer note matching mock */}
        <p style={{ margin: 0, fontSize: 12, color: S5_BRAND.inkMuted, lineHeight: 1.5 }}>
          Each coach is a person: the board label is built from last names (“Subramanian/Jones”), each email gets coach access to this division, and last names + emails drive coach’s-kid suggestions. Spreadsheet columns for import: Team #, Practice day, Coach first name, Coach last name, Coach email (one row per coach).
        </p>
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

const backLinkStyle: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  color: S5_BRAND.navy,
  fontSize: 13,
  fontWeight: 700,
  padding: 0,
  cursor: 'pointer',
  alignSelf: 'flex-start',
};

const primaryButtonStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 14,
  fontWeight: 700,
  minHeight: 40,
  padding: '0 16px',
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
