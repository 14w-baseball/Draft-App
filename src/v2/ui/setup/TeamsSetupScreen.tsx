import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ALL_DAYS,
  DIVISION_LABELS,
  MAX_COACHES_PER_TEAM,
  MAX_ROUNDS,
  MAX_TEAMS,
  parseDays,
  parseTeamsCoachesSheet,
  type Coach,
  type DayOfWeek,
  type DivisionMember,
  type Team,
  tooManyCoachesReason,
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
  /** Reads an uploaded .csv/.xlsx into rows (the entry point supplies the `data` layer's reader). */
  readSpreadsheet?: (file: File) => Promise<string[][]>;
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
  return { label: 'Not signed in yet', color: S5_BRAND.inkMuted };
}

const EMPTY_COACH: Coach = { firstName: '', lastName: '', email: '' };
const isBlankCoach = (c: Coach) => !c.firstName.trim() && !c.lastName.trim() && !c.email.trim();
/** The coaches a team really has: blank slots on screen are not coaches. */
const filledCoaches = (t: Team) => t.coaches.filter((c) => !isBlankCoach(c));
const COACH_SLOTS = Array.from({ length: MAX_COACHES_PER_TEAM }, (_, i) => i);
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
  readSpreadsheet,
}: TeamsSetupScreenProps) {
  const { useDraft } = useAppHooks();
  const draft = useDraft(divisionId);

  const [teams, setTeams] = useState<Team[]>([]);
  const [rounds, setRounds] = useState(10);
  // What the admin is typing in the two number boxes; applied only when it is a whole number
  // in range, so clearing a box or typing "1" on the way to "12" changes nothing (agy #44).
  const [teamCountText, setTeamCountText] = useState<string | null>(null);
  const [roundsText, setRoundsText] = useState<string | null>(null);
  // Teams taken off the end by lowering the count, kept until save so raising it again
  // brings them back with their coaches and practice days.
  const [stashedTeams, setStashedTeams] = useState<Team[]>([]);
  const [dirty, setDirty] = useState(false);

  const [importPreview, setImportPreview] = useState<TeamsImportPreview | null>(null);
  const [lastImport, setLastImport] = useState<LastImportUndo | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDirty(false);
    setImportPreview(null);
    setLastImport(null);
    setFeedback(null);
    setStashedTeams([]);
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

  const totalCoaches = teams.reduce((sum, t) => sum + filledCoaches(t).length, 0);

  /** Whole number in [min, max] or null. */
  const parseCount = (text: string, min: number, max: number): number | null => {
    if (!/^\d+$/.test(text.trim())) return null;
    const n = Number(text);
    return n >= min && n <= max ? n : null;
  };

  /**
   * More teams brings back any stashed ones first, then appends blank teams; fewer moves the
   * highest-numbered teams to the stash. Nothing is lost until Save.
   */
  function setTeamCount(count: number) {
    if (count === teams.length) return;
    setFeedback(null);
    if (count < teams.length) {
      setStashedTeams((st) => [...teams.slice(count), ...st]);
      setTeams(teams.slice(0, count));
    } else {
      const need = count - teams.length;
      const restored = stashedTeams.slice(0, need);
      const next = [...teams, ...restored];
      let slot = [...next, ...stashedTeams].reduce((m, t) => Math.max(m, t.slotIndex), 0);
      while (next.length < count) {
        slot += 1;
        next.push({ id: crypto.randomUUID(), slotIndex: slot, practiceDay: 'MON', coaches: [] });
      }
      setStashedTeams(stashedTeams.slice(restored.length));
      setTeams(next);
    }
    setDirty(true);
  }

  function updatePracticeDay(teamId: string, day: DayOfWeek) {
    setFeedback(null);
    setTeams((prev) => prev.map((t) => (t.id === teamId ? { ...t, practiceDay: day } : t)));
    setDirty(true);
  }

  function setCoachField(teamId: string, slot: number, field: keyof Coach, value: string) {
    setFeedback(null);
    setTeams((prev) =>
      prev.map((t) => {
        if (t.id !== teamId) return t;
        const coaches = [...t.coaches];
        while (coaches.length <= slot) coaches.push(EMPTY_COACH);
        coaches[slot] = { ...coaches[slot], [field]: value };
        return { ...t, coaches };
      }),
    );
    setDirty(true);
  }

  function removeCoach(teamId: string, slot: number) {
    setFeedback(null);
    setTeams((prev) =>
      prev.map((t) => (t.id === teamId ? { ...t, coaches: t.coaches.filter((_, i) => i !== slot) } : t)),
    );
    setDirty(true);
  }

  async function handleSave() {
    setFeedback(null);
    const cleaned: Team[] = [];
    for (const t of teams) {
      const coaches: Coach[] = [];
      for (const c of filledCoaches(t)) {
        const coach = { firstName: c.firstName.trim(), lastName: c.lastName.trim(), email: c.email.trim().toLowerCase() };
        if (!coach.lastName) {
          setFeedback({ kind: 'error', text: `Team ${t.slotIndex}: enter the coach’s last name.` });
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(coach.email)) {
          setFeedback({ kind: 'error', text: `Team ${t.slotIndex}: enter a valid email for ${coach.firstName || 'Coach'} ${coach.lastName}.` });
          return;
        }
        coaches.push(coach);
      }
      cleaned.push({ ...t, coaches });
    }
    const limit = tooManyCoachesReason(cleaned);
    if (limit) {
      setFeedback({ kind: 'error', text: limit });
      return;
    }
    const res = await commands.saveTeams({ teams: cleaned, rounds });
    if (!res.ok) {
      setFeedback({ kind: 'error', text: res.reason ?? 'Could not save teams.' });
      return;
    }
    setTeams(cleaned);
    setStashedTeams([]);
    setDirty(false);
    const coachCount = cleaned.reduce((sum, t) => sum + t.coaches.length, 0);
    setFeedback({ kind: 'ok', text: `Saved ${cleaned.length} teams, ${rounds} rounds and ${coachCount} coaches.` });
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
      } else if (readSpreadsheet) {
        // Either layout: one row per coach with Team #, or the league's one row per team.
        const parsed = parseTeamsCoachesSheet(await readSpreadsheet(file), { existingTeams: config.teams });
        preview = { teams: parsed.teams, warnings: parsed.warnings, fileName: file.name };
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
    const limit = tooManyCoachesReason(importPreview.teams);
    if (limit) {
      // Load it unsaved so the extra coach can be removed right here, then saved (agy #44).
      setTeams(importPreview.teams);
      setStashedTeams([]);
      setDirty(true);
      setImportPreview(null);
      setFeedback({ kind: 'error', text: `${limit} Remove the extra coach below, then save.` });
      return;
    }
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

  return (
    <div style={pageStyle}>
      <div style={{ maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Header */}
        <header style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {onBack && (
            <button type="button" onClick={onBack} style={backLinkStyle}>
              ‹ Back
            </button>
          )}
          <span style={{ fontSize: 13, fontWeight: 700, color: S5_BRAND.navy, letterSpacing: '0.04em' }}>
            {DIVISION_LABELS[config.division]} · {config.seasonType} · SETUP
          </span>
          <h1 style={{ margin: 0, fontSize: 30, fontWeight: 700 }}>Teams &amp; coaches</h1>
          <span style={{ fontSize: 15, color: S5_BRAND.inkMuted }}>
            {teams.length} teams · {rounds} rounds · {totalCoaches} coaches · up to {MAX_COACHES_PER_TEAM} coaches per team
          </span>
        </header>

        {/* Division settings: teams and rounds can change any time before the draft starts (M). */}
        <section
          aria-label="Division settings"
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 14,
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'flex-end',
            gap: 20,
            flexWrap: 'wrap',
          }}
        >
          <label style={settingLabelStyle}>
            Number of teams
            <input
              type="number"
              aria-label="Number of teams"
              min={2}
              max={MAX_TEAMS}
              disabled={isFrozen}
              value={teamCountText ?? String(teams.length)}
              onChange={(ev) => {
                setTeamCountText(ev.target.value);
                const n = parseCount(ev.target.value, 2, MAX_TEAMS);
                if (n !== null) setTeamCount(n);
              }}
              onBlur={() => setTeamCountText(null)}
              style={settingInputStyle}
            />
          </label>
          <label style={settingLabelStyle}>
            Rounds (players per team)
            <input
              type="number"
              aria-label="Rounds"
              min={1}
              max={MAX_ROUNDS}
              disabled={isFrozen}
              value={roundsText ?? String(rounds)}
              onChange={(ev) => {
                setRoundsText(ev.target.value);
                const n = parseCount(ev.target.value, 1, MAX_ROUNDS);
                if (n !== null && n !== rounds) {
                  setRounds(n);
                  setDirty(true);
                }
              }}
              onBlur={() => setRoundsText(null)}
              style={settingInputStyle}
            />
          </label>
          {!isFrozen && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                aria-label="Import teams spreadsheet"
                onChange={(ev) => void handleFileChange(ev)}
                style={{ display: 'none' }}
              />
              <button type="button" onClick={() => fileInputRef.current?.click()} style={secondaryButtonStyle}>
                Import from spreadsheet
              </button>
            </>
          )}
          <span style={{ fontSize: 13, color: S5_BRAND.inkMuted, flex: '1 1 260px', lineHeight: 1.45 }}>
            {isFrozen
              ? 'Locked while the draft is running.'
              : 'Change these any time before the draft starts. Fewer teams removes the highest-numbered teams when you save.'}
          </span>
        </section>

        {/* Frozen notice */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 12, color: S5_BRAND.inkMuted }}>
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
                  setStashedTeams([]);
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

        {/* Teams table: one row per team, two coach slots (M). */}
        <div
          role="table"
          aria-label="Teams"
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 14,
            overflowX: 'auto',
          }}
        >
          <div role="row" style={{ ...teamGridStyle, ...tableHeadStyle }}>
            <span role="columnheader">Team</span>
            <span role="columnheader">Practice day</span>
            <span role="columnheader">Coach 1</span>
            <span role="columnheader">Coach 2</span>
            <span role="columnheader">Board shows</span>
          </div>

          {teams.map((team, rowIdx) => {
            const coaches = filledCoaches(team);
            const boardLabel = coaches.map((c) => c.lastName.trim()).filter(Boolean).join('/') || '—';
            const access = teamAccessSummary({ ...team, coaches }, memberByEmail);
            const extras = team.coaches.slice(MAX_COACHES_PER_TEAM);

            return (
              <div
                key={team.id}
                role="row"
                aria-label={`Team ${team.slotIndex}`}
                style={{
                  ...teamGridStyle,
                  padding: '16px 20px',
                  background: rowIdx % 2 ? S5_BRAND.surfaceMuted : S5_BRAND.surface,
                  borderTop: `1px solid ${S5_BRAND.rowDivider}`,
                }}
              >
                <span style={{ fontSize: 18, fontWeight: 700, paddingTop: 8 }}>Team {team.slotIndex}</span>

                <select
                  aria-label={`Team ${team.slotIndex} practice day`}
                  disabled={isFrozen}
                  value={team.practiceDay}
                  onChange={(ev) => updatePracticeDay(team.id, ev.target.value as DayOfWeek)}
                  style={{ ...fieldStyle, fontWeight: 700, color: S5_BRAND.warnOrangeDark, width: '100%' }}
                >
                  {ALL_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                {COACH_SLOTS.map((slot) => {
                  const c = team.coaches[slot] ?? EMPTY_COACH;
                  const label = `Team ${team.slotIndex} coach ${slot + 1}`;
                  return (
                    <div key={slot} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 6, minWidth: 0 }}>
                      <input
                        type="text"
                        placeholder="First name"
                        aria-label={`${label} first name`}
                        disabled={isFrozen}
                        value={c.firstName}
                        onChange={(ev) => setCoachField(team.id, slot, 'firstName', ev.target.value)}
                        style={fieldStyle}
                      />
                      <input
                        type="text"
                        placeholder="Last name"
                        aria-label={`${label} last name`}
                        disabled={isFrozen}
                        value={c.lastName}
                        onChange={(ev) => setCoachField(team.id, slot, 'lastName', ev.target.value)}
                        style={fieldStyle}
                      />
                      {!isFrozen && !isBlankCoach(c) ? (
                        <button
                          type="button"
                          aria-label={`Clear ${label}`}
                          title="Clear this coach"
                          onClick={() => removeCoach(team.id, slot)}
                          style={iconRemoveBtnStyle}
                        >
                          ✕
                        </button>
                      ) : (
                        <span style={{ width: 36 }} />
                      )}
                      <input
                        type="email"
                        placeholder="Email"
                        aria-label={`${label} email`}
                        disabled={isFrozen}
                        value={c.email}
                        onChange={(ev) => setCoachField(team.id, slot, 'email', ev.target.value)}
                        style={{ ...fieldStyle, gridColumn: '1 / 3' }}
                      />
                    </div>
                  );
                })}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                  <span
                    style={{
                      fontSize: 15,
                      fontWeight: 700,
                      color: S5_BRAND.coachBlue,
                      background: S5_BRAND.headerRowGrey,
                      borderRadius: 8,
                      padding: '9px 12px',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {boardLabel}
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: access.color }}>{access.label}</span>
                </div>

                {extras.length > 0 && (
                  <div role="alert" style={{ gridColumn: '1 / -1', fontSize: 14, color: S5_BRAND.warnRed, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong>Only {MAX_COACHES_PER_TEAM} coaches per team.</strong> Remove:
                    {extras.map((c, i) => (
                      <button
                        key={`${c.email}-${i}`}
                        type="button"
                        disabled={isFrozen}
                        onClick={() => removeCoach(team.id, MAX_COACHES_PER_TEAM + i)}
                        style={smallSecondaryBtnStyle}
                      >
                        ✕ {`${c.firstName} ${c.lastName}`.trim() || c.email}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <p style={{ margin: 0, fontSize: 13, color: S5_BRAND.inkMuted, lineHeight: 1.5 }}>
          The board shows coaches’ last names (“Subramanian/Jones”). Each email gets coach access to this division. Team names are picked after the draft. Spreadsheet columns for import: Team #, Practice day, Coach first name, Coach last name, Coach email (one row per coach).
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
  width: 36,
  height: 40,
  borderRadius: 8,
  border: 'none',
  background: '#F3F4F6',
  color: '#374151',
  cursor: 'pointer',
};


const teamGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '96px 110px minmax(260px, 1fr) minmax(260px, 1fr) 190px',
  gap: 16,
  alignItems: 'start',
  minWidth: 980,
};

const tableHeadStyle: React.CSSProperties = {
  padding: '12px 20px',
  background: S5_BRAND.surfaceMuted,
  fontSize: 12,
  fontWeight: 700,
  color: S5_BRAND.inkMuted,
  letterSpacing: '0.05em',
  textTransform: 'uppercase',
};

const fieldStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 15,
  height: 40,
  padding: '0 12px',
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  borderRadius: 8,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  boxSizing: 'border-box',
  minWidth: 0,
};

const settingLabelStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  fontSize: 13,
  fontWeight: 700,
  color: S5_BRAND.inkMuted,
};

const settingInputStyle: React.CSSProperties = {
  ...fieldStyle,
  width: 110,
  fontSize: 18,
  fontWeight: 700,
  textAlign: 'center',
};
