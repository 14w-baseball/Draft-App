import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  ALL_DAYS,
  MAX_COACHES_PER_TEAM,
  MAX_ROUNDS,
  MAX_TEAMS,
  parseDays,
  parseTeamsCoachesSheet,
  type Coach,
  type DayOfWeek,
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
    setStashedTeams([]);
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
    setStashedTeams([]);
    setDirty(false);
    setLastImport(null);
    setFeedback({ kind: 'ok', text: 'Reverted imported teams.' });
  }

  const discard = () => {
    setTeams([...config.teams].sort((a, b) => a.slotIndex - b.slotIndex));
    setRounds(config.rounds);
    setStashedTeams([]);
    setTeamCountText(null);
    setRoundsText(null);
    setDirty(false);
    setFeedback(null);
  };

  return (
    <div style={pageStyle}>
      <div style={{ maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {onBack && (
          <button type="button" onClick={onBack} style={backLinkStyle}>
            ‹ Back
          </button>
        )}
        {/* One header line: title, teams, rounds, import, save (M). */}
        <header aria-label="Division settings" style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Teams &amp; coaches</h1>
          <label style={settingLabelStyle}>
            Teams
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
            Rounds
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
          <span style={{ fontSize: 13, color: S5_BRAND.inkMuted }}>{totalCoaches} coaches</span>
          {isFrozen ? (
            <span style={{ marginLeft: 'auto', fontSize: 13, color: S5_BRAND.warnOrangeDark, fontWeight: 600 }}>
              {viewer.canManage ? 'Teams & coaches are frozen once the draft starts.' : 'View only.'}
            </span>
          ) : (
            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
              {dirty && (
                <>
                  <span style={{ fontSize: 13, fontWeight: 600, color: S5_BRAND.warnOrangeDark }}>Unsaved changes</span>
                  <button type="button" onClick={discard} style={smallSecondaryBtnStyle}>
                    Discard
                  </button>
                </>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                aria-label="Import teams spreadsheet"
                onChange={(ev) => void handleFileChange(ev)}
                style={{ display: 'none' }}
              />
              <button type="button" onClick={() => fileInputRef.current?.click()} style={smallSecondaryBtnStyle}>
                Import from spreadsheet
              </button>
              <button
                type="button"
                disabled={!dirty || status.saveTeams.pending}
                onClick={() => void handleSave()}
                style={{ ...smallPrimaryBtnStyle, opacity: dirty ? 1 : 0.45, cursor: dirty ? 'pointer' : 'default' }}
              >
                {status.saveTeams.pending ? 'Saving…' : 'Save'}
              </button>
            </div>
          )}
        </header>

        {/* Import preview confirmation box */}
        {importPreview && (
          <div
            role="region"
            aria-label="Spreadsheet import preview"
            style={{
              background: S5_BRAND.navySoft,
              border: `1px solid ${S5_BRAND.navyBorder}`,
              borderRadius: 10,
              padding: '8px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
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
                <button type="button" onClick={() => setImportPreview(null)} style={smallSecondaryBtnStyle}>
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

        {/* Post-import summary + Undo */}
        {lastImport && (
          <div
            style={{
              background: S5_BRAND.navySoft,
              border: `1px solid ${S5_BRAND.navyBorder}`,
              borderRadius: 10,
              padding: '6px 12px',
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
              — {lastImport.coachCount} coaches.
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

        {feedback && (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            style={{
              background: feedback.kind === 'error' ? S5_BRAND.warnRedBg : S5_BRAND.okBg,
              border: `1px solid ${feedback.kind === 'error' ? S5_BRAND.warnRedBorder : '#A7F3D0'}`,
              color: feedback.kind === 'error' ? S5_BRAND.warnRed : S5_BRAND.okGreen,
              borderRadius: 10,
              padding: '6px 12px',
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            {feedback.text}
          </div>
        )}

        {/* Teams table: one line per team, two coach slots (M). */}
        <div
          role="table"
          aria-label="Teams"
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 10,
            overflowX: 'auto',
          }}
        >
          <div role="row" style={{ ...teamGridStyle, ...tableHeadStyle }}>
            <span role="columnheader">Team</span>
            <span role="columnheader">Practice</span>
            <span role="columnheader">Coach 1 — first · last · email</span>
            <span role="columnheader">Coach 2 — first · last · email</span>
          </div>

          {teams.map((team, rowIdx) => {
            const extras = team.coaches.slice(MAX_COACHES_PER_TEAM);
            return (
              <div
                key={team.id}
                role="row"
                aria-label={`Team ${team.slotIndex}`}
                style={{
                  ...teamGridStyle,
                  padding: '4px 12px',
                  background: rowIdx % 2 ? S5_BRAND.surfaceMuted : S5_BRAND.surface,
                  borderTop: `1px solid ${S5_BRAND.rowDivider}`,
                }}
              >
                <span style={{ fontSize: 15, fontWeight: 700 }}>{team.slotIndex}</span>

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
                    <div key={slot} style={coachCellStyle}>
                      <input
                        type="text"
                        placeholder="First"
                        aria-label={`${label} first name`}
                        disabled={isFrozen}
                        value={c.firstName}
                        onChange={(ev) => setCoachField(team.id, slot, 'firstName', ev.target.value)}
                        style={fieldStyle}
                      />
                      <input
                        type="text"
                        placeholder="Last"
                        aria-label={`${label} last name`}
                        disabled={isFrozen}
                        value={c.lastName}
                        onChange={(ev) => setCoachField(team.id, slot, 'lastName', ev.target.value)}
                        style={fieldStyle}
                      />
                      <input
                        type="email"
                        placeholder="Email"
                        aria-label={`${label} email`}
                        disabled={isFrozen}
                        value={c.email}
                        onChange={(ev) => setCoachField(team.id, slot, 'email', ev.target.value)}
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
                        <span />
                      )}
                    </div>
                  );
                })}

                {extras.length > 0 && (
                  <div role="alert" style={{ gridColumn: '1 / -1', fontSize: 13, color: S5_BRAND.warnRed, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', paddingBottom: 4 }}>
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
      </div>
    </div>
  );
}

const pageStyle: React.CSSProperties = {
  minHeight: '100vh',
  background: S5_BRAND.pageBg,
  color: S5_BRAND.ink,
  fontFamily: 'Inter, system-ui, sans-serif',
  padding: '14px 24px',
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
  fontSize: 12,
  width: 26,
  height: 30,
  borderRadius: 8,
  border: 'none',
  background: '#F3F4F6',
  color: '#374151',
  cursor: 'pointer',
};


const teamGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '44px 84px minmax(380px, 1fr) minmax(380px, 1fr)',
  gap: 12,
  alignItems: 'center',
  minWidth: 940,
};

const coachCellStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1.2fr 2fr 26px',
  gap: 4,
  minWidth: 0,
};

const tableHeadStyle: React.CSSProperties = {
  padding: '6px 12px',
  background: S5_BRAND.surfaceMuted,
  fontSize: 11,
  fontWeight: 700,
  color: S5_BRAND.inkMuted,
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
};

const fieldStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  height: 30,
  padding: '0 8px',
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  borderRadius: 6,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  boxSizing: 'border-box',
  minWidth: 0,
};

const settingLabelStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  fontSize: 13,
  fontWeight: 700,
  color: S5_BRAND.inkMuted,
};

const settingInputStyle: React.CSSProperties = {
  ...fieldStyle,
  width: 56,
  fontSize: 14,
  fontWeight: 700,
  textAlign: 'center',
};
