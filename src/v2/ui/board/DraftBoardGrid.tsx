import { makeSlotKey, type BoardEntry, type NextTurn } from '../../core';
import type { TeamColumn } from '../../state';
import { BRAND } from '../shared/theme';

export interface DraftBoardGridProps {
  columns: readonly TeamColumn[];
  rounds: number;
  board: Readonly<Record<string, BoardEntry>>;
  playerNameById: ReadonlyMap<string, string>;
  currentRound: number | null;
  nextTurn: NextTurn | null;
  /** Column to highlight (on-the-clock team for commissioner, own team for coach per D22). */
  highlightedTeamId: string | null;
  /** When true (coach view), also lightly tints the coach's own column cells. */
  tintHighlightedColumn?: boolean;
}

/**
 * Spreadsheet-style Live Draft Board Grid (`A · Grid` from `docs/mocks/DraftBoard.png` & `CoachView.png`):
 * - Teams as columns, rounds as rows
 * - Header rows top-to-bottom: "Practice" + uppercase day -> Team N (or team name) -> coaches' last names (blue on grey)
 * - Board cells display PLAYER NAMES ONLY (zero scores, pick numbers, tags, or team totals/averages; D17)
 */
export function DraftBoardGrid({
  columns,
  rounds,
  board,
  playerNameById,
  currentRound,
  nextTurn,
  highlightedTeamId,
  tintHighlightedColumn = false,
}: DraftBoardGridProps) {
  const colTemplate = `44px repeat(${Math.max(1, columns.length)}, minmax(82px, 1fr))`;

  const headerCellBg = (teamId: string) =>
    teamId === highlightedTeamId ? BRAND.navyHighlight : 'transparent';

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

        {/* Header Row 3: Coaches' last names in blue on light-grey row */}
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
          {columns.map((col) => (
            <span
              key={`coaches-${col.team.id}`}
              style={{
                padding: '6px 6px',
                minWidth: 0,
                background: headerCellBg(col.team.id),
                borderLeft: '1px solid #BFC5CE',
                display: 'flex',
                alignItems: 'center',
                textAlign: 'left',
                fontSize: 13,
                fontWeight: 700,
                color: BRAND.coachBlue,
                overflowWrap: 'anywhere',
                lineHeight: 1.2,
              }}
            >
              {col.coachLastNames || '—'}
            </span>
          ))}
        </div>

        {/* Round rows (R1..RN) — player names only */}
        {Array.from({ length: rounds }, (_, idx) => idx + 1).map((round) => {
          const isCurrentRound = currentRound === round && nextTurn !== null;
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
                  padding: '4px 0',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 700 }}>R{round}</span>
                {isCurrentRound && (
                  <span style={{ fontSize: 9, fontWeight: 700, color: BRAND.navyDark }}>LIVE</span>
                )}
              </span>

              {columns.map((col) => {
                const slotKey = makeSlotKey(round, col.team.id);
                const entry = board[slotKey];
                const isOnClockCell =
                  !entry && nextTurn !== null && nextTurn.round === round && nextTurn.teamId === col.team.id;
                const playerName = entry ? (playerNameById.get(entry.playerId) ?? entry.playerId) : '';
                const isCoachKid = entry?.source === 'pre_draft';
                const cellBg = isOnClockCell
                  ? '#F1F5FB'
                  : isCoachKid
                    ? '#EEF3FF'
                  : tintHighlightedColumn && col.team.id === highlightedTeamId
                    ? BRAND.navyTint
                    : 'transparent';

                return (
                  <span
                    key={slotKey}
                    data-slot={slotKey}
                    title={isCoachKid ? `Coach’s kid · follows the ranking` : undefined}
                    style={{
                      padding: '4px 6px',
                      minHeight: 34,
                      minWidth: 0,
                      boxSizing: 'border-box',
                      display: 'flex',
                      alignItems: 'center',
                      borderLeft: `1px solid ${BRAND.border}`,
                      background: cellBg,
                      outline: isOnClockCell ? `1.5px dashed ${BRAND.navy}` : 'none',
                      outlineOffset: -2,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: isOnClockCell ? BRAND.navyDark : BRAND.ink,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {isOnClockCell ? 'On clock' : isCoachKid ? `★ ${playerName}` : playerName}
                    </span>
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
