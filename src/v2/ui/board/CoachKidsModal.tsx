import { useMemo, useState } from 'react';
import {
  computeAdjustmentForTargetRound,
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

/**
 * Board set up: coaches' kids (M). "Assign" places each ticked kid on their parent's team in
 * the round they project to. Their round then follows the ranking: moving a kid here re-ranks
 * them into that round (Player details shows the same move), and Undo there puts them back.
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
  const [manualTeam, setManualTeam] = useState('');
  const [manualPlayer, setManualPlayer] = useState('');
  // Kids who can't make their team's practice day are flagged; assigning them needs a confirm (M).
  const [confirmConflicts, setConfirmConflicts] = useState(false);

  const poolById = useMemo(() => new Map(derived.pool.map((p) => [p.id, p])), [derived.pool]);
  const placed = Object.values(derived.board)
    .filter((e) => e.source === 'pre_draft')
    .sort((a, b) => a.round - b.round || teamLabel(a.teamId).localeCompare(teamLabel(b.teamId)));
  const suggestions = useMemo(
    () =>
      suggestCoachKids(derived.pool, config.teams, config.rounds, derived.board, derived.takenPlayerIds).flatMap((s) =>
        s.players.map((x) => ({
          key: `${s.teamId}:${x.player.id}`,
          teamId: s.teamId,
          coachLabel: s.coachLabel,
          player: x.player,
          isSibling: x.isSiblingOfMatch,
        })),
      ),
    [derived, config.teams, config.rounds],
  );
  // A kid matching more than one team is ambiguous: left unticked, and only one team can be ticked.
  const teamsByPlayer = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of suggestions) m.set(s.player.id, [...(m.get(s.player.id) ?? []), s.teamId]);
    return m;
  }, [suggestions]);
  // Ticked by default (unambiguous ones); the commissioner unticks wrong guesses.
  const [unticked, setUnticked] = useState<Set<string>>(
    () => new Set(suggestions.filter((s) => (teamsByPlayer.get(s.player.id)?.length ?? 0) > 1).map((s) => s.key)),
  );
  const [manual, setManual] = useState<Array<CoachKidPlacement & { key: string }>>([]);
  const chosen: CoachKidPlacement[] = [
    ...suggestions.filter((s) => !unticked.has(s.key)).map((s) => ({ playerId: s.player.id, teamId: s.teamId })),
    ...manual,
  ];
  const projected = (playerId: string) => Math.min(config.rounds, poolById.get(playerId)?.fullPoolProjectedRound ?? config.rounds);
  const unplacedPlayers = derived.pool
    .filter((p) => !derived.takenPlayerIds.has(p.id) && !chosen.some((c) => c.playerId === p.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  const teamById = new Map(config.teams.map((t) => [t.id, t]));
  /** The team's practice day if this kid can't play it, else null. */
  const conflictDay = (playerId: string, teamId: string) => {
    const team = teamById.get(teamId);
    const kid = poolById.get(playerId);
    if (!team || !kid) return null;
    return getPracticeConflicts([team.practiceDay], kid.unavailableDays)[0] ?? null;
  };
  const conflictFlag = (playerId: string, teamId: string) => {
    const day = conflictDay(playerId, teamId);
    return day ? (
      <span style={{ color: BRAND.warnOrange, fontSize: 12, fontWeight: 700 }}>
        {' '}
        · ⚠ can’t play {formatDayShort(day)} ({teamLabel(teamId)} practices {formatDayShort(day)})
      </span>
    ) : null;
  };
  const chosenConflicts = chosen.filter((c) => conflictDay(c.playerId, c.teamId) !== null);

  const report = (res: CommandResult, done: string) => {
    if (!res.ok) {
      setError(res.reason ?? 'Something went wrong.');
      return false;
    }
    setError(null);
    setNote(res.warnings.length ? res.warnings.join(' ') : done);
    return true;
  };

  async function assign(override = false) {
    if (chosen.length === 0) return;
    if (chosenConflicts.length > 0 && !override) {
      setConfirmConflicts(true);
      return;
    }
    setConfirmConflicts(false);
    if (report(await placeCoachKids(chosen), `${chosen.length} placed.`)) {
      setManual([]);
      setUnticked(new Set());
    }
  }

  async function moveTo(playerId: string, round: number) {
    const adj = computeAdjustmentForTargetRound(derived.pool, playerId, round, config.teams.length);
    if (adj === null) {
      setError(`Can't move to Round ${round}.`);
      return;
    }
    report(await setPlayerAdjustment(playerId, adj === 0 ? null : adj, `Moved to Round ${round} (board set up)`), 'Moved. Rankings updated.');
  }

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
        <span style={{ fontSize: 13, color: BRAND.inkMuted, lineHeight: 1.5 }}>
          Each kid goes on their parent’s team in the round they project to, and follows the ranking from then on. Moving
          a kid to another round re-ranks them there; everyone in between shifts.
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

        <section aria-label="On the board" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={heading}>ON THE BOARD ({placed.length})</span>
          {placed.length === 0 && <span style={{ fontSize: 13, color: BRAND.inkMuted }}>None yet.</span>}
          {placed.map((e) => {
            const name = poolById.get(e.playerId)?.name ?? e.playerId;
            return (
              <div key={e.slotKey} style={row}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong>{name}</strong> · {teamLabel(e.teamId)}
                  {conflictFlag(e.playerId, e.teamId)}
                </span>
                <select
                  aria-label={`Round for ${name}`}
                  value={String(e.round)}
                  disabled={pending}
                  onChange={(ev) => void moveTo(e.playerId, Number(ev.target.value))}
                  style={select}
                >
                  {Array.from({ length: config.rounds }, (_, i) => i + 1).map((r) => (
                    <option key={r} value={r}>
                      R{r}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label={`Remove ${name} from the board`}
                  disabled={pending}
                  onClick={async () => report(await removePreDraft(e.slotKey), `${name} removed.`)}
                  style={smallBtn}
                >
                  Remove
                </button>
              </div>
            );
          })}
        </section>

        <section aria-label="Assign coaches’ kids" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={heading}>FOUND BY COACH NAME ({suggestions.length})</span>
          <span style={{ fontSize: 12, color: BRAND.inkMuted }}>
            Matched by the coach’s last name or email. Untick any that aren’t a coach’s kid.
          </span>
          {suggestions.length === 0 && <span style={{ fontSize: 13, color: BRAND.inkMuted }}>No new matches.</span>}
          {suggestions.map((s) => (
            <label key={s.key} style={{ ...row, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={!unticked.has(s.key)}
                onChange={(ev) =>
                  setUnticked((prev) => {
                    const next = new Set(prev);
                    if (ev.target.checked) {
                      next.delete(s.key);
                      // One team per kid: ticking this unticks the kid's other matches.
                      for (const o of suggestions) if (o.player.id === s.player.id && o.key !== s.key) next.add(o.key);
                    } else next.add(s.key);
                    return next;
                  })
                }
              />
              <span style={{ flex: 1, minWidth: 0 }}>
                Coach {s.coachLabel} ({teamLabel(s.teamId)}) → <strong>{s.player.name}</strong>
                {s.isSibling ? ' (sibling)' : ''}
                {conflictFlag(s.player.id, s.teamId)}
                {(teamsByPlayer.get(s.player.id)?.length ?? 0) > 1 && (
                  <span style={{ color: BRAND.warnOrange, fontSize: 12 }}>
                    {' '}
                    · also matches{' '}
                    {teamsByPlayer
                      .get(s.player.id)!
                      .filter((t) => t !== s.teamId)
                      .map(teamLabel)
                      .join(', ')}{' '}
                    — pick one
                  </span>
                )}
              </span>
              <span style={{ fontWeight: 700 }}>R{projected(s.player.id)}</span>
            </label>
          ))}

          {manual.map((m) => (
            <div key={m.key} style={row}>
              <span style={{ flex: 1 }}>
                {teamLabel(m.teamId)} → <strong>{poolById.get(m.playerId)?.name}</strong>
                {conflictFlag(m.playerId, m.teamId)}
              </span>
              <span style={{ fontWeight: 700 }}>R{projected(m.playerId)}</span>
              <button type="button" onClick={() => setManual((prev) => prev.filter((x) => x.key !== m.key))} style={smallBtn}>
                ✕
              </button>
            </div>
          ))}

          <div style={{ ...row, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>+ Add coach’s kid</span>
            <select aria-label="Coach’s team" value={manualTeam} onChange={(ev) => setManualTeam(ev.target.value)} style={select}>
              <option value="">Team…</option>
              {[...config.teams]
                .sort((a, b) => a.slotIndex - b.slotIndex)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {teamLabel(t.id)}
                  </option>
                ))}
            </select>
            <select aria-label="Coach’s kid" value={manualPlayer} onChange={(ev) => setManualPlayer(ev.target.value)} style={{ ...select, maxWidth: 220 }}>
              <option value="">Player…</option>
              {unplacedPlayers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!manualTeam || !manualPlayer}
              onClick={() => {
                setManual((prev) => [...prev, { key: `${manualTeam}:${manualPlayer}`, teamId: manualTeam, playerId: manualPlayer }]);
                setManualPlayer('');
              }}
              style={smallBtn}
            >
              Add
            </button>
          </div>
        </section>

        {confirmConflicts && chosenConflicts.length > 0 && (
          <div role="alert" aria-label="Practice day conflicts" style={{ ...box, background: BRAND.warnOrangeBg, color: BRAND.warnOrange }}>
            <strong>
              {chosenConflicts.length} kid{chosenConflicts.length === 1 ? ' can’t' : 's can’t'} make their team’s practice day:
            </strong>{' '}
            {chosenConflicts
              .map((c) => `${poolById.get(c.playerId)?.name ?? c.playerId} (${teamLabel(c.teamId)}, ${formatDayShort(conflictDay(c.playerId, c.teamId)!)})`)
              .join(', ')}
            . Assign anyway?
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" disabled={pending} onClick={() => void assign(true)} style={{ ...smallBtn, background: BRAND.navy, borderColor: BRAND.navy, color: '#FFFFFF' }}>
                Assign anyway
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
            disabled={pending || chosen.length === 0}
            onClick={() => void assign()}
            style={{ ...smallBtn, minHeight: 40, padding: '0 16px', background: BRAND.navy, borderColor: BRAND.navy, color: '#FFFFFF' }}
          >
            Assign {chosen.length} coach{chosen.length === 1 ? '’s kid' : 'es’ kids'}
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
  maxWidth: 620,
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
const heading: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: BRAND.inkMuted, letterSpacing: '0.04em' };
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, padding: '4px 0' };
const box: React.CSSProperties = { borderRadius: 10, padding: '8px 12px', fontSize: 13 };
const select: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  height: 32,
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
