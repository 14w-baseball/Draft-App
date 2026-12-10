import { makeSlotKey, type BoardEntry, type NextTurn } from '../../core';
import type { TeamColumn } from '../../state';
import { BRAND } from '../shared/theme';

export interface DraftBoardGridProps {
  columns: readonly TeamColumn[];
  rounds: number;
  board: Readonly<Record<string, BoardEntry>>;
  playerNameById: ReadonlyMap<string, string>;
  currentRound: number | null;
  /** Teams picking live in `currentRound`, in 1-based pick order (empty outside live draft). */
  currentRoundOrder?: readonly string[];
  nextTurn: NextTurn | null;
  /** Column to highlight (coach view own team column per D22). */
  highlightedTeamId: string | null;
  /** When true (coach view), also lightly tints the coach's own column cells. */
  tintHighlightedColumn?: boolean;
}

function coachHeaderLines(col: TeamColumn): string[] {
  const fromTeam = col.team.coaches.map((c) => c.lastName.trim()).filter(Boolean);
  if (fromTeam.length > 0) return fromTeam;
  return col.coachLastNames
    ? col.coachLastNames
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

/**
 * Spreadsheet-style Live Draft Board Grid (`docs/mocks/redesign/draft-board-live.png`):
 * - Teams as columns, rounds as rows
 * - Header rows top-to-bottom: "Practice" + uppercase day -> Team N (or team name) -> centered 1- or 2-line coach last names
 * - Current round row shows live pick numbers 1..N (empty pill, corner number once picked, green on next pick; no number on ★ coach's kids)
 * - Finished and future rounds display player names only (zero scores, pick numbers, or team totals; D17)
 */
export function DraftBoardGrid({
  columns,
  rounds,
  board,
  playerNameById,
  currentRound,
  currentRoundOrder = [],
  nextTurn,
  highlightedTeamId,
  tintHighlightedColumn = false,
}: DraftBoardGridProps) {
  const colTemplate = `44px repeat(${Math.max(1, columns.length)}, minmax(82px, 1fr))`;

  const headerCellBg = (teamId: string) =>
    teamId === highlightedTeamId ? BRAND.navyHighlight : 'transparent';

  const roundPickNumByTeam = new Map<string, number>(
    currentRoundOrder.map((teamId, idx) => [teamId, idx + 1]),
  );

  return (
    <div
      role="region"
      aria-label="Draft board"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        background: BRAND.surface,
        border: `1px solid ${BRAND.border}`,
        borderRadius: 14,
        overflow: 'auto',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ minWidth: 44 + columns.length * 86 }}>
        {/* Header Row 1: Practice + uppercase day */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: colTemplate,
            padding: '0 10px',
            background: BRAND.surfaceMuted,
            borderBottom: '1px solid #D5D9E0',
          }}
        >
          <span />
          {columns.map((col) => (
            <span
              key={`prac-${col.team.id}`}
              style={{
                padding: '6px 6px',
                minWidth: 0,
                background: headerCellBg(col.team.id),
                borderLeft: `1px solid ${BRAND.border}`,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                alignItems: 'center',
                textAlign: 'center',
                lineHeight: 1.2,
              }}
            >
              <span style={{ fontSize: 9, fontWeight: 500, color: BRAND.inkSubtle, lineHeight: 1.1 }}>
                Practice
              </span>
              <span style={{ fontSize: 12, fontWeight: 700, color: BRAND.practiceBrown }}>
                {col.practiceDay}
              </span>
            </span>
          ))}
        </div>

        {/* Header Row 2: Team N (or post-draft display name) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: colTemplate,
            padding: '0 10px',
            background: BRAND.surfaceMuted,
            borderBottom: '1px solid #D5D9E0',
          }}
        >
          <span />
          {columns.map((col) => (
            <span
              key={`team-${col.team.id}`}
              style={{
                padding: '6px 6px',
                minWidth: 0,
                background: headerCellBg(col.team.id),
                borderLeft: `1px solid ${BRAND.border}`,
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                textAlign: 'center',
                fontSize: 12,
                fontWeight: 600,
                color: '#374151',
                overflowWrap: 'anywhere',
              }}
            >
              {col.displayName}
            </span>
          ))}
        </div>

        {/* Header Row 3: Coaches' last names centered on 1 or 2 lines, uniform row height */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: colTemplate,
            padding: '0 10px',
            background: BRAND.headerRowGrey,
            borderBottom: '2px solid #9CA3AF',
          }}
        >
          <span />
          {columns.map((col) => {
            const lines = coachHeaderLines(col);
            return (
              <span
                key={`coaches-${col.team.id}`}
                data-team-coaches={col.team.id}
                title={lines.length > 0 ? lines.join(' / ') : undefined}
                style={{
                  padding: '4px 4px',
                  minHeight: 40,
                  boxSizing: 'border-box',
                  minWidth: 0,
                  overflow: 'hidden',
                  background: headerCellBg(col.team.id),
                  borderLeft: '1px solid #BFC5CE',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'center',
                  textAlign: 'center',
                  fontSize: 12,
                  fontWeight: 700,
                  color: BRAND.coachBlue,
                  lineHeight: 1.25,
                }}
              >
                {lines.length === 0 ? (
                  <span>—</span>
                ) : (
                  lines.map((line, idx) => (
                    <span
                      key={`${col.team.id}-c-${idx}`}
                      style={{
                        display: 'block',
                        maxWidth: '100%',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {line}
                    </span>
                  ))
                )}
              </span>
            );
          })}
        </div>

        {/* Round rows (R1..RN) */}
        {Array.from({ length: rounds }, (_, idx) => idx + 1).map((round) => {
          // Live: the round being picked. Before the draft (no one on the clock): Round 1, when its order is passed in (M).
          const isCurrentRound = currentRound === round && (nextTurn !== null || currentRoundOrder.length > 0);
          return (
            <div
              key={`r-${round}`}
              data-round={round}
              style={{
                display: 'grid',
                gridTemplateColumns: colTemplate,
                padding: '0 10px',
                borderBottom: `1px solid ${BRAND.border}`,
                background: isCurrentRound ? BRAND.navyRow : BRAND.surface,
              }}
            >
              <span
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'center',
                  padding: '4px 0',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 700 }}>R{round}</span>
              </span>

              {columns.map((col) => {
                const slotKey = makeSlotKey(round, col.team.id);
                const entry = board[slotKey];
                const isOnClockCell =
                  !entry && nextTurn !== null && nextTurn.round === round && nextTurn.teamId === col.team.id;
                const playerName = entry ? (playerNameById.get(entry.playerId) ?? entry.playerId) : '';
                const isCoachKid = entry?.source === 'pre_draft';
                const roundPickNum =
                  isCurrentRound && !isCoachKid && entry?.linkedToPick === undefined
                    ? (roundPickNumByTeam.get(col.team.id) ?? null)
                    : null;
                const cellBg = isOnClockCell
                  ? '#DCFCE7'
                  : isCoachKid
                    ? '#EEF3FF'
                    : tintHighlightedColumn && col.team.id === highlightedTeamId
                      ? BRAND.navyTint
                      : 'transparent';

                return (
                  <span
                    key={slotKey}
                    data-slot={slotKey}
                    data-on-clock={isOnClockCell ? 'true' : undefined}
                    data-round-pick={roundPickNum !== null ? String(roundPickNum) : undefined}
                    title={isCoachKid ? 'Coach’s kid · follows the ranking' : undefined}
                    style={{
                      position: 'relative',
                      padding: '4px 6px',
                      minHeight: 34,
                      minWidth: 0,
                      boxSizing: 'border-box',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: isOnClockCell || (!entry && roundPickNum !== null) ? 'center' : 'flex-start',
                      borderLeft: `1px solid ${BRAND.border}`,
                      background: cellBg,
                      boxShadow: isOnClockCell ? 'inset 0 0 0 2px #16A34A' : 'none',
                    }}
                  >
                    {isOnClockCell ? (
                      <span
                        aria-label={roundPickNum !== null ? `Pick ${roundPickNum}, on the clock` : 'On the clock'}
                        style={{
                          display: 'inline-flex',
                          width: 22,
                          height: 22,
                          borderRadius: '50%',
                          background: '#16A34A',
                          color: '#FFFFFF',
                          fontSize: 11,
                          fontWeight: 800,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {roundPickNum ?? '•'}
                      </span>
                    ) : !entry && roundPickNum !== null ? (
                      <span
                        style={{
                          display: 'inline-flex',
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: '#EEF1F6',
                          color: '#5B6577',
                          fontSize: 11,
                          fontWeight: 800,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {roundPickNum}
                      </span>
                    ) : (
                      <>
                        {entry && roundPickNum !== null && (
                          <span
                            data-testid={`corner-pick-${slotKey}`}
                            style={{
                              position: 'absolute',
                              top: 2,
                              left: 4,
                              fontSize: 10,
                              fontWeight: 800,
                              color: '#8A93A3',
                              lineHeight: 1,
                            }}
                          >
                            {roundPickNum}
                          </span>
                        )}
                        {/* Full name, never cut (M): first name on top, the rest below when it doesn't fit on one line. */}
                        <span
                          data-testid={entry ? `cell-name-${slotKey}` : undefined}
                          title={playerName || undefined}
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            lineHeight: 1.2,
                            color: BRAND.ink,
                            // The small pick number sits in the top-left corner; the name starts just below it.
                            paddingTop: entry && roundPickNum !== null ? 9 : 0,
                            whiteSpace: 'normal',
                            // Wraps at spaces; only a single name too long for the column breaks mid-word (agy #54).
                            overflowWrap: 'break-word',
                            wordBreak: 'normal',
                            minWidth: 0,
                          }}
                        >
                          {isCoachKid ? `★ ${playerName}` : playerName}
                        </span>
                      </>
                    )}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
