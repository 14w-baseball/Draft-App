import { useEffect, useState } from 'react';
import {
  DIVISION_STAGES,
  evalSheetSlots,
  playerSetupGaps,
  type DerivedDraftState,
  type DivisionConfig,
  type DivisionStage,
  type DivisionStageKey,
} from '../../core';
import { useAppHooks } from '../../state';
import { formatCountdown, formatDateTime, S5_BRAND, STAGE_BADGE_COLORS } from '../s5Tokens';
import type { DivisionTab } from './route';

// ---------------------------------------------------------------------------
// Six-stage tracker under the division tabs, on every page (M).
// ---------------------------------------------------------------------------

/** Where each stage happens, and the tab that takes you there. */
const WHERE: Record<DivisionStageKey, { text: string; tab?: DivisionTab }> = {
  teams_setup: { text: 'on Teams & coaches', tab: 'teams' },
  player_setup: { text: 'on Player details', tab: 'players' },
  board_setup: { text: 'on Draft board', tab: 'board' },
  open_to_coaches: { text: 'coaches view & suggest' },
  locked_for_coaches: { text: '24 h before the draft' },
  draft: { text: 'on Draft board, live', tab: 'board' },
};

export interface StageTrackerProps {
  config: DivisionConfig;
  derived: DerivedDraftState;
  stage: DivisionStage;
  /** Commissioner or league admin: sees the next action and the buttons. */
  canManage: boolean;
  isSuperAdmin: boolean;
  hasLivePicks: boolean;
  preDraftCount: number;
  now?: () => number;
  pending: boolean;
  /** Tabs this viewer can open; a stage's page name links to its tab. */
  tabs: readonly DivisionTab[];
  onGoTo(tab: DivisionTab): void;
  onSetCoachesCanView(canView: boolean): Promise<string | null>;
  onSetCoachLockedEarly(locked: boolean): Promise<string | null>;
  onStopDraft(): Promise<string | null>;
}

