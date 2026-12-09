import { useState, type FormEvent } from 'react';
import {
  ALL_DAYS,
  formatDays,
  type DayOfWeek,
  type PlayerPatch,
  type Rating,
  type ScoredPlayer,
} from '../../core';
import { S5_BRAND } from '../s5Tokens';

export interface PlayerEditModalProps {
  player: ScoredPlayer;
  hasPitching: boolean;
  hasCatching: boolean;
  /** When true (emergency stop after live picks exist), only the 7 order-neutral fields may change. */
  emergencyStopOnly: boolean;
  pending: boolean;
  error: string | null;
  onSave(patch: PlayerPatch): Promise<boolean>;
  onDelete?: () => Promise<boolean>;
  onClose(): void;
}

const PITCHER_STATUS_OPTIONS = [
  '',
  'Pitched',
  'Can Pitch, But Did Not Pitch',
  'Cannot Pitch',
] as const;

function parseRatingInput(val: string): Rating {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

function ratingStr(r: Rating): string {
  return r === null ? '' : String(r);
}

/**
 * Plain React modal for commissioner edits to a player during Review / Board set up
 * (resolving missing scores / D18 pitching status / availability / notes / siblings)
 * or strictly the 7 order-neutral fields during an emergency stop (SPEC §3).
 */
export function PlayerEditModal({
  player,
  hasPitching,
  hasCatching,
  emergencyStopOnly,
  pending,
  error,
  onSave,
  onDelete,
  onClose,
}: PlayerEditModalProps) {
  const [name, setName] = useState(player.name);
  const [unavailableDays, setUnavailableDays] = useState<DayOfWeek[]>(player.unavailableDays);
  const [notes, setNotes] = useState(player.notes);
  const [specialNeeds, setSpecialNeeds] = useState(player.specialNeeds);
  const [potentialFieldPosition, setPotentialFieldPosition] = useState(player.potentialFieldPosition);
  const [potentialDraftPick, setPotentialDraftPick] = useState(player.potentialDraftPick);

  // Order-affecting fields (hidden/disabled during emergency stop)
  const [powerH, setPowerH] = useState(ratingStr(player.powerH));
  const [contactH, setContactH] = useState(ratingStr(player.contactH));
  const [infieldF, setInfieldF] = useState(ratingStr(player.infieldF));
  const [outfieldF, setOutfieldF] = useState(ratingStr(player.outfieldF));
  const [accuracyT, setAccuracyT] = useState(ratingStr(player.accuracyT));
  const [powerT, setPowerT] = useState(ratingStr(player.powerT));
  const [speedB, setSpeedB] = useState(ratingStr(player.speedB));
  const [aggrB, setAggrB] = useState(ratingStr(player.aggrB));
  const [pitcherStatus, setPitcherStatus] = useState(player.pitcherStatus);
  const [speedP, setSpeedP] = useState(ratingStr(player.speedP));
  const [strikesP, setStrikesP] = useState(ratingStr(player.strikesP));
  const [isCatcher, setIsCatcher] = useState(player.isCatcher);
  const [newToDivision, setNewToDivision] = useState(player.newToDivision);
  const [siblingGroupId, setSiblingGroupId] = useState(player.siblingGroupId ?? '');

  function toggleDay(day: DayOfWeek) {
    setUnavailableDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : ALL_DAYS.filter((d) => prev.includes(d) || d === day),
    );
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    const patch: PlayerPatch = {
      name: name.trim() || player.name,
      unavailableDays,
      availabilityRaw: unavailableDays.length > 0 ? `Not ${formatDays(unavailableDays)}` : 'None',
      notes: notes.trim(),
      specialNeeds: specialNeeds.trim(),
      potentialFieldPosition: potentialFieldPosition.trim(),
      potentialDraftPick: potentialDraftPick.trim(),
    };

    if (!emergencyStopOnly) {
      patch.powerH = parseRatingInput(powerH);
      patch.contactH = parseRatingInput(contactH);
      patch.infieldF = parseRatingInput(infieldF);
      patch.outfieldF = parseRatingInput(outfieldF);
      patch.accuracyT = parseRatingInput(accuracyT);
      patch.powerT = parseRatingInput(powerT);
      patch.speedB = parseRatingInput(speedB);
      patch.aggrB = parseRatingInput(aggrB);
      patch.newToDivision = newToDivision;
      patch.siblingGroupId = siblingGroupId.trim() || undefined;
      if (hasPitching) {
        patch.pitcherStatus = pitcherStatus;
        patch.speedP = pitcherStatus === 'Cannot Pitch' ? null : parseRatingInput(speedP);
        patch.strikesP = pitcherStatus === 'Cannot Pitch' ? null : parseRatingInput(strikesP);
      }
      if (hasCatching) {
        patch.isCatcher = isCatcher;
      }
    }

    const ok = await onSave(patch);
    if (ok) onClose();
  }

  const cannotPitch = pitcherStatus.toLowerCase().includes('cannot');

  return (
    <div style={backdropStyle}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${player.name}`}
        onSubmit={(ev) => void handleSubmit(ev)}
        style={modalStyle}
      >
        <div style={{ padding: '18px 22px', borderBottom: `1px solid ${S5_BRAND.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Edit {player.name}</h2>
            {emergencyStopOnly && (
              <span style={{ fontSize: 12, color: S5_BRAND.warnOrangeDark }}>
                Live picks exist: only name, availability, notes, special considerations, and position projections can change.
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close edit modal" style={closeBtnStyle}>
            ✕
          </button>
        </div>

        <div style={{ padding: '18px 22px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && (
            <div role="alert" style={errorBoxStyle}>
              {error}
            </div>
          )}

          {/* Name */}
          <label style={labelStyle}>
            Player name
            <input
              type="text"
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              required
              style={inputStyle}
            />
          </label>

          {/* Unavailable days */}
          <div>
            <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: S5_BRAND.inkMuted, marginBottom: 6 }}>
              Unavailable practice days
            </span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {ALL_DAYS.map((day) => {
                const active = unavailableDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDay(day)}
                    style={{
                      font: 'inherit',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '5px 10px',
                      borderRadius: 8,
                      border: `1.5px solid ${active ? S5_BRAND.warnRed : S5_BRAND.borderStrong}`,
                      background: active ? S5_BRAND.warnRedBg : S5_BRAND.surface,
                      color: active ? S5_BRAND.warnRed : S5_BRAND.ink,
                      cursor: 'pointer',
                    }}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Ratings & pitching (only when not in emergency stop) */}
          {!emergencyStopOnly && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
                <RatingInput label="Hit Power" value={powerH} onChange={setPowerH} />
                <RatingInput label="Hit Contact" value={contactH} onChange={setContactH} />
                <RatingInput label="Field IF" value={infieldF} onChange={setInfieldF} />
                <RatingInput label="Field OF" value={outfieldF} onChange={setOutfieldF} />
                <RatingInput label="Throw Acc." value={accuracyT} onChange={setAccuracyT} />
                <RatingInput label="Throw Power" value={powerT} onChange={setPowerT} />
                <RatingInput label="Run Speed" value={speedB} onChange={setSpeedB} />
                <RatingInput label="Run Aggr." value={aggrB} onChange={setAggrB} />
              </div>

              {hasPitching && (
                <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr 1fr', gap: 10, alignItems: 'end' }}>
                  <label style={labelStyle}>
                    Pitching status (D18)
                    <select
                      aria-label="Pitching status"
                      value={pitcherStatus}
                      onChange={(ev) => setPitcherStatus(ev.target.value)}
                      style={inputStyle}
                    >
                      {PITCHER_STATUS_OPTIONS.map((opt) => (
                        <option key={opt || 'blank'} value={opt}>
                          {opt || '— Needs pitching eval —'}
                        </option>
                      ))}
                      {!PITCHER_STATUS_OPTIONS.includes(pitcherStatus as (typeof PITCHER_STATUS_OPTIONS)[number]) && (
                        <option value={pitcherStatus}>{pitcherStatus}</option>
                      )}
                    </select>
                  </label>
                  <RatingInput label="Pitch Speed" value={cannotPitch ? '' : speedP} onChange={setSpeedP} disabled={cannotPitch} />
                  <RatingInput label="Pitch Strikes" value={cannotPitch ? '' : strikesP} onChange={setStrikesP} disabled={cannotPitch} />
                </div>
              )}

              <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
                {hasCatching && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={isCatcher}
                      onChange={(ev) => setIsCatcher(ev.target.checked)}
                    />
                    Catcher
                  </label>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={newToDivision}
                    onChange={(ev) => setNewToDivision(ev.target.checked)}
                  />
                  New to division (−1.0)
                </label>
                <label style={{ ...labelStyle, flex: '1 1 180px' }}>
                  Sibling group ID
                  <input
                    type="text"
                    placeholder="e.g. fam-rivera"
                    value={siblingGroupId}
                    onChange={(ev) => setSiblingGroupId(ev.target.value)}
                    style={inputStyle}
                  />
                </label>
              </div>
            </>
          )}

          {/* Metadata fields (always editable before drafting / during emergency stop) */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={labelStyle}>
              Field position
              <input
                type="text"
                value={potentialFieldPosition}
                onChange={(ev) => setPotentialFieldPosition(ev.target.value)}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              Potential pick
              <input
                type="text"
                value={potentialDraftPick}
                onChange={(ev) => setPotentialDraftPick(ev.target.value)}
                style={inputStyle}
              />
            </label>
          </div>

          <label style={labelStyle}>
            Scouting notes
            <textarea
              rows={2}
              value={notes}
              onChange={(ev) => setNotes(ev.target.value)}
              style={{ ...inputStyle, height: 'auto', padding: '8px 10px' }}
            />
          </label>

          <label style={labelStyle}>
            Special considerations
            <textarea
              rows={2}
              value={specialNeeds}
              onChange={(ev) => setSpecialNeeds(ev.target.value)}
              style={{ ...inputStyle, height: 'auto', padding: '8px 10px', borderColor: specialNeeds ? S5_BRAND.warnRedBorder : S5_BRAND.borderStrong }}
            />
          </label>
        </div>

        <div style={{ padding: '14px 22px', borderTop: `1px solid ${S5_BRAND.border}`, background: S5_BRAND.surfaceMuted, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            {!emergencyStopOnly && onDelete && (
              <button
                type="button"
                disabled={pending}
                onClick={async () => {
                  const ok = await onDelete();
                  if (ok) onClose();
                }}
                style={{
                  font: 'inherit',
                  fontSize: 13,
                  fontWeight: 600,
                  height: 38,
                  padding: '0 12px',
                  borderRadius: 8,
                  border: `1px solid ${S5_BRAND.warnRedBorder}`,
                  background: S5_BRAND.warnRedBg,
                  color: S5_BRAND.warnRed,
                  cursor: 'pointer',
                }}
              >
                Delete player
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={onClose} style={secondaryBtnStyle}>
              Cancel
            </button>
            <button type="submit" disabled={pending} style={primaryBtnStyle}>
              {pending ? 'Saving…' : 'Save player'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function RatingInput({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label style={labelStyle}>
      {label}
      <input
        type="number"
        aria-label={label}
        min={1}
        max={5}
        step={0.5}
        placeholder="—"
        disabled={disabled}
        value={value}
        onChange={(ev) => onChange(ev.target.value)}
        style={inputStyle}
      />
    </label>
  );
}

const backdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(15, 23, 42, 0.45)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  zIndex: 50,
};

const modalStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: 640,
  maxHeight: '90vh',
  background: S5_BRAND.surface,
  borderRadius: 14,
  boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
};

const labelStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: 12,
  fontWeight: 600,
  color: S5_BRAND.inkMuted,
};

const inputStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  height: 36,
  padding: '0 10px',
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  borderRadius: 8,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  boxSizing: 'border-box',
};

const primaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 700,
  height: 38,
  padding: '0 16px',
  borderRadius: 8,
  border: 'none',
  background: S5_BRAND.navy,
  color: '#FFFFFF',
  cursor: 'pointer',
};

const secondaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  height: 38,
  padding: '0 14px',
  borderRadius: 8,
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  cursor: 'pointer',
};

const closeBtnStyle: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  fontSize: 16,
  color: S5_BRAND.inkMuted,
  cursor: 'pointer',
};

const errorBoxStyle: React.CSSProperties = {
  background: S5_BRAND.warnRedBg,
  border: `1px solid ${S5_BRAND.warnRedBorder}`,
  color: S5_BRAND.warnRed,
  borderRadius: 8,
  padding: '8px 12px',
  fontSize: 13,
  fontWeight: 600,
};
