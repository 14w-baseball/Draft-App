import { useState, type FormEvent } from 'react';
import {
  DIVISION_STAGES,
  profileFor,
  validateStartDraft,
  type DerivedDraftState,
  type DivisionConfig,
  type DivisionStage,
} from '../../core';
import {
  formatCountdown,
  formatDateTime,
  S5_BRAND,
  STAGE_BADGE_COLORS,
  toDateTimeLocalValue,
} from '../s5Tokens';

// ---------------------------------------------------------------------------
// 5-stage progress strip + commissioner stage controls (D20)
// ---------------------------------------------------------------------------

export interface StageWorkflowBarProps {
  config: DivisionConfig;
  derived: DerivedDraftState;
  stage: DivisionStage;
  isCommissioner: boolean;
  isSuperAdmin: boolean;
  canSuggest: boolean;
  hasLivePicks: boolean;
  now: number;
  pending: boolean;
  onSetPhase(phase: 'setup' | 'review'): Promise<void>;
  onSetCoachesCanView(canView: boolean): Promise<void>;
  onSetCoachLockedEarly(locked: boolean): Promise<void>;
  onStopDraft(): Promise<void>;
  onOpenDraftTime(): void;
}

export function StageWorkflowBar({
  config,
  stage,
  isCommissioner,
  isSuperAdmin,
  canSuggest,
  hasLivePicks,
  now,
  pending,
  onSetPhase,
  onSetCoachesCanView,
  onSetCoachLockedEarly,
  onStopDraft,
  onOpenDraftTime,
}: StageWorkflowBarProps) {
  const isLocked = stage.key === 'locked_for_coaches';
  const isDrafting = config.phase === 'drafting';
  const canStopDraft = isDrafting && (isSuperAdmin || (isCommissioner && !hasLivePicks));
  const stageColors = STAGE_BADGE_COLORS[stage.key];

  // Lock / countdown banner text matching docs/mocks/source/PlayerDetails.dc.html L169-175.
  let bannerBg: string = S5_BRAND.navySoft;
  let bannerBd: string = S5_BRAND.navyBorder;
  let bannerFg: string = S5_BRAND.navyDark;
  let bannerTitle = '';
  let bannerText = '';

  if (isDrafting) {
    bannerBg = S5_BRAND.navySoft;
    bannerBd = S5_BRAND.navyBorder;
    bannerFg = S5_BRAND.navyDark;
    bannerTitle = 'Live draft in progress.';
    bannerText = 'Player ratings, adjustments and pre-draft slots are frozen.';
  } else if (isCommissioner) {
    if (hasLivePicks) {
      bannerBg = S5_BRAND.warnOrangeBg;
      bannerBd = S5_BRAND.warnOrangeBorder;
      bannerFg = S5_BRAND.warnOrangeDark;
      bannerTitle = 'Emergency stop (live picks exist).';
      bannerText = 'Ratings and order stay frozen. Only name, availability, notes, special considerations, and field/pick projections can be edited.';
    } else if (isLocked) {
      bannerBg = S5_BRAND.warnOrangeBg;
      bannerBd = S5_BRAND.warnOrangeBorder;
      bannerFg = S5_BRAND.warnOrangeDark;
      bannerTitle = config.coachLockedEarly
        ? 'Locked early for coaches.'
        : `Locked for coaches since ${formatDateTime(config.coachLockAt)}.`;
      bannerText = `Coaches can view but no longer suggest changes. You and league admins can keep editing until you start the draft (${formatDateTime(config.draftAt)}).`;
    } else if (config.draftAt && config.coachLockAt) {
      const remaining = config.coachLockAt - now;
      bannerTitle = `Draft: ${formatDateTime(config.draftAt)}.`;
      bannerText = config.coachesCanView
        ? `The board locks automatically ${formatDateTime(config.coachLockAt)}, in ${formatCountdown(remaining)}. Until then, coaches can view and suggest changes.`
        : `Coaches do not have access yet. Board locks 24 h before the draft (${formatDateTime(config.coachLockAt)}).`;
    } else {
      bannerTitle = `Stage ${stage.step} · ${stage.label}.`;
      bannerText = 'Set the draft date & time in Board set up before opening the board to coaches.';
    }
  } else {
    // Coach view
    if (canSuggest && config.coachLockAt) {
      bannerBg = S5_BRAND.coachBlueBg;
      bannerBd = S5_BRAND.coachBlueBorder;
      bannerFg = '#1E3A8A';
      bannerTitle = `Suggestions close in ${formatCountdown(config.coachLockAt - now)}`;
      bannerText = `(${formatDateTime(config.coachLockAt)}, 24 hours before the draft). The commissioner decides on each suggestion.`;
    } else {
      bannerBg = '#F3F4F6';
      bannerBd = '#D1D5DB';
      bannerFg = '#374151';
      bannerTitle = config.coachLockedEarly
        ? 'Locked for coaches by the commissioner.'
        : config.coachLockAt
          ? `Locked for coaches since ${formatDateTime(config.coachLockAt)} (24 hours before the draft).`
          : 'Player Details are view-only.';
      bannerText = 'Coaches can still browse, search and switch views, but can’t suggest changes.';
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* 5-step stage bar + commissioner stage transition controls */}
      {isCommissioner && (
        <div
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 12,
            padding: '12px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                Stage {stage.step}/5 · {stage.label}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!isDrafting && !hasLivePicks && config.phase === 'setup' && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void onSetPhase('review')}
                  style={stageActionBtnStyle}
                >
                  Move to Board set up ›
                </button>
              )}

              {!isDrafting && !hasLivePicks && config.phase === 'review' && !config.coachesCanView && (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void onSetPhase('setup')}
                    style={stageSecondaryBtnStyle}
                  >
                    ‹ Back to Review
                  </button>
                  {!config.draftAt ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={onOpenDraftTime}
                      style={stageSecondaryBtnStyle}
                    >
                      Set draft time to open to coaches
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void onSetCoachesCanView(true)}
                      style={stageActionBtnStyle}
                    >
                      Open to coaches ›
                    </button>
                  )}
                </>
              )}

              {!isDrafting && !hasLivePicks && config.phase === 'review' && config.coachesCanView && (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void onSetCoachesCanView(false)}
                    style={stageSecondaryBtnStyle}
                  >
                    Hide from coaches
                  </button>
                  {config.coachLockedEarly && config.coachLockAt && now < config.coachLockAt && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void onSetCoachLockedEarly(false)}
                      style={stageSecondaryBtnStyle}
                    >
                      Re-open coach suggestions
                    </button>
                  )}
                </>
              )}

              {canStopDraft && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void onStopDraft()}
                  style={{
                    ...stageSecondaryBtnStyle,
                    borderColor: S5_BRAND.warnOrangeBorder,
                    background: S5_BRAND.warnOrangeBg,
                    color: S5_BRAND.warnOrangeDark,
                  }}
                >
                  {hasLivePicks ? 'Emergency stop draft' : 'Stop draft'}
                </button>
              )}
            </div>
          </div>

          <div
            aria-label="Division stage progress"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 6 }}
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
                    style={{
                      fontSize: 11,
                      fontWeight: isCurrent ? 700 : 500,
                      color: isCurrent ? S5_BRAND.navyDark : S5_BRAND.inkSubtle,
                    }}
                  >
                    {step.step}. {step.label}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Lock / countdown banner (PlayerDetails.dc.html L32) */}
      <div
        role="status"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          borderRadius: 12,
          padding: '10px 14px',
          fontSize: 14,
          background: bannerBg,
          border: `1px solid ${bannerBd}`,
          color: bannerFg,
        }}
      >
        <span>
          <strong>{bannerTitle}</strong> {bannerText}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Draft Date & Time modal (D20)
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
            Coach suggestions lock automatically <strong>24 hours before</strong> this time. Commissioners and league admins are never locked.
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
}

