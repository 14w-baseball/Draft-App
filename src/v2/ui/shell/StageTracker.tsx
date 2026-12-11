import { useEffect, useState } from 'react';
import {
  DIVISION_STAGES,
  isCoachLocked,
  setupStepDone,
  type DivisionConfig,
  type DivisionStage,
  type ScoredPlayer,
  type SetupStep,
} from '../../core';
import { useAppHooks } from '../../state';
import { formatCountdown, S5_BRAND } from '../s5Tokens';
import type { DivisionTab } from './route';

// ---------------------------------------------------------------------------
// Thin six-stage tracker in the division tab row (M). Not clickable: the steps only show
// where the division is; the one or two buttons on the right are the current stage's actions.
// ---------------------------------------------------------------------------

const GREEN = '#16A34A';

export interface StageTrackerProps {
  config: DivisionConfig;
  pool: readonly Pick<ScoredPlayer, 'id' | 'name' | 'rawOverall' | 'needsPitchingEval'>[];
  stage: DivisionStage;
  /** Commissioner or league admin: sees the tracker and its buttons. Coaches see one sentence. */
  canManage: boolean;
  isSuperAdmin: boolean;
  hasLivePicks: boolean;
  now?: () => number;
  pending: boolean;
  onSetSetupStep(step: SetupStep): Promise<string | null>;
  onSetCoachesCanView(canView: boolean): Promise<string | null>;
  onSetCoachLockedEarly(locked: boolean): Promise<string | null>;
  onStopDraft(): Promise<string | null>;
}

interface Action {
  label: string;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
  run(): Promise<string | null>;
}

