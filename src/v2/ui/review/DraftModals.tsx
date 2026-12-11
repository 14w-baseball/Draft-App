import { useState, type FormEvent } from 'react';
import {
  profileFor,
  validateStartDraft,
  type DerivedDraftState,
  type DivisionConfig,
} from '../../core';
import {
  S5_BRAND,
  toDateTimeLocalValue,
} from '../s5Tokens';

// ---------------------------------------------------------------------------
// Draft-night time picker and Start draft checklist modals
// ---------------------------------------------------------------------------

export interface DraftTimeModalProps {
  draftAt: number | null | undefined;
  pending: boolean;
  error: string | null;
  onSave(draftAt: number | null): Promise<boolean>;
  onClose(): void;
}

export function DraftTimeModal({
  draftAt,
  pending,
  error,
  onSave,
  onClose,
}: DraftTimeModalProps) {
  const [value, setValue] = useState(() => toDateTimeLocalValue(draftAt));
  const [localError, setLocalError] = useState<string | null>(null);

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    setLocalError(null);
    if (!value) {
      setLocalError('Pick a draft date and time, or click Clear draft time.');
      return;
    }
    const ms = new Date(value).getTime();
    if (!Number.isFinite(ms)) {
      setLocalError('Enter a valid date and time.');
      return;
    }
    const ok = await onSave(ms);
    if (ok) onClose();
  }

  return (
    <div style={backdropStyle}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Draft date and time"
        onSubmit={(ev) => void handleSubmit(ev)}
        style={modalStyle}
      >
        <div style={modalHeaderStyle}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Draft date &amp; time</h2>
          <button type="button" onClick={onClose} aria-label="Close draft time modal" style={closeBtnStyle}>
            ✕
          </button>
        </div>

        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {(localError || error) && (
            <div role="alert" style={errorBoxStyle}>
              {localError ?? error}
            </div>
          )}

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, color: S5_BRAND.inkMuted }}>
            Draft starts
            <input
              type="datetime-local"
              aria-label="Draft date and time"
              value={value}
              onChange={(ev) => setValue(ev.target.value)}
              style={{
                font: 'inherit',
                fontSize: 14,
                height: 40,
                padding: '0 10px',
                border: `1.5px solid ${S5_BRAND.borderStrong}`,
                borderRadius: 8,
              }}
            />
          </label>
          <p style={{ margin: 0, fontSize: 12, color: S5_BRAND.inkMuted }}>
            Applies to every division this season. Coach suggestions lock automatically <strong>24 hours before</strong> this time. Commissioners and league admins are never locked.
          </p>
        </div>

        <div style={modalFooterStyle}>
          {draftAt != null && (
            <button
              type="button"
              disabled={pending}
              onClick={async () => {
                const ok = await onSave(null);
                if (ok) onClose();
              }}
              style={{ ...secondaryBtnStyle, marginRight: 'auto' }}
            >
              Clear draft time
            </button>
          )}
          <button type="button" onClick={onClose} style={secondaryBtnStyle}>
            Cancel
          </button>
          <button type="submit" disabled={pending} style={primaryBtnStyle}>
            {pending ? 'Saving…' : 'Save draft time'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// "Get ready to draft" checklist modal (D10, D18, D20)
// ---------------------------------------------------------------------------

export interface StartDraftChecklistModalProps {
  config: DivisionConfig;
  derived: DerivedDraftState;
  pending: boolean;
  error: string | null;
  onFilterNeedsScores(): void;
  onStartDraft(): Promise<boolean>;
  onClose(): void;
  /** The draft is paused with picks: the button reads Restart draft (M). */
  restart?: boolean;
}

export function StartDraftChecklistModal({
  config,
  derived,
  pending,
  error,
  onFilterNeedsScores,
  onStartDraft,
  onClose,
  restart = false,
}: StartDraftChecklistModalProps) {
  const profile = profileFor(config);
  const unscored = derived.pool.filter((p) => p.rawOverall === null);
  const noPitching = profile.hasPitching ? derived.pool.filter((p) => p.rawOverall !== null && p.needsPitchingEval) : [];
  const validation = validateStartDraft(config, derived);
  // Missing scores warn but don't block (M): those players rank at the bottom.
  const missingAny = unscored.length > 0 || noPitching.length > 0;

  const items: Array<{ ok: boolean; warn?: boolean; label: string }> = [
    {
      ok: config.phase === 'review',
      label:
        config.phase === 'review'
          ? 'Division has been opened to coaches (stage 4)'
          : 'Open to coaches first: the Open to coaches › button on the stage tracker (stage 3)',
    },
    {
      ok: config.teams.length > 0 && config.rounds >= 1,
      label:
        config.teams.length > 0
          ? `${config.teams.length} teams · ${config.rounds} rounds configured`
          : 'Add at least one team in Teams & coaches',
    },
    {
      ok: unscored.length === 0,
      warn: true,
      label:
        unscored.length === 0
          ? 'All players have evaluation scores'
          : `${unscored.length} ${unscored.length === 1 ? 'player has' : 'players have'} no scores yet: ${unscored.map((p) => p.name).join(', ')}. They rank at the bottom.`,
    },
    ...(profile.hasPitching
      ? [
          {
            ok: noPitching.length === 0,
            warn: true,
            label:
              noPitching.length === 0
                ? unscored.length > 0
                  ? 'All scored players have a pitching score or "Cannot Pitch"'
                  : 'All players have a pitching score or "Cannot Pitch"'
                : `${noPitching.length} ${noPitching.length === 1 ? 'player needs' : 'players need'} a pitching score: ${noPitching.map((p) => p.name).join(', ')}`,
          },
        ]
      : []),
    {
      ok: derived.integrityIssues.length === 0,
      label:
        derived.integrityIssues.length === 0
          ? 'No pre-draft integrity issues'
          : derived.integrityIssues[0],
    },
  ];

  return (
    <div style={backdropStyle}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Get ready to draft"
        style={modalStyle}
      >
        <div style={modalHeaderStyle}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Get ready to draft</h2>
          <button type="button" onClick={onClose} aria-label="Close checklist" style={closeBtnStyle}>
            ✕
          </button>
        </div>

        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {error && (
            <div role="alert" style={errorBoxStyle}>
              {error}
            </div>
          )}

          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {items.map((item, idx) => (
              <li
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 14,
                  fontWeight: 600,
                  color: item.ok ? S5_BRAND.okGreen : item.warn ? S5_BRAND.warnOrange : S5_BRAND.warnRed,
                }}
              >
                <span aria-hidden="true">{item.ok ? '✓' : item.warn ? '⚠' : '✕'}</span>
                <span>{item.label}</span>
              </li>
            ))}
          </ul>

          {(unscored.length > 0 || noPitching.length > 0) && (
            <button
              type="button"
              onClick={() => {
                onFilterNeedsScores();
                onClose();
              }}
              style={{
                alignSelf: 'flex-start',
                font: 'inherit',
                fontSize: 13,
                fontWeight: 700,
                color: S5_BRAND.navy,
                background: S5_BRAND.navySoft,
                border: `1px solid ${S5_BRAND.navyBorder}`,
                borderRadius: 8,
                padding: '6px 12px',
                cursor: 'pointer',
              }}
            >
              Fix scores ›
            </button>
          )}

          {validation.warnings.length > 0 && (
            <div
              style={{
                background: S5_BRAND.warnOrangeBg,
                border: `1px solid ${S5_BRAND.warnOrangeBorder}`,
                color: S5_BRAND.warnOrangeDark,
                borderRadius: 8,
                padding: '10px 12px',
                fontSize: 13,
              }}
            >
              <strong style={{ display: 'block', marginBottom: 4 }}>Warnings (non-blocking):</strong>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {validation.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <p style={{ margin: 0, fontSize: 12, color: S5_BRAND.inkMuted }}>
            Starting the draft freezes player ratings, commissioner adjustments, Teams &amp; coaches, pre-draft picks, and the tie-break seed.
          </p>
        </div>

        <div style={modalFooterStyle}>
          <button type="button" onClick={onClose} style={secondaryBtnStyle}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!validation.ok || pending}
            onClick={async () => {
              const ok = await onStartDraft();
              if (ok) onClose();
            }}
            style={{
              ...primaryBtnStyle,
              opacity: !validation.ok || pending ? 0.5 : 1,
              cursor: !validation.ok || pending ? 'not-allowed' : 'pointer',
            }}
          >
            {pending ? (restart ? 'Restarting…' : 'Starting…') : restart ? 'Restart draft' : missingAny ? 'Start anyway' : 'Start draft now'}
          </button>
        </div>
      </div>
    </div>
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
  maxWidth: 480,
  background: S5_BRAND.surface,
  borderRadius: 14,
  boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
  overflow: 'hidden',
};

const modalHeaderStyle: React.CSSProperties = {
  padding: '16px 20px',
  borderBottom: `1px solid ${S5_BRAND.border}`,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
};

const modalFooterStyle: React.CSSProperties = {
  padding: '12px 20px',
  borderTop: `1px solid ${S5_BRAND.border}`,
  background: S5_BRAND.surfaceMuted,
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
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