export function StartDraftChecklistModal({
  config,
  derived,
  pending,
  error,
  onFilterNeedsScores,
  onStartDraft,
  onClose,
}: StartDraftChecklistModalProps) {
  const profile = profileFor(config);
  const unscored = derived.pool.filter((p) => p.rawOverall === null);
  const noPitching = profile.hasPitching ? derived.pool.filter((p) => p.needsPitchingEval) : [];
  const validation = validateStartDraft(config, derived);

  const items = [
    {
      ok: config.phase === 'review',
      label:
        config.phase === 'review'
          ? 'Division is in Board set up / Review stage'
          : 'Move from Stage 1 (Review) to Board set up before starting the draft',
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
      label:
        unscored.length === 0
          ? 'All players have evaluation scores'
          : `${unscored.length} ${unscored.length === 1 ? 'player has' : 'players have'} no scores yet`,
    },
    ...(profile.hasPitching
      ? [
          {
            ok: noPitching.length === 0,
            label:
              noPitching.length === 0
                ? 'All players have a pitching score or "Cannot Pitch"'
                : `${noPitching.length} ${noPitching.length === 1 ? 'player needs' : 'players need'} a pitching score`,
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
                  color: item.ok ? S5_BRAND.okGreen : S5_BRAND.warnRed,
                }}
              >
                <span aria-hidden="true">{item.ok ? '✓' : '✕'}</span>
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
              Show players needing scores ›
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
            {pending ? 'Starting…' : 'Start draft now'}
          </button>
        </div>
      </div>
    </div>
  );
}

const stageActionBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  height: 32,
  padding: '0 12px',
  borderRadius: 8,
  border: 'none',
  background: S5_BRAND.navy,
  color: '#FFFFFF',
  cursor: 'pointer',
};

const stageSecondaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
  height: 32,
  padding: '0 12px',
  borderRadius: 8,
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  cursor: 'pointer',
};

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