export function StageTracker(props: StageTrackerProps) {
  const { config, pool, stage, canManage, isSuperAdmin, hasLivePicks, pending } = props;
  // Re-render every 30 s so the coaches' countdown stays current.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const [error, setError] = useState<string | null>(null);
  // Next: Draft board with players still missing scores: list them and ask first (M).
  const [confirmMissing, setConfirmMissing] = useState(false);
  const now = (props.now ?? Date.now)();

  if (!canManage) {
    // Coaches: no tracker, just when suggestions close (nothing once locked).
    if (stage.key !== 'open_to_coaches' || typeof config.coachLockAt !== 'number' || isCoachLocked(config, now)) return null;
    return (
      <span role="status" style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: 13, fontWeight: 600, color: S5_BRAND.navy, whiteSpace: 'nowrap', paddingBottom: 6 }}>
        Suggestions close in {formatCountdown(config.coachLockAt - now)}
      </span>
    );
  }

  const isDrafting = config.phase === 'drafting';
  // Shown only while it still applies: closes itself if someone finishes scoring or moves the stage (agy #58).
  const missingScores = pool.filter((p) => p.rawOverall === null || p.needsPitchingEval);
  const currentDone = stage.step <= 2 && setupStepDone(stage.step as SetupStep, config, pool);
  const actions: Action[] = [];
  if (!isDrafting && !hasLivePicks) {
    if (stage.key === 'teams_setup' && currentDone) {
      actions.push({ label: 'Next: Player details ›', primary: true, run: () => props.onSetSetupStep(2) });
    }
    if (stage.key === 'player_setup') {
      // Always shown (M): with players missing scores it asks first, and the commissioner may continue anyway.
      actions.push({
        label: 'Next: Draft board ›',
        primary: true,
        run: async () => {
          if (!currentDone && pool.length > 0) {
            setConfirmMissing(true);
            return null;
          }
          return props.onSetSetupStep(3);
        },
      });
    }
    if (stage.key === 'board_setup') {
      actions.push({
        label: 'Open to coaches ›',
        primary: true,
        disabled: !config.draftAt,
        title: config.draftAt ? undefined : 'Set draft night first: a league admin sets it in League HQ.',
        run: () => props.onSetCoachesCanView(true),
      });
    }
    if (stage.key === 'open_to_coaches' || stage.key === 'locked_for_coaches') {
      actions.push({ label: 'Hide from coaches', run: () => props.onSetCoachesCanView(false) });
    }
    if (stage.key === 'open_to_coaches') {
      actions.push({ label: 'Lock now', run: () => props.onSetCoachLockedEarly(true) });
    }
    if (stage.key === 'locked_for_coaches' && config.coachLockedEarly && typeof config.coachLockAt === 'number' && now < config.coachLockAt) {
      actions.push({ label: 'Re-open suggestions', run: () => props.onSetCoachLockedEarly(false) });
    }
  }
  if (isDrafting && (isSuperAdmin || !hasLivePicks)) {
    actions.push({ label: 'Pause draft', run: props.onStopDraft });
  }

  return (
    <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 6, flexShrink: 0 }}>
      {/* Once the draft starts the steps are done: only the buttons stay (M). */}
      {stage.key !== 'draft' && (
        <ol
          aria-label="Draft stages"
          style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, padding: 0, listStyle: 'none', fontSize: 12 }}
        >
          {DIVISION_STAGES.map((s, i) => {
            const isCurrent = s.step === stage.step;
            const isDone = s.step < stage.step || (isCurrent && currentDone);
            return (
              <li
                key={s.key}
                title={s.label}
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`${s.step}. ${s.label}${isDone ? ', done' : ''}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  whiteSpace: 'nowrap',
                  color: isCurrent ? S5_BRAND.navyDark : isDone ? S5_BRAND.inkMuted : S5_BRAND.inkSubtle,
                  fontWeight: isCurrent ? 700 : 500,
                }}
              >
                {i > 0 && <span aria-hidden style={{ width: 10, height: 1.5, background: S5_BRAND.borderStrong, marginRight: 2 }} />}
                <span
                  aria-hidden
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: '50%',
                    boxSizing: 'border-box',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 9,
                    fontWeight: 800,
                    color: '#FFFFFF',
                    border: `1.5px solid ${isDone ? GREEN : isCurrent ? S5_BRAND.navy : S5_BRAND.borderStrong}`,
                    background: isDone ? GREEN : isCurrent ? S5_BRAND.navy : 'transparent',
                  }}
                >
                  {isDone ? '✓' : isCurrent ? s.step : ''}
                </span>
                {s.short}
              </li>
            );
          })}
        </ol>
      )}
      {actions.map((a) => (
        <button
          key={a.label}
          type="button"
          disabled={pending || a.disabled}
          title={a.title}
          onClick={async () => {
            setError(null);
            setError(await a.run());
          }}
          style={{
            font: 'inherit',
            fontSize: 13,
            fontWeight: 700,
            whiteSpace: 'nowrap',
            padding: '5px 12px',
            borderRadius: 8,
            cursor: pending || a.disabled ? 'not-allowed' : 'pointer',
            opacity: pending || a.disabled ? 0.5 : 1,
            border: a.primary ? 'none' : `1.5px solid ${S5_BRAND.borderStrong}`,
            background: a.primary ? S5_BRAND.navy : S5_BRAND.surface,
            color: a.primary ? '#FFFFFF' : S5_BRAND.ink,
          }}
        >
          {a.label}
        </button>
      ))}
      {error && (
        <span role="alert" style={{ fontSize: 12, color: S5_BRAND.warnRed, fontWeight: 600, maxWidth: 260 }}>
          {error}
        </span>
      )}
      {confirmMissing && stage.key === 'player_setup' && missingScores.length > 0 && (
        <MissingScoresDialog
          missing={missingScores}
          pending={pending}
          onFix={() => setConfirmMissing(false)}
          onContinue={async () => {
            // Close first; a refusal shows beside the tracker like any other action's.
            setConfirmMissing(false);
            setError(null);
            setError(await props.onSetSetupStep(3));
          }}
        />
      )}
    </div>
  );
}

function MissingScoresDialog({
  missing,
  pending,
  onFix,
  onContinue,
}: {
  missing: readonly Pick<ScoredPlayer, 'id' | 'name' | 'rawOverall' | 'needsPitchingEval'>[];
  pending: boolean;
  onFix(): void;
  onContinue(): void;
}) {
  const n = missing.length;
  return (
    <div
      onClick={onFix}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16 }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Players missing scores"
        onClick={(ev) => ev.stopPropagation()}
        style={{ background: S5_BRAND.surface, borderRadius: 14, padding: '18px 20px', width: '100%', maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 12, boxShadow: '0 12px 40px rgba(15, 23, 42, 0.25)' }}
      >
        <strong style={{ fontSize: 17, color: S5_BRAND.warnOrange }}>
          ⚠ {n} player{n === 1 ? ' is' : 's are'} missing scores
        </strong>
        <ul style={{ margin: 0, padding: '0 0 0 18px', maxHeight: 260, overflowY: 'auto', fontSize: 14, color: S5_BRAND.ink }}>
          {missing.map((p) => (
            <li key={p.id}>
              {p.name}
              <span style={{ color: S5_BRAND.inkMuted }}> · {p.rawOverall === null ? 'no scores' : 'no pitching'}</span>
            </li>
          ))}
        </ul>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onFix} style={dialogBtn(false)}>
            Fix scores
          </button>
          <button type="button" disabled={pending} onClick={onContinue} style={dialogBtn(true)}>
            Continue anyway
          </button>
        </div>
      </div>
    </div>
  );
}

const dialogBtn = (primary: boolean): React.CSSProperties => ({
  font: 'inherit',
  fontSize: 14,
  fontWeight: 700,
  padding: '7px 14px',
  borderRadius: 8,
  cursor: 'pointer',
  border: primary ? 'none' : `1.5px solid ${S5_BRAND.borderStrong}`,
  background: primary ? S5_BRAND.navy : S5_BRAND.surface,
  color: primary ? '#FFFFFF' : S5_BRAND.ink,
});

export interface DivisionStageTrackerProps {
  divisionId: string;
  canManage: boolean;
  onGoTo(tab: DivisionTab): void;
  /** Optional clock override for deterministic countdowns in tests. */
  now?: () => number;
}

/** The tracker wired to a division's live draft state and commands. */
export function DivisionStageTracker({ divisionId, canManage, onGoTo, now }: DivisionStageTrackerProps) {
  const { useDraft } = useAppHooks();
  const draft = useDraft(divisionId);
  if (!draft.config || !draft.derived || !draft.stage) return null;
  const { commands, status } = draft;
  const reason = (res: { ok: boolean; reason?: string }, fallback: string) => (res.ok ? null : res.reason ?? fallback);
  return (
    <StageTracker
      config={draft.config}
      pool={draft.derived.pool}
      stage={draft.stage}
      canManage={canManage}
      isSuperAdmin={draft.viewer.isSuperAdmin}
      hasLivePicks={(draft.backup?.picks.length ?? 0) > 0 || draft.derived.canUndo}
      now={now}
      pending={
        status.setSetupStep.pending || status.setCoachesCanView.pending || status.setCoachLockedEarly.pending || status.stopDraft.pending
      }
      onSetSetupStep={async (step) => {
        const res = await commands.setSetupStep(step);
        if (res.ok) onGoTo(step === 2 ? 'players' : 'board');
        return reason(res, 'Could not move to the next stage.');
      }}
      onSetCoachesCanView={async (canView) => {
        const res = await commands.setCoachesCanView(canView);
        if (res.ok && canView) onGoTo('board');
        return reason(res, 'Could not update coach access.');
      }}
      onSetCoachLockedEarly={async (locked) => reason(await commands.setCoachLockedEarly(locked), 'Could not update coach lock.')}
      onStopDraft={async () => reason(await commands.stopDraft(), 'Could not stop draft.')}
    />
  );
}
