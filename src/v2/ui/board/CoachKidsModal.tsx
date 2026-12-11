import { useMemo, useState } from 'react';
import {
  computeAdjustmentForTargetRound,
  enrollmentNameKey,
  formatDayShort,
  getPracticeConflicts,
  type CoachKidPlacement,
  type CommandResult,
  type DerivedDraftState,
  type DivisionConfig,
} from '../../core';
import { suggestCoachKids } from '../review/coachKidSuggest';
import { BRAND } from '../shared/theme';

export interface CoachKidsModalProps {
  config: DivisionConfig;
  derived: DerivedDraftState;
  teamLabel(teamId: string): string;
  pending: boolean;
  placeCoachKids(kids: CoachKidPlacement[]): Promise<CommandResult>;
  removePreDraft(slotKey: string): Promise<CommandResult>;
  setPlayerAdjustment(playerId: string, adjustment: number | null, reason?: string): Promise<CommandResult>;
  onClose(): void;
}

/** Every team needs this many coach's kids on the board before the draft (M). */
export const COACH_KIDS_PER_TEAM = 2;

interface KidRow {
  key: string;
  playerId: string;
  teamId: string;
  /** 'placed' = already on the board; 'suggested' = found by coach name; 'added' = picked by hand. */
  kind: 'placed' | 'suggested' | 'added';
  slotKey?: string;
  round: number;
  isSibling: boolean;
  /** Suggestions only: the coach's last name or "coach email" the kid matched on. */
  matchedOn?: string;
  /** Other teams this kid also matches (suggestions only). */
  alsoTeams: string[];
}

/**
 * Board set up: coaches' kids (M). One list, one card per team in board column order. Each card
 * shows the kids found by the coach's last name or email and the kids already on the board, and
 * highlights the team when it has fewer than {@link COACH_KIDS_PER_TEAM}. Found kids always start
 * unticked: the commissioner confirms each one with the coaches (ticked = goes on the board on Save).
 * Kids follow the ranking: moving a placed kid's round re-ranks them there.
 */
