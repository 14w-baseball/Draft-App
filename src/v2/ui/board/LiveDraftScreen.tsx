import { useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  computeAdjustmentForTargetRound,
  DIVISION_LABELS,
  getPracticeConflicts,
  profileFor,
  resolveSiblingAutoSlots,
  roundAwaitingStart,
  type DayOfWeek,
  type ScoredPlayer,
} from '../../core';
import { type TeamColumn, useAppHooks } from '../../state';
import { AvailablePlayersPanel } from '../pool/AvailablePlayersPanel';
import { useFillViewport } from './useFillViewport';
import { buildConflictText, PlayerDetailsModal } from '../pool/PlayerDetailsModal';
import { IntegrityBanner } from '../shared/IntegrityBanner';
import { StartDraftChecklistModal } from '../review/DraftModals';
import { TabRowSlotContext } from '../shared/tabRowSlot';
import { BRAND } from '../shared/theme';
import { CoachKidsModal } from './CoachKidsModal';
import { ConflictConfirmModal } from './ConflictConfirmModal';
import { DraftBoardGrid } from './DraftBoardGrid';
import { RoundCard } from './RoundCard';
import { SiblingCard } from './SiblingCard';
import { ExportMenuModal } from './ExportMenuModal';
import { RoundOrderLine } from './RoundOrderLine';
import { RoundStage } from './RoundStage';
import { TeamNamesModal } from './TeamNamesModal';
import { SuggestRoundModal } from '../review/SuggestionsDrawer';

export interface LiveDraftScreenProps {
  divisionId: string;
  /**
   * Forces read-only Coach Live View even when a dual-role user (`['commissioner', 'coach']`)
   * chose their Coach role at sign-in. Defaults to commissioner view when `viewer.canManage`.
   */
  mode?: 'commissioner' | 'coach';
  onOpenPlayerDetails?: () => void;
}

interface PendingConflict {
  player: ScoredPlayer;
  expectedPickNumber: number;
  conflictDay: DayOfWeek;
  teamLabel: string;
}

function teamBannerName(col: TeamColumn | undefined): string {
  if (!col) return '—';
  return col.coachLastNames || col.displayName;
}

function coachGreeting(col: TeamColumn | undefined, email: string): string {
  if (!col) return email;
  const matched = col.team.coaches.find((c) => c.email.toLowerCase() === email.toLowerCase());
  const coachLabel = matched?.lastName
    ? `Coach ${matched.lastName}`
    : col.coachLastNames
      ? `Coach ${col.coachLastNames.split('/')[0]}`
      : 'Coach';
  return `${coachLabel} · ${col.displayName}`;
}

/**
 * Live Draft Board (commissioner, `docs/mocks/DraftBoard.png`) and Coach Live View
 * (`docs/mocks/CoachView.png`) bound exclusively to `useAppHooks().useDraft(divisionId)`.
 */