interface Plan {
  status: string;
  todo: string;
  tone: 'info' | 'warn';
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** What the commissioner sees: where things stand and what to do next. */
function commissionerPlan(p: StageTrackerProps, now: number): Plan {
  const { config, derived, stage, hasLivePicks } = p;
  switch (stage.key) {
    case 'teams_setup': {
      const teams = [...config.teams].sort((a, b) => a.slotIndex - b.slotIndex);
      if (teams.length < 2) {
        return { status: `${plural(teams.length, 'team')}`, todo: 'Set the number of teams (at least 2) on Teams & coaches.', tone: 'info' };
      }
      const missing = teams.filter((t) => t.coaches.length === 0).map((t) => t.slotIndex);
      return {
        status: `${teams.length - missing.length} of ${teams.length} teams have coaches`,
        todo: `Add a coach for ${missing.length === 1 ? 'Team' : 'Teams'} ${missing.join(', ')} on Teams & coaches, then save.`,
        tone: 'info',
      };
    }
    case 'player_setup': {
      const slots = evalSheetSlots(config.seasonYear, config.seasonType);
      const uploads = config.uploads ?? {};
      const sheets = [...slots.map((s) => s.id), 'enrollment'];
      const uploaded = sheets.filter((k) => uploads[k]).length;
      const gaps = playerSetupGaps(derived.pool);
      const left: string[] = [];
      if (gaps.unscored) left.push(`score ${plural(gaps.unscored, 'player')} with no scores`);
      if (gaps.needsPitching) left.push(`give ${plural(gaps.needsPitching, 'player')} a pitching score or Cannot Pitch`);
      const upload = uploaded < sheets.length ? `upload the remaining ${plural(sheets.length - uploaded, 'sheet')}` : '';
      const steps = [upload, ...left].filter(Boolean);
      return {
        status: `${uploaded} of ${sheets.length} sheets uploaded`,
        todo:
          gaps.players === 0
            ? 'Upload the eval sheets and enrollment on Player details.'
            : `On Player details, ${steps.join(', then ')}.`,
        tone: 'info',
      };
    }
    case 'board_setup':
      return {
        status: `${plural(p.preDraftCount, 'coach’s kid', 'coaches’ kids')} placed`,
        todo:
          'Initiate pre-draft on the Draft board to place the coaches’ kids, check the board preview, then Open to coaches.' +
          (config.draftAt ? '' : ' Draft night isn’t set yet: a league admin sets it in League HQ.'),
        tone: 'info',
      };
    case 'open_to_coaches':
      return {
        status: `Suggestions close ${formatDateTime(config.coachLockAt)} · in ${formatCountdown((config.coachLockAt ?? now) - now)}`,
        todo: 'Coaches can view Player details and the board and suggest rounds. Triage their suggestions on Player details.',
        tone: 'info',
      };
    case 'locked_for_coaches':
      return {
        status: !config.draftAt
          ? 'Draft time not set'
          : now >= config.draftAt
            ? `Draft time: ${formatDateTime(config.draftAt)}`
            : `Draft: ${formatDateTime(config.draftAt)} · in ${formatCountdown(config.draftAt - now)}`,
        todo:
          (config.coachLockedEarly ? 'Locked early. ' : '') +
          'Coaches can view but no longer suggest. Resolve open suggestions on Player details, then Start draft on the Draft board on draft night.',
        tone: 'warn',
      };
    case 'draft':
      if (config.phase !== 'drafting' && hasLivePicks) {
        return {
          status: 'Emergency stop',
          todo: 'Emergency stop (live picks exist). Ratings and order stay frozen; only name, availability, notes, special considerations and projections can be edited. Start draft on the Draft board to resume.',
          tone: 'warn',
        };
      }
      return derived.phase === 'complete'
        ? { status: 'All picks recorded', todo: 'Draft complete. Export the rosters from the Draft board.', tone: 'info' }
        : { status: 'Live draft in progress', todo: 'Player ratings, adjustments and pre-draft slots are frozen.', tone: 'info' };
  }
}

/** What a coach sees: no buttons, just where things stand. */
function coachPlan(p: StageTrackerProps, now: number): Plan {
  const { config, derived, stage, hasLivePicks } = p;
  if (stage.key === 'draft') {
    if (derived.phase === 'complete') {
      return { status: 'Draft complete', todo: 'Draft complete: every pick is in. The final teams are on the Draft board.', tone: 'info' };
    }
    if (config.phase !== 'drafting' && hasLivePicks) {
      return { status: 'Draft paused', todo: 'Draft paused by the commissioner. The board keeps the picks made so far until the draft restarts.', tone: 'warn' };
    }
    return { status: 'Live draft', todo: 'The draft is live: watch the board.', tone: 'info' };
  }
  if (stage.key === 'open_to_coaches' && config.coachLockAt) {
    return {
      status: '',
      todo: `Suggestions close in ${formatCountdown(config.coachLockAt - now)} (${formatDateTime(config.coachLockAt)}, 24 hours before the draft). The commissioner decides on each suggestion.`,
      tone: 'info',
    };
  }
  const why = config.coachLockedEarly
    ? 'Locked for coaches by the commissioner.'
    : config.coachLockAt
      ? `Locked for coaches since ${formatDateTime(config.coachLockAt)} (24 hours before the draft).`
      : 'Player Details are view-only.';
  return {
    status: config.draftAt ? `Draft: ${formatDateTime(config.draftAt)}` : '',
    todo: `${why} Coaches can still browse, search and switch views, but can’t suggest changes.`,
    tone: 'warn',
  };
}

export function StageTracker(props: StageTrackerProps) {
  const { config, stage, canManage, isSuperAdmin, hasLivePicks, pending, tabs, onGoTo } = props;
  // Re-render every 30 s so countdowns stay current.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const now = (props.now ?? Date.now)();
  const plan = canManage ? commissionerPlan(props, now) : coachPlan(props, now);
  const colors = STAGE_BADGE_COLORS[stage.key];
  const isDrafting = config.phase === 'drafting';
  const canStopDraft = canManage && isDrafting && (isSuperAdmin || !hasLivePicks);

  const run = async (action: () => Promise<string | null>) => {
    setError(null);
    setError(await action());
  };

  const buttons: Array<{ label: string; primary?: boolean; disabled?: boolean; title?: string; onClick(): void }> = [];
  if (canManage && !isDrafting && !hasLivePicks) {
    if (stage.key === 'board_setup') {
      buttons.push({
        label: 'Open to coaches ›',
        primary: true,
        disabled: !config.draftAt,
        title: config.draftAt ? undefined : 'A league admin sets draft night for the season in League HQ.',
        onClick: () => void run(() => props.onSetCoachesCanView(true)),
      });
    }
    if (stage.key === 'open_to_coaches' || stage.key === 'locked_for_coaches') {
      buttons.push({ label: 'Hide from coaches', onClick: () => void run(() => props.onSetCoachesCanView(false)) });
    }
    if (stage.key === 'open_to_coaches') {
      buttons.push({ label: 'Lock now', onClick: () => void run(() => props.onSetCoachLockedEarly(true)) });
    }
    if (stage.key === 'locked_for_coaches' && config.coachLockedEarly && config.coachLockAt && now < config.coachLockAt) {
      buttons.push({ label: 'Re-open suggestions', onClick: () => void run(() => props.onSetCoachLockedEarly(false)) });
    }
  }
  if (canStopDraft) {
    buttons.push({ label: hasLivePicks ? 'Emergency stop draft' : 'Stop draft', onClick: () => void run(props.onStopDraft) });
  }

  return (
    <section
      aria-label="Draft stages"
      style={{
        background: S5_BRAND.surface,
        borderBottom: `1px solid ${S5_BRAND.border}`,
        padding: '12px 24px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        fontFamily: 'Inter, system-ui, sans-serif',
        color: S5_BRAND.ink,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 700, padding: '5px 12px', borderRadius: 999, background: colors.bg, color: colors.fg }}>
          Stage {stage.step}/{DIVISION_STAGES.length} · {stage.label}
        </span>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {plan.status && <span style={{ fontSize: 13, color: S5_BRAND.inkMuted }}>{plan.status}</span>}
          {buttons.map((b) => (
            <button
              key={b.label}
              type="button"
              disabled={pending || b.disabled}
              title={b.title}
              onClick={b.onClick}
              style={{
                font: 'inherit',
                fontSize: 13,
                fontWeight: 700,
                minHeight: 34,
                padding: '0 14px',
                borderRadius: 10,
                cursor: pending || b.disabled ? 'not-allowed' : 'pointer',
                opacity: pending || b.disabled ? 0.5 : 1,
                border: b.primary ? 'none' : `1.5px solid ${S5_BRAND.borderStrong}`,
                background: b.primary ? S5_BRAND.navy : S5_BRAND.surface,
                color: b.primary ? '#FFFFFF' : S5_BRAND.ink,
              }}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>

      <ol
        aria-label="Division stage progress"
        style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}
      >
        {DIVISION_STAGES.map((step) => {
          const isCurrent = step.step === stage.step;
          const isDone = step.step < stage.step;
          const where = WHERE[step.key];
          const linkTab = where.tab && tabs.includes(where.tab) ? where.tab : undefined;
          return (
            <li
              key={step.key}
              aria-current={isCurrent ? 'step' : undefined}
              style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}
            >
              <span
                style={{
                  height: 6,
                  borderRadius: 999,
                  background: isCurrent ? S5_BRAND.navy : isDone ? S5_BRAND.navyStepDone : S5_BRAND.headerRowGrey,
                }}
              />
              <span
                style={{
                  display: 'flex',
                  gap: 6,
                  alignItems: 'center',
                  fontSize: 13,
                  fontWeight: isCurrent ? 700 : 500,
                  color: isCurrent ? S5_BRAND.navyDark : isDone ? S5_BRAND.inkMuted : S5_BRAND.inkSubtle,
                }}
              >
                <span
                  aria-hidden
                  style={{
                    width: 18,
                    height: 18,
                    flex: '0 0 auto',
                    borderRadius: '50%',
                    boxSizing: 'border-box',
                    border: `2px solid ${isDone ? '#16A34A' : isCurrent ? S5_BRAND.navy : S5_BRAND.borderStrong}`,
                    background: isDone ? '#16A34A' : isCurrent ? S5_BRAND.navy : 'transparent',
                    color: '#FFFFFF',
                    fontSize: 11,
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {isDone ? '✓' : isCurrent ? step.step : ''}
                </span>
                {step.label}
              </span>
              {linkTab ? (
                <button
                  type="button"
                  onClick={() => onGoTo(linkTab)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: '0 0 0 24px',
                    textAlign: 'left',
                    font: 'inherit',
                    fontSize: 11,
                    color: isCurrent ? S5_BRAND.navy : S5_BRAND.inkSubtle,
                    textDecoration: 'underline',
                    cursor: 'pointer',
                  }}
                >
                  {where.text}
                </button>
              ) : (
                <span style={{ fontSize: 11, color: isCurrent ? S5_BRAND.navy : S5_BRAND.inkSubtle, paddingLeft: 24 }}>{where.text}</span>
              )}
            </li>
          );
        })}
      </ol>

      <div
        role="status"
        style={{
          fontSize: 13,
          borderRadius: 8,
          padding: '8px 12px',
          background: plan.tone === 'warn' ? S5_BRAND.warnOrangeBg : S5_BRAND.navySoft,
          color: plan.tone === 'warn' ? S5_BRAND.warnOrangeDark : S5_BRAND.navyDark,
        }}
      >
        <strong>{canManage ? 'To do now: ' : ''}</strong>
        {plan.todo}
      </div>

      {error && (
        <div role="alert" style={{ fontSize: 13, color: S5_BRAND.warnRed, fontWeight: 600 }}>
          {error}
        </div>
      )}
    </section>
  );
}

export interface DivisionStageTrackerProps {
  divisionId: string;
  canManage: boolean;
  tabs: readonly DivisionTab[];
  onGoTo(tab: DivisionTab): void;
  /** Optional clock override for deterministic countdowns in tests. */
  now?: () => number;
}

/** The tracker wired to a division's live draft state and commands. */
export function DivisionStageTracker({ divisionId, canManage, tabs, onGoTo, now }: DivisionStageTrackerProps) {
  const { useDraft } = useAppHooks();
  const draft = useDraft(divisionId);
  if (!draft.config || !draft.derived || !draft.stage) return null;
  const { commands, status } = draft;
  return (
    <StageTracker
      config={draft.config}
      derived={draft.derived}
      stage={draft.stage}
      canManage={canManage}
      isSuperAdmin={draft.viewer.isSuperAdmin}
      hasLivePicks={(draft.backup?.picks.length ?? 0) > 0 || draft.derived.canUndo}
      preDraftCount={draft.backup?.preDraft.length ?? 0}
      now={now}
      pending={status.setCoachesCanView.pending || status.setCoachLockedEarly.pending || status.stopDraft.pending}
      tabs={tabs}
      onGoTo={onGoTo}
      onSetCoachesCanView={async (canView) => {
        const res = await commands.setCoachesCanView(canView);
        if (!res.ok) return res.reason ?? 'Could not update coach access.';
        if (canView) onGoTo('board');
        return null;
      }}
      onSetCoachLockedEarly={async (locked) => {
        const res = await commands.setCoachLockedEarly(locked);
        return res.ok ? null : res.reason ?? 'Could not update coach lock.';
      }}
      onStopDraft={async () => {
        const res = await commands.stopDraft();
        return res.ok ? null : res.reason ?? 'Could not stop draft.';
      }}
    />
  );
}