export function CoachKidsModal({
  config,
  derived,
  teamLabel,
  pending,
  placeCoachKids,
  removePreDraft,
  setPlayerAdjustment,
  onClose,
}: CoachKidsModalProps) {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Kids who can't make their team's practice day are flagged; saving them needs a confirm (M).
  const [confirmConflicts, setConfirmConflicts] = useState(false);
  /** The commissioner's tick changes, by row key; rows not here use their default. */
  const [tickOverride, setTickOverride] = useState<Map<string, boolean>>(() => new Map());
  const [added, setAdded] = useState<Array<{ teamId: string; playerId: string }>>([]);
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [addPlayer, setAddPlayer] = useState('');

  const poolById = useMemo(() => new Map(derived.pool.map((p) => [p.id, p])), [derived.pool]);
  const projected = (playerId: string) => Math.min(config.rounds, poolById.get(playerId)?.fullPoolProjectedRound ?? config.rounds);
  const teams = useMemo(() => [...config.teams].sort((a, b) => a.slotIndex - b.slotIndex), [config.teams]);
  const teamById = new Map(config.teams.map((t) => [t.id, t]));

  const suggestions = useMemo(
    () =>
      suggestCoachKids(derived.pool, config.teams, config.rounds, derived.board, derived.takenPlayerIds).flatMap((s) =>
        s.players.map((x) => ({ teamId: s.teamId, playerId: x.player.id, isSibling: x.isSiblingOfMatch, matchedOn: x.matchedOn })),
      ),
    [derived, config.teams, config.rounds],
  );
  const teamsByPlayer = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of suggestions) m.set(s.playerId, [...(m.get(s.playerId) ?? []), s.teamId]);
    return m;
  }, [suggestions]);

  const rows: KidRow[] = [
    ...Object.values(derived.board)
      .filter((e) => e.source === 'pre_draft')
      .map((e) => ({
        key: `placed:${e.slotKey}`,
        playerId: e.playerId,
        teamId: e.teamId,
        kind: 'placed' as const,
        slotKey: e.slotKey,
        round: e.round,
        isSibling: false,
        alsoTeams: [],
      })),
    ...suggestions.map((s) => ({
      key: `suggested:${s.teamId}:${s.playerId}`,
      playerId: s.playerId,
      teamId: s.teamId,
      kind: 'suggested' as const,
      round: projected(s.playerId),
      isSibling: s.isSibling,
      matchedOn: s.matchedOn,
      alsoTeams: (teamsByPlayer.get(s.playerId) ?? []).filter((t) => t !== s.teamId),
    })),
    ...added.map((m) => ({
      key: `added:${m.teamId}:${m.playerId}`,
      playerId: m.playerId,
      teamId: m.teamId,
      kind: 'added' as const,
      round: projected(m.playerId),
      isSibling: false,
      alsoTeams: [],
    })),
  ];
  // Placed and hand-picked kids start ticked; a found kid is never ticked until the commissioner confirms (M).
  const defaultTicked = (r: KidRow) => r.kind !== 'suggested';
  const isTicked = (r: KidRow) => tickOverride.get(r.key) ?? defaultTicked(r);
  const setTicked = (r: KidRow, on: boolean) =>
    setTickOverride((prev) => {
      const next = new Map(prev);
      next.set(r.key, on);
      // One team per kid: ticking this unticks the kid's other matches.
      if (on) for (const o of rows) if (o.playerId === r.playerId && o.key !== r.key) next.set(o.key, false);
      return next;
    });

  const toRemove = rows.filter((r) => r.kind === 'placed' && !isTicked(r));
  const toPlace: CoachKidPlacement[] = rows
    .filter((r) => r.kind !== 'placed' && isTicked(r))
    .map((r) => ({ playerId: r.playerId, teamId: r.teamId }));
  const dirty = toRemove.length > 0 || toPlace.length > 0;
  const countFor = (teamId: string) => rows.filter((r) => r.teamId === teamId && isTicked(r)).length;
  const shortTeams = teams.filter((t) => countFor(t.id) < COACH_KIDS_PER_TEAM);

  /** The team's practice day if this kid can't play it, else null. */
  const conflictDay = (playerId: string, teamId: string) => {
    const team = teamById.get(teamId);
    const kid = poolById.get(playerId);
    if (!team || !kid) return null;
    return getPracticeConflicts([team.practiceDay], kid.unavailableDays)[0] ?? null;
  };
  const placeConflicts = toPlace.filter((c) => conflictDay(c.playerId, c.teamId) !== null);
  const pickable = derived.pool
    .filter((p) => !derived.takenPlayerIds.has(p.id) && !rows.some((r) => r.playerId === p.id && isTicked(r)))
    .sort((a, b) => a.name.localeCompare(b.name));

  const report = (res: CommandResult) => {
    if (!res.ok) {
      setError(res.reason ?? 'Something went wrong.');
      return false;
    }
    setError(null);
    if (res.warnings.length) setNote(res.warnings.join(' '));
    return true;
  };

  async function save(override = false) {
    if (!dirty) return;
    if (placeConflicts.length > 0 && !override) {
      setConfirmConflicts(true);
      return;
    }
    setConfirmConflicts(false);
    setNote(null);
    for (const r of toRemove) {
      if (!report(await removePreDraft(r.slotKey!))) return;
      // Off the board, the kid is found again by name and starts unticked: drop any old tick (agy #56).
      setTickOverride((prev) => {
        const next = new Map(prev);
        next.delete(`suggested:${r.teamId}:${r.playerId}`);
        // And the slot's own untick, so a kid moved into it before a retry isn't left unticked (agy #57).
        next.delete(r.key);
        return next;
      });
    }
    if (toPlace.length > 0 && !report(await placeCoachKids(toPlace))) return;
    // Everything ticked is on the board now; found kids go back to unticked.
    setTickOverride(new Map());
    setAdded([]);
    setNote((n) => n ?? 'Saved.');
  }

  async function moveTo(playerId: string, round: number) {
    const adj = computeAdjustmentForTargetRound(derived.pool, playerId, round, config.teams.length);
    if (adj === null) {
      setError(`Can't move to Round ${round}.`);
      return;
    }
    if (report(await setPlayerAdjustment(playerId, adj === 0 ? null : adj, `Moved to Round ${round} (board set up)`))) {
      setNote('Moved. Rankings updated.');
    }
  }

  const doneCount = teams.length - shortTeams.length;
  return (
    <div onClick={onClose} style={backdrop}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Pre-draft: coaches’ kids"
        onClick={(ev) => ev.stopPropagation()}
        style={panel}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <span style={{ fontSize: 18, fontWeight: 700 }}>Pre-draft: coaches’ kids</span>
          <button type="button" onClick={onClose} style={linkBtn}>
            Close
          </button>
        </div>

        <div
          role="status"
          aria-label="Coach’s kids status"
          style={{
            ...box,
            display: 'flex',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            fontSize: 14,
            fontWeight: 700,
            ...(shortTeams.length > 0
              ? { background: BRAND.warnOrangeBg, border: '1px solid #FDE68A', color: BRAND.warnOrange }
              : { background: BRAND.okBg, border: '1px solid #A7F3D0', color: BRAND.okGreen }),
          }}
        >
          <span>
            {dirty && <span style={{ color: BRAND.navyDark }}>Not saved yet · </span>}
            {shortTeams.length > 0
              ? `⚠ ${shortTeams.length} team${shortTeams.length === 1 ? ' is' : 's are'} missing coach’s kids`
              : `✓ All ${teams.length} teams have their coach’s kids`}
          </span>
          <span style={{ color: BRAND.inkMuted, fontWeight: 600 }}>
            {doneCount} of {teams.length} teams done
          </span>
        </div>
        <span style={{ fontSize: 12.5, color: BRAND.inkMuted }}>
          Kids found by the coach’s last name or email start unticked. Confirm each one with the coaches, tick them, and
          add anyone missing. Ticked = on the board when you Save.
        </span>

        {error && (
          <div role="alert" style={{ ...box, background: BRAND.warnRedBg, color: BRAND.warnRed }}>
            {error}
          </div>
        )}
        {note && !error && (
          <div role="status" style={{ ...box, background: BRAND.navyTint, color: BRAND.navyDark }}>
            {note}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10, alignItems: 'start' }}>
          {teams.map((t) => {
            const label = teamLabel(t.id);
            // Kids in the same order as the coaches in the card's title: "Subramanian/Jones" lists Subramanian kids first (M).
            const coachIdx = (playerId: string) => {
              const nameKey = enrollmentNameKey(poolById.get(playerId)?.name ?? '');
              const i = t.coaches.findIndex((c) => {
                const k = enrollmentNameKey(c.lastName);
                return k !== '' && nameKey.endsWith(` ${k}`);
              });
              return i === -1 ? t.coaches.length : i;
            };
            const teamRows = rows
              .filter((r) => r.teamId === t.id)
              .map((r, i) => ({ r, i, c: coachIdx(r.playerId) }))
              .sort((x, y) => x.c - y.c || x.i - y.i)
              .map((x) => x.r);
            const count = countFor(t.id);
            const missing = Math.max(0, COACH_KIDS_PER_TEAM - count);
            const short = missing > 0;
            return (
              <section
                key={t.id}
                aria-label={label}
                data-short={short ? 'true' : undefined}
                style={{
                  borderRadius: 10,
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  ...(short
                    ? { background: BRAND.warnOrangeBg, border: '1.5px solid #F59E0B' }
                    : { background: BRAND.surface, border: `1px solid ${BRAND.border}` }),
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                  <strong style={{ fontSize: 15, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</strong>
                  <span data-testid={`kid-count-${t.id}`} style={{ fontSize: 13, fontWeight: 700, color: short ? BRAND.warnOrange : BRAND.okGreen, flexShrink: 0 }}>
                    {short ? `⚠ ${count} of ${COACH_KIDS_PER_TEAM}` : count > COACH_KIDS_PER_TEAM ? `✓ ${count}` : `✓ ${count} of ${COACH_KIDS_PER_TEAM}`}
                  </span>
                </div>

                {teamRows.map((r) => {
                  const name = poolById.get(r.playerId)?.name ?? r.playerId;
                  const ticked = isTicked(r);
                  const day = conflictDay(r.playerId, r.teamId);
                  return (
                    <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          aria-label={`${name} on ${label}`}
                          checked={ticked}
                          disabled={pending}
                          onChange={(ev) => {
                            if (r.kind === 'added' && !ev.target.checked) {
                              setAdded((prev) => prev.filter((m) => !(m.teamId === r.teamId && m.playerId === r.playerId)));
                            } else setTicked(r, ev.target.checked);
                          }}
                        />
                        <span style={{ fontSize: 14, minWidth: 0, color: ticked ? BRAND.ink : BRAND.inkMuted, fontWeight: ticked ? 600 : 400 }}>
                          {name}
                          {r.isSibling && <span style={sibTag}>SIB</span>}
                          {r.matchedOn && (
                            <span style={{ color: BRAND.inkMuted, fontSize: 12, fontWeight: 400 }}> · matches {r.matchedOn}</span>
                          )}
                          {day && (
                            <span style={{ color: BRAND.warnOrange, fontSize: 12, fontWeight: 700 }}>
                              {' '}
                              · ⚠ can’t play {formatDayShort(day)} ({label} practices {formatDayShort(day)})
                            </span>
                          )}
                          {r.alsoTeams.length > 0 && (
                            <span style={{ color: BRAND.warnOrange, fontSize: 12, fontWeight: 400 }}>
                              {' '}
                              · also {r.alsoTeams.map(teamLabel).join(', ')} — pick one
                            </span>
                          )}
                        </span>
                      </label>
                      {r.kind === 'placed' ? (
                        <select
                          aria-label={`Round for ${name}`}
                          value={String(r.round)}
                          disabled={pending || !ticked}
                          onChange={(ev) => void moveTo(r.playerId, Number(ev.target.value))}
                          style={select}
                        >
                          {Array.from({ length: config.rounds }, (_, i) => i + 1).map((n) => (
                            <option key={n} value={n}>
                              R{n}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span title="Projected round" style={{ fontSize: 13, fontWeight: 700, color: BRAND.inkMuted, width: 58, textAlign: 'center', flexShrink: 0 }}>
                          R{r.round}
                        </span>
                      )}
                    </div>
                  );
                })}

                {addingFor === t.id ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                    <select
                      aria-label={`Coach’s kid for ${label}`}
                      value={addPlayer}
                      onChange={(ev) => setAddPlayer(ev.target.value)}
                      style={{ ...select, width: 'auto', flex: 1, minWidth: 0 }}
                    >
                      <option value="">Player…</option>
                      {pickable.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!addPlayer}
                      onClick={() => {
                        const playerId = addPlayer;
                        // Already listed on this team (an unticked suggestion): tick that row, no duplicate (agy #56).
                        const existing = teamRows.find((r) => r.playerId === playerId);
                        if (existing) {
                          setTicked(existing, true);
                          setAddPlayer('');
                          setAddingFor(null);
                          return;
                        }
                        // One team per kid: a hand pick unticks the kid anywhere else.
                        setTickOverride((prev) => {
                          const next = new Map(prev);
                          for (const o of rows) if (o.playerId === playerId) next.set(o.key, false);
                          return next;
                        });
                        setAdded((prev) => [...prev.filter((m) => m.playerId !== playerId), { teamId: t.id, playerId }]);
                        setAddPlayer('');
                        setAddingFor(null);
                      }}
                      style={smallBtn}
                    >
                      Add
                    </button>
                    <button type="button" aria-label="Cancel" onClick={() => setAddingFor(null)} style={smallBtn}>
                      ✕
                    </button>
                  </div>
                ) : short ? (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      marginTop: 4,
                      padding: '4px 8px',
                      borderRadius: 8,
                      background: '#FEF3C7',
                    }}
                  >
                    <span style={{ color: BRAND.warnOrange, fontWeight: 700, fontSize: 13 }}>⚠ {missing} missing</span>
                    <button
                      type="button"
                      aria-label={`Add a coach’s kid to ${label}`}
                      onClick={() => {
                        setAddingFor(t.id);
                        setAddPlayer('');
                      }}
                      style={{ ...smallBtn, minHeight: 28, fontSize: 12 }}
                    >
                      + Add kid
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={`Add a coach’s kid to ${label}`}
                    onClick={() => {
                      setAddingFor(t.id);
                      setAddPlayer('');
                    }}
                    style={{ ...linkBtn, alignSelf: 'flex-start', minHeight: 26, padding: 0, fontSize: 12 }}
                  >
                    + Add kid
                  </button>
                )}
              </section>
            );
          })}
        </div>

        {confirmConflicts && placeConflicts.length > 0 && (
          <div role="alert" aria-label="Practice day conflicts" style={{ ...box, background: BRAND.warnOrangeBg, color: BRAND.warnOrange }}>
            <strong>
              {placeConflicts.length} kid{placeConflicts.length === 1 ? ' can’t' : 's can’t'} make their team’s practice day:
            </strong>{' '}
            {placeConflicts
              .map((c) => `${poolById.get(c.playerId)?.name ?? c.playerId} (${teamLabel(c.teamId)}, ${formatDayShort(conflictDay(c.playerId, c.teamId)!)})`)
              .join(', ')}
            . Save anyway?
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" disabled={pending} onClick={() => void save(true)} style={{ ...smallBtn, background: BRAND.navy, borderColor: BRAND.navy, color: '#FFFFFF' }}>
                Save anyway
              </button>
              <button type="button" onClick={() => setConfirmConflicts(false)} style={smallBtn}>
                Back
              </button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            disabled={pending || !dirty}
            onClick={() => void save()}
            style={{ ...smallBtn, minHeight: 40, padding: '0 18px', background: BRAND.navy, borderColor: BRAND.navy, color: '#FFFFFF', opacity: pending || !dirty ? 0.6 : 1 }}
          >
            {dirty ? 'Save' : 'Saved'}
          </button>
        </div>
      </div>
    </div>
  );
}

const backdrop: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 60,
  background: 'rgba(18, 22, 28, 0.45)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
};
const panel: React.CSSProperties = {
  width: '100%',
  maxWidth: 1180,
  maxHeight: '90vh',
  overflowY: 'auto',
  background: BRAND.surface,
  borderRadius: 16,
  padding: '20px 22px',
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
  color: BRAND.ink,
};
const sibTag: React.CSSProperties = {
  fontSize: 10,
  fontWeight: 700,
  color: '#9D174D',
  background: '#FCE7F3',
  borderRadius: 4,
  padding: '1px 5px',
  marginLeft: 6,
};
const box: React.CSSProperties = { borderRadius: 10, padding: '8px 12px', fontSize: 13 };
const select: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  height: 30,
  width: 58,
  borderRadius: 8,
  border: `1px solid ${BRAND.borderStrong}`,
  background: BRAND.surface,
  padding: '0 6px',
};
const smallBtn: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  minHeight: 32,
  padding: '0 10px',
  borderRadius: 8,
  border: `1.5px solid ${BRAND.borderStrong}`,
  background: BRAND.surface,
  color: BRAND.ink,
  cursor: 'pointer',
};
const linkBtn: React.CSSProperties = { ...smallBtn, border: 'none', background: 'transparent', color: BRAND.navyDark };