export function LiveDraftScreen({ divisionId, mode, onOpenPlayerDetails }: LiveDraftScreenProps) {
  const { useDraft } = useAppHooks();
  const draft = useDraft(divisionId);
  const tabRowSlot = useContext(TabRowSlotContext);

  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  // Coaches suggest a round straight from the board, as on Player details (M).
  const [suggestPlayerId, setSuggestPlayerId] = useState<string | null>(null);
  const [selectedPickNumber, setSelectedPickNumber] = useState<number | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);
  const [undoConfirmOpen, setUndoConfirmOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [teamNamesOpen, setTeamNamesOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [coachKidsOpen, setCoachKidsOpen] = useState(false);
  const [pickWarnings, setPickWarnings] = useState<string[]>([]);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  // Round | Board (M): while a round is picked, each person chooses the round screen or the grid.
  // The choice is this screen's own; it never changes what anyone else sees.
  const [boardView, setBoardView] = useState<'round' | 'board'>('round');

  useEffect(() => {
    if (!undoConfirmOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setUndoConfirmOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undoConfirmOpen]);

  const isCommissionerMode = mode !== 'coach' && draft.viewer.canManage;

  const columnByTeamId = useMemo(
    () => new Map(draft.columns.map((c) => [c.team.id, c])),
    [draft.columns],
  );

  const playerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of draft.derived?.pool ?? []) map.set(p.id, p.name);
    return map;
  }, [draft.derived?.pool]);

  // The board fills the window: the page does not scroll, only the player cards do (M).
  const [fillRef, fillHeight] = useFillViewport<HTMLDivElement>();

  if (draft.loading) {
    return (
      <div style={centeredShellStyle}>
        <span style={{ fontSize: 15, color: BRAND.inkMuted }}>Loading draft board…</span>
      </div>
    );
  }

  if (draft.error || !draft.config || !draft.derived) {
    return (
      <div style={centeredShellStyle}>
        <div
          role="alert"
          style={{
            background: BRAND.surface,
            border: `1px solid ${BRAND.border}`,
            borderRadius: 14,
            padding: '24px 28px',
            maxWidth: 460,
            textAlign: 'center',
          }}
        >
          <strong style={{ display: 'block', fontSize: 16, marginBottom: 6 }}>Unable to open board</strong>
          <span style={{ fontSize: 14, color: BRAND.inkMuted }}>{draft.error ?? 'Division not found.'}</span>
        </div>
      </div>
    );
  }

  const { config, derived, columns, viewer, commands, status } = draft;
  const profile = profileFor(config);
  const nextTurn = derived.nextTurn;
  const onClockCol = nextTurn ? columnByTeamId.get(nextTurn.teamId) : undefined;
  const coachCol = viewer.teamId ? columnByTeamId.get(viewer.teamId) : undefined;

  const hasLivePicks = (draft.backup?.picks.length ?? 0) > 0 || derived.canUndo;
  // Board preview (before Start draft): no one is on the clock or on deck yet (M).
  // A draft stopped after live picks is paused, not a preview.
  const isStopped = config.phase !== 'drafting' && derived.phase !== 'complete';
  const isPreview = isStopped && !hasLivePicks;
  const isPaused = isStopped && hasLivePicks;
  const siblingWaiting = config.phase === 'drafting' && derived.pendingSiblings !== null;
  const onDeckText = isPreview
    ? 'No one is on deck until the draft starts'
    : siblingWaiting
      ? 'The sibling is placed next'
      : isPaused
      ? 'Picks resume when the draft restarts'
      : '—';

  const divisionTitle = `${DIVISION_LABELS[config.division]} ${config.seasonType}`;
  const isComplete = derived.phase === 'complete';
  const hasIntegrityIssues = derived.integrityIssues.length > 0;

  // Coach highlights own team column (D22); commissioner sees the green next-pick cell on the board.
  const highlightedTeamId = isCommissionerMode ? null : (viewer.teamId ?? null);
  // In the preview no team is on the clock, so the commissioner sees no practice-day hints yet.
  const conflictRefCol = isCommissionerMode ? (isPreview ? undefined : onClockCol) : coachCol;
  const conflictPracticeDay = conflictRefCol?.practiceDay ?? null;

  const suggestPlayer =
    suggestPlayerId !== null && !isCommissionerMode && draft.canSuggest
      ? derived.availablePlayers.find((p) => p.id === suggestPlayerId) ?? null
      : null;
  const selectedPlayer =
    selectedPlayerId !== null
      ? derived.availablePlayers.find((p) => p.id === selectedPlayerId) ?? null
      : null;

  const selectedConflictDay =
    selectedPlayer && conflictPracticeDay
      ? getPracticeConflicts([conflictPracticeDay], selectedPlayer.unavailableDays)[0] ?? null
      : null;

  const selectedConflictText =
    selectedConflictDay && conflictRefCol
      ? buildConflictText(selectedConflictDay, teamBannerName(conflictRefCol), !isCommissionerMode)
      : null;

  const selectedSiblingPreview =
    selectedPlayer && isCommissionerMode && nextTurn && config.phase === 'drafting'
      ? resolveSiblingAutoSlots({
          config,
          pool: derived.pool,
          board: derived.board,
          takenPlayerIds: derived.takenPlayerIds,
          triggerPlayerId: selectedPlayer.id,
          teamId: nextTurn.teamId,
          currentRound: nextTurn.round,
        })
      : null;

  const canDraftSelected =
    isCommissionerMode &&
    config.phase === 'drafting' &&
    !isComplete &&
    !hasIntegrityIssues &&
    nextTurn !== null;

  const executePick = async (
    player: ScoredPlayer,
    conflictOverride: boolean,
    expectedPickNumber: number | null,
  ) => {
    setPickWarnings([]);
    setDismissedError(null);
    const options: { conflictOverride?: boolean; expectedPickNumber?: number } = {};
    if (conflictOverride) options.conflictOverride = true;
    if (expectedPickNumber !== null) options.expectedPickNumber = expectedPickNumber;
    const res = await commands.makePick(
      player.id,
      Object.keys(options).length > 0 ? options : undefined,
    );
    if (res.ok) {
      setSelectedPlayerId(null);
      setSelectedPickNumber(null);
      setPendingConflict(null);
      if (res.warnings.length > 0) setPickWarnings(res.warnings);
    } else {
      setSelectedPlayerId(null);
      setSelectedPickNumber(null);
      setPendingConflict(null);
    }
  };

  const handleDraftFromModal = () => {
    if (!selectedPlayer || !canDraftSelected || !nextTurn) return;
    const expectedPick = selectedPickNumber ?? nextTurn.nextPickNumber;
    if (selectedConflictDay && onClockCol) {
      setSelectedPlayerId(null);
      setSelectedPickNumber(null);
      setPendingConflict({
        player: selectedPlayer,
        expectedPickNumber: expectedPick,
        conflictDay: selectedConflictDay,
        teamLabel: teamBannerName(onClockCol),
      });
    } else {
      void executePick(selectedPlayer, false, expectedPick);
    }
  };

  const handleConfirmUndo = async () => {
    setPickWarnings([]);
    setDismissedError(null);
    await commands.undoLastPick();
    setUndoConfirmOpen(false);
  };

  const connectionLabel = draft.offline
    ? draft.hasPendingWrites
      ? '● Offline · pending sync'
      : '● Offline'
    : draft.hasPendingWrites
      ? '● Syncing…'
      : '● Live';
  const isLiveConnection = !draft.offline && !draft.hasPendingWrites;
  const connectionColor =
    draft.offline || draft.hasPendingWrites ? BRAND.warnOrange : BRAND.navyDark;

  const rawCommandError = status.makePick.error ?? status.undoLastPick.error;
  const commandError = rawCommandError && rawCommandError !== dismissedError ? rawCommandError : null;
  // Before the draft (or stopped): Start draft lives here, on the board (M).
  const showPreDraftBar = isCommissionerMode && (config.phase === 'setup' || config.phase === 'review');
  const isLiveOrderBar = config.phase === 'drafting' && !isComplete && nextTurn !== null;
  const preDraftCount = Object.values(derived.board).filter((e) => e.source === 'pre_draft').length;
  // No order before pre-draft starts (M): until a coach's kid is placed every team ties at 0, so
  // the board shows no Round 1 order or numbers, only the pulsing Initiate pre-draft.
  const awaitingPreDraft = isPreview && !hasLivePicks && preDraftCount === 0;
  // Before the draft, everyone sees Round 1's order (coach names) and numbered Round 1 cells (M).
  const isRoundOnePreview = isPreview && !awaitingPreDraft && derived.currentRound === 1 && derived.currentRoundOrder.length > 0;
  // Before the first pick, Initiate pre-draft and Start draft sit at the end of the Round 1 order
  // line, so the board moves up (M). A stopped draft keeps its own bar with the note.
  const preDraftInOrderLine = showPreDraftBar && isRoundOnePreview && !hasLivePicks;
  const initiatePreDraftBtn = (
    <button
      type="button"
      onClick={() => setCoachKidsOpen(true)}
      data-pulse={awaitingPreDraft ? 'true' : undefined}
      style={awaitingPreDraft ? pulsePillStyle : smallActionBtnStyle}
    >
      Initiate pre-draft ({preDraftCount} placed)
    </button>
  );
  const startDraftBtn = (
    <button
      type="button"
      onClick={() => setChecklistOpen(true)}
      style={{ ...smallActionBtnStyle, background: BRAND.navy, borderColor: BRAND.navy, color: '#FFFFFF' }}
    >
      {hasLivePicks ? 'Restart draft ›' : 'Start draft ›'}
    </button>
  );

  // Before the draft, the commissioner drags a coach's kid to another round on the board (M).
  // Same move as the pre-draft popup's round picker: re-rank the kid so they project into that round.
  const canDragCoachKids = showPreDraftBar && !hasLivePicks;
  const moveCoachKid = async (playerId: string, toRound: number) => {
    const adj = computeAdjustmentForTargetRound(derived.pool, playerId, toRound, config.teams.length);
    if (adj === null) {
      setPickWarnings([`Can't move to Round ${toRound}.`]);
      return;
    }
    const res = await commands.setPlayerAdjustment(playerId, adj === 0 ? null : adj, `Moved to Round ${toRound} (draft board)`);
    if (!res.ok) setPickWarnings([res.reason ?? 'Something went wrong.']);
    else if (res.warnings.length > 0) setPickWarnings([...res.warnings]);
  };

  // A drafted or placed kid who can't make their team's practice day keeps a red outline (M).
  const conflictDayBySlot = new Map<string, DayOfWeek>();
  {
    const poolById = new Map(derived.pool.map((p) => [p.id, p]));
    for (const entry of Object.values(derived.board)) {
      const team = columnByTeamId.get(entry.teamId)?.team;
      const kid = poolById.get(entry.playerId);
      if (!team || !kid) continue;
      const day = getPracticeConflicts([team.practiceDay], kid.unavailableDays)[0];
      if (day) conflictDayBySlot.set(entry.slotKey, day);
    }
  }

  // New-round card (M): after the last pick of a round, everyone sees the next round's order
  // until the commissioner presses Start Round N.
  const waitingRound = roundAwaitingStart(config, derived);
  const pendingSiblings = derived.pendingSiblings;
  // The round screen takes the grid's place while a round is picked; between rounds (round card)
  // everyone is back on the grid (M).
  // The round must also be the opened one: a sibling that waits after a round's last pick already
  // moves nextTurn on, and the grid (then the round card) shows until the round is started (agy, PR 67).
  const showRoundStage =
    isLiveOrderBar &&
    boardView === 'round' &&
    waitingRound === null &&
    nextTurn !== null &&
    nextTurn.round <= (config.openedRound ?? 1);
  const showViewSwitch = config.phase === 'drafting' && !isComplete;
  const viewSwitch = showViewSwitch ? (
    <span role="group" aria-label="View" style={viewSwitchGroupStyle}>
      {(['round', 'board'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={boardView === v}
          onClick={() => setBoardView(v)}
          style={viewSwitchBtnStyle(boardView === v)}
        >
          {v === 'round' ? 'Round' : 'Board'}
        </button>
      ))}
    </span>
  ) : null;

  const undoPlayerNames = derived.undoGroup.map((p) => playerNameById.get(p.playerId) ?? p.playerId);

  const undoDisabled = !derived.canUndo || status.undoLastPick.pending;
  const showUndo = config.phase === 'drafting' || hasLivePicks || isComplete;
  /** Undo last pick, Export, Team names and the connection dot: one line in the tab row (M). */
  const boardActions = (inTabRow: boolean) => {
    const btn = inTabRow ? tabRowBtnStyle : smallActionBtnStyle;
    return (
      <div
        role="group"
        aria-label="Draft board actions"
        style={{ display: 'flex', alignItems: 'center', gap: inTabRow ? 6 : 8, flexWrap: inTabRow ? 'nowrap' : 'wrap' }}
      >
        {/* Nothing to undo before the first live pick, so the button waits until then (agy #52). */}
        {showUndo && (
          <button
            type="button"
            disabled={undoDisabled}
            onClick={() => setUndoConfirmOpen(true)}
            style={{ ...btn, cursor: undoDisabled ? 'not-allowed' : 'pointer', opacity: undoDisabled ? 0.5 : 1 }}
          >
            {status.undoLastPick.pending ? 'Undoing…' : '↶ Undo last pick'}
          </button>
        )}
        <button type="button" onClick={() => setExportOpen(true)} style={btn}>
          Export
        </button>
        <button
          type="button"
          onClick={() => setTeamNamesOpen(true)}
          style={{
            ...btn,
            ...(isComplete ? { background: BRAND.navy, color: '#FFFFFF', borderColor: BRAND.navy } : {}),
          }}
        >
          Team names
        </button>
        {/* Before the draft the dot shows only when there is news (offline, syncing), to keep the tab row on one line (agy #52). */}
        {(showUndo || !inTabRow || draft.offline || draft.hasPendingWrites) && (
          <>
          {isLiveConnection && <style>{LIVE_DOT_KEYFRAMES}</style>}
          <span role="status" style={{ fontSize: 12, fontWeight: 600, color: connectionColor, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {isLiveConnection ? (
              <>
                {/* Live: a slowly pulsing green dot (M). */}
                <span aria-hidden data-live-dot="true" style={liveDotStyle} />
                Live
              </>
            ) : (
              connectionLabel
            )}
          </span>
          </>
        )}
        {viewSwitch}
      </div>
    );
  };

  return (
    <div
      ref={fillRef}
      data-testid="draft-board-screen"
      style={{
        ...(fillHeight !== null ? { height: fillHeight, overflow: 'hidden' } : { minHeight: '100vh' }),
        boxSizing: 'border-box',
        background: BRAND.pageBg,
        fontFamily: 'Inter, system-ui, sans-serif',
        color: BRAND.ink,
        padding: '20px 24px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      {/* Top Banner Strip */}
      <header style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        {showRoundStage ? null : isLiveOrderBar ? (
          <RoundOrderLine
            round={nextTurn.round}
            totalRounds={config.rounds}
            currentRoundOrder={derived.currentRoundOrder}
            upcomingTeamIds={derived.upcomingTeamIds}
            teamLabel={(teamId) => teamBannerName(columnByTeamId.get(teamId))}
          />
        ) : awaitingPreDraft ? (
          showPreDraftBar ? (
            <span role="group" aria-label="Before the draft" style={{ flex: '1 1 560px', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
              <style>{PULSE_KEYFRAMES}</style>
              {initiatePreDraftBtn}
              {startDraftBtn}
            </span>
          ) : null
        ) : isRoundOnePreview ? (
          <RoundOrderLine
            preview
            round={1}
            totalRounds={config.rounds}
            currentRoundOrder={derived.currentRoundOrder}
            upcomingTeamIds={derived.currentRoundOrder}
            teamLabel={(teamId) => teamBannerName(columnByTeamId.get(teamId))}
            actions={
              preDraftInOrderLine ? (
                <span role="group" aria-label="Before the draft" style={{ display: 'flex', gap: 8 }}>
                  {initiatePreDraftBtn}
                  {startDraftBtn}
                </span>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Preview / Paused / Complete banner */}
            <div
              style={{
                flex: '1 1 380px',
                background: BRAND.navy,
                borderLeft: `6px solid ${BRAND.redAccent}`,
                color: '#FFFFFF',
                borderRadius: 14,
                padding: '14px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                justifyContent: 'center',
              }}
            >
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  color: '#DCE6F4',
                  textTransform: 'uppercase',
                }}
              >
                {isComplete
                  ? `DRAFT COMPLETE · ${divisionTitle} DRAFT`
                  : siblingWaiting
                    ? `LIVE · ${divisionTitle} DRAFT`
                    : `BOARD PREVIEW · ${divisionTitle} DRAFT`}
              </span>
              <span
                style={{
                  fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif",
                  fontSize: 28,
                  fontWeight: 700,
                  lineHeight: 1.15,
                }}
              >
                {isComplete
                  ? 'All picks recorded'
                  : siblingWaiting
                    ? 'Sibling to place'
                    : isPreview
                    ? 'Pre-draft'
                    : 'Draft paused'}
              </span>
            </div>

            {/* On Deck Card */}
            <div
              style={{
                flex: '0 1 340px',
                minWidth: 240,
                background: BRAND.surface,
                border: `1px solid ${BRAND.border}`,
                borderRadius: 14,
                padding: '14px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                justifyContent: 'center',
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: BRAND.inkMuted, letterSpacing: '0.04em' }}>
                ON DECK
              </span>
              <span
                style={{
                  fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif",
                  fontSize: 22,
                  fontWeight: 700,
                  lineHeight: 1.2,
                }}
              >
                {onDeckText}
              </span>
            </div>
          </>
        )}

        {/* Commissioner: Undo / Export / Team names live in the tab row (M); Coach: identity pill (D22). */}
        {isCommissionerMode ? (
          tabRowSlot ? (
            createPortal(boardActions(true), tabRowSlot)
          ) : (
            boardActions(false)
          )
        ) : (
          <div
            style={{
              minWidth: 220,
              background: BRAND.surface,
              border: `1px solid ${BRAND.border}`,
              borderRadius: 14,
              padding: '14px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              justifyContent: 'center',
            }}
          >
            <span style={{ fontSize: 12, color: BRAND.inkSubtle }}>Signed in as</span>
            <span style={{ fontSize: 15, fontWeight: 700 }}>{coachGreeting(coachCol, viewer.email)}</span>
            <span
              role="status"
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: draft.offline ? BRAND.warnOrange : BRAND.inkMuted,
                background: '#EEF1F4',
                padding: '3px 8px',
                borderRadius: 999,
                alignSelf: 'flex-start',
              }}
            >
              View only · {draft.offline ? 'Offline' : '● Live'}
            </span>
            {viewSwitch && <span style={{ marginTop: 4 }}>{viewSwitch}</span>}
          </div>
        )}
      </header>

      {showPreDraftBar && !preDraftInOrderLine && !awaitingPreDraft && (
        <section
          aria-label="Before the draft"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: hasLivePicks ? 'space-between' : 'flex-end',
            gap: 12,
            flexWrap: 'wrap',
            background: BRAND.surface,
            border: `1px solid ${BRAND.border}`,
            borderRadius: 12,
            padding: '10px 16px',
          }}
        >
          {hasLivePicks && (
            <span style={{ flex: '1 1 260px', fontSize: 14, color: BRAND.inkMuted }}>
              The draft is paused. Restart draft picks up from the saved picks.
            </span>
          )}
          {!hasLivePicks && initiatePreDraftBtn}
          {startDraftBtn}
        </section>
      )}

      {/* Integrity Issue Banner */}
      <IntegrityBanner issues={derived.integrityIssues} canManage={isCommissionerMode} />

      {/* Command Error Banner */}
      {commandError && (
        <div
          role="alert"
          style={{
            background: BRAND.warnRedBg,
            border: `1px solid ${BRAND.warnRedBorder}`,
            borderRadius: 10,
            padding: '10px 14px',
            fontSize: 13,
            color: BRAND.warnRed,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span>{commandError}</span>
          <button
            type="button"
            onClick={() => setDismissedError(commandError)}
            style={{
              font: 'inherit',
              fontSize: 12,
              fontWeight: 700,
              border: 'none',
              background: 'transparent',
              color: BRAND.warnRed,
              cursor: 'pointer',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Non-blocking Sibling / Pick Warnings */}
      {pickWarnings.length > 0 && (
        <div
          role="status"
          style={{
            background: BRAND.warnOrangeBg,
            border: '1px solid #FDE68A',
            borderRadius: 10,
            padding: '10px 14px',
            fontSize: 13,
            color: '#92400E',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <span>{pickWarnings.join(' ')}</span>
          <button
            type="button"
            onClick={() => setPickWarnings([])}
            style={{
              font: 'inherit',
              fontSize: 12,
              fontWeight: 700,
              border: 'none',
              background: 'transparent',
              color: '#92400E',
              cursor: 'pointer',
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split: Draft Board Grid + Available Players Panel */}
      <main style={{ flex: 1, minHeight: 0, display: 'flex', gap: 16 }}>
        {showRoundStage && nextTurn ? (
          <RoundStage
            round={nextTurn.round}
            currentRoundOrder={derived.currentRoundOrder}
            upcomingTeamIds={derived.upcomingTeamIds}
            sittingOutTeamIds={columns.filter((c) => !derived.currentRoundOrder.includes(c.team.id)).map((c) => c.team.id)}
            board={derived.board}
            playerNameById={playerNameById}
            teamLabel={(teamId) => teamBannerName(columnByTeamId.get(teamId))}
            practiceDay={(teamId) => columnByTeamId.get(teamId)?.practiceDay ?? null}
            youTeamId={isCommissionerMode ? null : (viewer.teamId ?? null)}
          />
        ) : (
        <DraftBoardGrid
          columns={columns}
          rounds={config.rounds}
          board={derived.board}
          playerNameById={playerNameById}
          currentRound={derived.currentRound}
          currentRoundOrder={config.phase === 'drafting' || isRoundOnePreview ? derived.currentRoundOrder : []}
          nextTurn={config.phase === 'drafting' ? nextTurn : null}
          highlightedTeamId={highlightedTeamId}
          tintHighlightedColumn={!isCommissionerMode}
          onMoveCoachKid={canDragCoachKids ? (id, r) => void moveCoachKid(id, r) : undefined}
          conflictDayBySlot={conflictDayBySlot}
        />
        )}

        <AvailablePlayersPanel
          players={derived.availablePlayers}
          allPlayers={derived.pool}
          profile={profile}
          conflictPracticeDay={conflictPracticeDay}
          readOnly={!isCommissionerMode}
          onSelectPlayer={(p) => {
            setSelectedPlayerId(p.id);
            setSelectedPickNumber(nextTurn?.nextPickNumber ?? null);
            setDismissedError(null);
          }}
          onOpenPlayerDetails={onOpenPlayerDetails}
        />
      </main>

      {/* Player Details Modal */}
      {selectedPlayer && (
        <PlayerDetailsModal
          player={selectedPlayer}
          profile={profile}
          conflictText={selectedConflictText}
          siblingPreview={selectedSiblingPreview}
          playerNameById={playerNameById}
          canDraft={canDraftSelected}
          draftLabel={onClockCol ? `Draft to ${teamBannerName(onClockCol)}` : undefined}
          draftPending={status.makePick.pending}
          onDraft={handleDraftFromModal}
          onSuggest={
            !isCommissionerMode && draft.canSuggest
              ? () => {
                  setSuggestPlayerId(selectedPlayer.id);
                  setSelectedPlayerId(null);
                  setSelectedPickNumber(null);
                }
              : undefined
          }
          onClose={() => {
            setSelectedPlayerId(null);
            setSelectedPickNumber(null);
          }}
        />
      )}

      {/* Suggest round (coaches, while suggestions are open): same as Player details (M). */}
      {suggestPlayer && (
        <SuggestRoundModal
          player={suggestPlayer}
          rounds={config.rounds}
          pending={status.submitRoundSuggestion.pending}
          error={status.submitRoundSuggestion.error}
          onSubmit={async (round, note) => {
            const res = await commands.submitRoundSuggestion(suggestPlayer.id, round, note);
            return res.ok;
          }}
          onClose={() => setSuggestPlayerId(null)}
        />
      )}

      {/* Practice-Day Conflict Confirmation Modal (Commissioner only) */}
      {isCommissionerMode && pendingConflict && (
        <ConflictConfirmModal
          playerName={pendingConflict.player.name}
          conflictDay={pendingConflict.conflictDay}
          teamLabel={pendingConflict.teamLabel}
          pending={status.makePick.pending}
          onCancel={() => setPendingConflict(null)}
          onConfirm={() =>
            void executePick(pendingConflict.player, true, pendingConflict.expectedPickNumber)
          }
        />
      )}

      {/* Undo Confirmation Modal (Commissioner only — highlights linked siblings) */}
      {isCommissionerMode && undoConfirmOpen && derived.canUndo && (
        <div
          onClick={() => !status.undoLastPick.pending && setUndoConfirmOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(18, 22, 28, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Undo last pick"
            onClick={(ev) => ev.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 440,
              background: BRAND.surface,
              borderRadius: 16,
              padding: '22px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
            }}
          >
            <span style={{ fontSize: 18, fontWeight: 700, color: BRAND.ink }}>Undo last pick?</span>
            <span style={{ fontSize: 14, color: '#374151', lineHeight: 1.5 }}>
              {undoPlayerNames.length > 1 ? (
                <>
                  This will remove <strong>{undoPlayerNames.join(' & ')}</strong> together (linked
                  siblings) and return them to the available pool.
                </>
              ) : (
                <>
                  This will remove <strong>{undoPlayerNames[0] ?? 'the last pick'}</strong> and
                  return them to the available pool.
                </>
              )}
            </span>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                disabled={status.undoLastPick.pending}
                onClick={() => setUndoConfirmOpen(false)}
                style={{
                  font: 'inherit',
                  fontSize: 14,
                  fontWeight: 600,
                  minHeight: 44,
                  padding: '0 16px',
                  borderRadius: 10,
                  border: `1.5px solid ${BRAND.borderStrong}`,
                  background: BRAND.surface,
                  color: BRAND.ink,
                  cursor: status.undoLastPick.pending ? 'not-allowed' : 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={status.undoLastPick.pending}
                onClick={() => void handleConfirmUndo()}
                style={{
                  font: 'inherit',
                  fontSize: 14,
                  fontWeight: 700,
                  minHeight: 44,
                  padding: '0 16px',
                  borderRadius: 10,
                  border: 'none',
                  background: BRAND.navy,
                  color: '#FFFFFF',
                  cursor: status.undoLastPick.pending ? 'not-allowed' : 'pointer',
                  opacity: status.undoLastPick.pending ? 0.65 : 1,
                }}
              >
                {status.undoLastPick.pending ? 'Undoing…' : 'Confirm undo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingSiblings && config.phase === 'drafting' && (
        <SiblingCard
          triggerName={derived.pool.find((p) => p.id === pendingSiblings.triggerPlayerId)?.name ?? ''}
          siblings={pendingSiblings.placements.map((s) => {
            const idx = derived.pool.findIndex((p) => p.id === s.playerId);
            return { name: derived.pool[idx]?.name ?? s.playerId, rank: idx + 1, round: s.round };
          })}
          teamLabel={teamBannerName(columnByTeamId.get(pendingSiblings.teamId))}
          onDraft={isCommissionerMode ? () => void commands.draftSiblings(pendingSiblings.triggerPickNumber) : undefined}
          onUndo={isCommissionerMode ? () => void handleConfirmUndo() : undefined}
          pending={status.draftSiblings.pending || status.undoLastPick.pending}
          error={isCommissionerMode ? (status.draftSiblings.error ?? status.undoLastPick.error) : null}
        />
      )}

      {waitingRound !== null && (
        <RoundCard
          round={waitingRound}
          order={derived.currentRoundOrder.map((id) => teamBannerName(columnByTeamId.get(id)))}
          sittingOut={columns.filter((c) => !derived.currentRoundOrder.includes(c.team.id)).map((c) => teamBannerName(c))}
          onStart={isCommissionerMode ? () => void commands.startRound(waitingRound) : undefined}
          pending={status.startRound.pending}
          error={isCommissionerMode ? status.startRound.error : null}
        />
      )}

      {coachKidsOpen && (
        <CoachKidsModal
          config={config}
          derived={derived}
          teamLabel={(teamId) => teamBannerName(columnByTeamId.get(teamId))}
          pending={status.placeCoachKids.pending || status.removePreDraft.pending || status.setPlayerAdjustment.pending}
          placeCoachKids={commands.placeCoachKids}
          removePreDraft={commands.removePreDraft}
          setPlayerAdjustment={commands.setPlayerAdjustment}
          onClose={() => setCoachKidsOpen(false)}
        />
      )}

      {checklistOpen && (
        <StartDraftChecklistModal
          config={config}
          derived={derived}
          pending={status.startDraft.pending}
          error={status.startDraft.error}
          restart={hasLivePicks}
          onFilterNeedsScores={() => {
            setChecklistOpen(false);
            onOpenPlayerDetails?.();
          }}
          onStartDraft={async () => {
            const res = await commands.startDraft();
            return res.ok;
          }}
          onClose={() => setChecklistOpen(false)}
        />
      )}

      {/* Export Modal */}
      {isCommissionerMode && exportOpen && (
        <ExportMenuModal
          config={config}
          derived={derived}
          backup={draft.backup}
          exportedBy={viewer.email}
          onClose={() => setExportOpen(false)}
        />
      )}

      {/* Post-Draft Team Names Modal (D17) */}
      {isCommissionerMode && teamNamesOpen && (
        <TeamNamesModal
          columns={columns}
          existingNames={config.teamNames ?? {}}
          pending={status.updateTeamNames.pending}
          error={status.updateTeamNames.error}
          onSave={async (names) => {
            const res = await commands.updateTeamNames(names);
            return res.ok;
          }}
          onClose={() => setTeamNamesOpen(false)}
        />
      )}
    </div>
  );
}

const viewSwitchGroupStyle = {
  display: 'inline-flex',
  background: '#F1F5F9',
  border: '1px solid #E2E8F0',
  borderRadius: 9,
  padding: 2,
  marginLeft: 4,
} as const;

function viewSwitchBtnStyle(active: boolean) {
  return {
    font: 'inherit',
    fontSize: 12,
    fontWeight: 600,
    height: 26,
    padding: '0 12px',
    border: 'none',
    borderRadius: 7,
    background: active ? '#FFFFFF' : 'transparent',
    color: active ? BRAND.navy : '#64748B',
    boxShadow: active ? '0 1px 2px rgba(15, 23, 42, 0.12)' : 'none',
    cursor: 'pointer',
  } as const;
}

const centeredShellStyle = {
  minHeight: '100vh',
  background: BRAND.pageBg,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontFamily: 'Inter, system-ui, sans-serif',
  padding: 24,
} as const;

const tabRowBtnStyle = {
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
  height: 30,
  padding: '0 10px',
  borderRadius: 8,
  border: `1.5px solid ${BRAND.borderStrong}`,
  background: BRAND.surface,
  color: BRAND.ink,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
} as const;

/** Live dot: green, slowly pulsing; still for reduced motion (M). */
const LIVE_DOT_KEYFRAMES = `@keyframes liveDotPulse{0%,100%{box-shadow:0 0 0 0 rgba(22,163,74,.6)}50%{box-shadow:0 0 0 5px rgba(22,163,74,0)}}
[data-live-dot="true"]{animation:liveDotPulse 1.8s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){[data-live-dot="true"]{animation:none}}`;

const liveDotStyle = {
  display: 'inline-block',
  width: 8,
  height: 8,
  borderRadius: '50%',
  background: '#16A34A',
} as const;

/** Slow blue pulse on Initiate pre-draft until the first coach's kid is placed (M). Still for reduced motion. */
const PULSE_KEYFRAMES = `@keyframes predraftPulse{0%,100%{box-shadow:0 0 0 0 rgba(37,99,235,.55)}50%{box-shadow:0 0 0 10px rgba(37,99,235,0)}}
[data-pulse="true"]{animation:predraftPulse 2.4s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){[data-pulse="true"]{animation:none}}`;

const pulsePillStyle = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 700,
  minHeight: 36,
  padding: '0 16px',
  borderRadius: 999,
  border: '1.5px solid #2563EB',
  background: '#2563EB',
  color: '#FFFFFF',
  cursor: 'pointer',
} as const;

const smallActionBtnStyle = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  minHeight: 36,
  padding: '0 10px',
  borderRadius: 10,
  border: `1.5px solid ${BRAND.borderStrong}`,
  background: BRAND.surface,
  color: BRAND.ink,
  cursor: 'pointer',
} as const;
