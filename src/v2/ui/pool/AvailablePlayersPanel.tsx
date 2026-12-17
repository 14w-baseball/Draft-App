import { useMemo, useState } from 'react';
import { LayoutGrid, List, Maximize2 } from 'lucide-react';
import {
  classifyPitcherStatus,
  getPracticeConflicts,
  isNewToDivision,
  type DayOfWeek,
  type DivisionScoringProfile,
  type ScoredPlayer,
} from '../../core';
import { BRAND } from '../shared/theme';
import { formatSkillAverage, matchesPlayerSearch } from './playerSearch';

export interface AvailablePlayersPanelProps {
  players: readonly ScoredPlayer[];
  allPlayers: readonly ScoredPlayer[];
  profile: DivisionScoringProfile;
  /** Practice day to highlight conflicts against (on-the-clock team for commissioner; own team for coach). */
  conflictPracticeDay: DayOfWeek | null;
  readOnly: boolean;
  onSelectPlayer: (player: ScoredPlayer) => void;
  onOpenPlayerDetails?: () => void;
}

/**
 * Available Players panel matching `docs/mocks/DraftBoard.png` and `CoachView.png` (D17, D19, D21):
 * - Card / List toggle + Expand icon to Player Details
 * - Search bar right above the list (NO filter chips)
 * - v1-style player cards with availability chip, rank/round, NEW & sibling badges, Overall,
 *   HIT/FIELD/THROW/RUN(/PITCH/CATCH) strip, and red conflict border + `!` badge.
 * - Clicking a card ALWAYS opens the Details Modal (never drafts directly).
 */
export function AvailablePlayersPanel({
  players,
  allPlayers,
  profile,
  conflictPracticeDay,
  readOnly,
  onSelectPlayer,
  onOpenPlayerDetails,
}: AvailablePlayersPanelProps) {
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('list');
  const [query, setQuery] = useState('');

  const siblingLookup = useMemo(() => {
    const byGroup = new Map<string, ScoredPlayer[]>();
    for (const p of allPlayers) {
      if (!p.siblingGroupId) continue;
      const list = byGroup.get(p.siblingGroupId) ?? [];
      list.push(p);
      byGroup.set(p.siblingGroupId, list);
    }
    return byGroup;
  }, [allPlayers]);

  const filtered = useMemo(
    () => players.filter((p) => matchesPlayerSearch(p, query)),
    [players, query],
  );

  const showPitch = profile.hasPitching;
  const showCatch = profile.hasCatching;

  const siblingBadgeText = (player: ScoredPlayer): string | null => {
    if (!player.siblingGroupId) return null;
    const group = siblingLookup.get(player.siblingGroupId) ?? [];
    const others = group.filter((other) => other.id !== player.id);
    if (others.length === 0) return null;
    const first = others[0];
    return others.length === 1
      ? `SIB → ${first.name.toUpperCase()} R${first.fullPoolProjectedRound}`
      : `SIB ×${others.length}`;
  };

  const statItems = (player: ScoredPlayer) => {
    const items: Array<{ label: string; value: string; short: string; color: string }> = [
      { label: 'Hit', value: formatSkillAverage(player.powerH, player.contactH), short: formatSkillAverage(player.powerH, player.contactH), color: '#1E293B' },
      { label: 'Field', value: formatSkillAverage(player.infieldF, player.outfieldF), short: formatSkillAverage(player.infieldF, player.outfieldF), color: '#1E293B' },
      { label: 'Throw', value: formatSkillAverage(player.accuracyT, player.powerT), short: formatSkillAverage(player.accuracyT, player.powerT), color: '#1E293B' },
      { label: 'Run', value: formatSkillAverage(player.speedB, player.aggrB), short: formatSkillAverage(player.speedB, player.aggrB), color: '#1E293B' },
    ];
    if (showPitch) {
      const cannot = classifyPitcherStatus(player.pitcherStatus) === 'cannot';
      const pitchVal = cannot ? '—' : formatSkillAverage(player.speedP, player.strikesP);
      items.push({ label: 'Pitch', value: pitchVal, short: pitchVal, color: '#1E293B' });
    }
    if (showCatch) {
      items.push({
        label: 'Catch',
        value: player.isCatcher ? 'YES' : 'NO',
        short: player.isCatcher ? 'Y' : 'N',
        color: player.isCatcher ? BRAND.okEmerald : '#1E293B',
      });
    }
    return items;
  };

  const statColsCount = 4 + (showPitch ? 1 : 0) + (showCatch ? 1 : 0);

  return (
    <section
      aria-label="Available players"
      style={{
        width: 360,
        flex: '0 0 360px',
        minWidth: 300,
        minHeight: 0,
        background: BRAND.poolBg,
        border: `1px solid ${BRAND.poolBorder}`,
        borderRadius: 14,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '14px 16px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          borderBottom: `1px solid ${BRAND.poolBorder}`,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <span style={{ fontSize: 16, fontWeight: 700 }}>Available players</span>
            <span style={{ fontSize: 12, color: BRAND.inkMuted }}>
              {readOnly
                ? `${players.length} left · view only · click a player for details`
                : `${players.length} left · click a player for details`}
            </span>
          </span>

          <div
            role="group"
            aria-label="Player list view"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              background: '#F1F5F9',
              border: '1px solid #E2E8F0',
              borderRadius: 8,
              padding: 2,
            }}
          >
            <button
              type="button"
              aria-label="Card view"
              aria-pressed={viewMode === 'cards'}
              title="Card view"
              onClick={() => setViewMode('cards')}
              style={toggleBtnStyle(viewMode === 'cards')}
            >
              <LayoutGrid size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              title="List view"
              onClick={() => setViewMode('list')}
              style={toggleBtnStyle(viewMode === 'list')}
            >
              <List size={14} aria-hidden="true" />
            </button>
            {onOpenPlayerDetails && (
              <>
                <span aria-hidden="true" style={{ width: 1, height: 18, background: '#CBD5E1', margin: '0 2px' }} />
                <button
                  type="button"
                  aria-label="Open Player Details"
                  title="Open Player Details"
                  onClick={onOpenPlayerDetails}
                  style={toggleBtnStyle(false)}
                >
                  <Maximize2 size={14} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>

        <input
          type="search"
          aria-label="Search available players"
          placeholder="Search name, ‘pitcher’, ‘catcher’, ‘new’ or ‘mon’"
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
          style={{
            font: 'inherit',
            fontSize: 13,
            height: 38,
            padding: '0 12px',
            border: `1.5px solid ${BRAND.borderStrong}`,
            borderRadius: 10,
            boxSizing: 'border-box',
          }}
        />
      </div>

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 8,
          background: BRAND.poolBg,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        {filtered.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: BRAND.inkSubtle }}>
            {players.length === 0 ? 'All players have been drafted.' : 'No players match that search.'}
          </div>
        ) : viewMode === 'cards' ? (
          filtered.map((player) => {
            const hasConflict =
              conflictPracticeDay !== null &&
              getPracticeConflicts([conflictPracticeDay], player.unavailableDays).length > 0;
            const hasOut = player.unavailableDays.length > 0;
            const availLabel = hasOut ? player.unavailableDays.join('/') : 'NONE';
            const sibBadge = siblingBadgeText(player);
            const stats = statItems(player);
            const overallText = player.effectiveRating !== null ? player.effectiveRating.toFixed(2) : '—';

            return (
              <button
                key={player.id}
                type="button"
                onClick={() => onSelectPlayer(player)}
                aria-label={`Open details for ${player.name}${hasConflict ? ' (practice day conflict)' : ''}`}
                style={{
                  font: 'inherit',
                  textAlign: 'left',
                  position: 'relative',
                  width: '100%',
                  boxSizing: 'border-box',
                  background: BRAND.surface,
                  border: `1px solid ${hasConflict ? '#EF4444' : BRAND.poolBorder}`,
                  borderRadius: 6,
                  boxShadow: hasConflict
                    ? '0 0 10px rgba(239, 68, 68, 0.15)'
                    : '0 1px 2px rgba(15, 23, 42, 0.06)',
                  padding: '7px 10px 6px',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  color: '#0F172A',
                }}
              >
                {hasConflict && (
                  <span
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: -5,
                      right: -5,
                      width: 16,
                      height: 16,
                      borderRadius: 999,
                      background: BRAND.warnRedBright,
                      color: '#FFFFFF',
                      fontSize: 10,
                      fontWeight: 900,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
                    }}
                  >
                    !
                  </span>
                )}

                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 9,
                        fontWeight: 800,
                        textTransform: 'uppercase',
                        letterSpacing: '-0.01em',
                        color: BRAND.coachBlue,
                      }}
                    >
                      <span
                        style={{
                          padding: '0 4px',
                          borderRadius: 2,
                          background: hasOut ? BRAND.warnRedBg : BRAND.okBg,
                          color: hasOut ? BRAND.warnRedBright : BRAND.okEmerald,
                          border: `1px solid ${hasOut ? BRAND.warnRedBorder : BRAND.okBg}`,
                        }}
                      >
                        {availLabel}
                      </span>
                      <span>
                        #{player.fullPoolRank + 1} • R{player.fullPoolProjectedRound}
                      </span>
                    </span>

                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 5,
                        fontSize: 12,
                        fontWeight: 900,
                        textTransform: 'uppercase',
                        letterSpacing: '-0.01em',
                        lineHeight: 1.15,
                      }}
                    >
                      <span>{player.name}</span>
                      {isNewToDivision(player) && (
                        <span
                          style={{
                            background: '#FFEDD5',
                            color: '#C2410C',
                            fontSize: 8,
                            fontWeight: 800,
                            padding: '1px 4px',
                            borderRadius: 3,
                          }}
                        >
                          NEW
                        </span>
                      )}
                      {sibBadge && (
                        <span
                          style={{
                            background: '#FCE7F3',
                            color: '#9D174D',
                            fontSize: 8,
                            fontWeight: 800,
                            padding: '1px 4px',
                            borderRadius: 3,
                          }}
                        >
                          {sibBadge}
                        </span>
                      )}
                    </span>
                  </span>

                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 900,
                      color: BRAND.coachBlue,
                      letterSpacing: '-0.02em',
                    }}
                  >
                    {overallText}
                  </span>
                </span>

                <span
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${statColsCount}, minmax(0, 1fr))`,
                    borderTop: '1px solid #F1F5F9',
                    paddingTop: 3,
                  }}
                >
                  {stats.map((s, idx) => (
                    <span
                      key={s.label}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        borderRight: idx === stats.length - 1 ? 'none' : '1px solid #F1F5F9',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 8,
                          fontWeight: 400,
                          textTransform: 'uppercase',
                          color: '#64748B',
                          lineHeight: 1.1,
                        }}
                      >
                        {s.label}
                      </span>
                      <span style={{ fontSize: 12, fontWeight: 400, color: s.color, lineHeight: 1.15 }}>
                        {s.value}
                      </span>
                    </span>
                  ))}
                </span>
              </button>
            );
          })
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `minmax(0, 1fr) 38px repeat(${statColsCount}, 24px)`,
                gap: 4,
                padding: '4px 17px 4px',
                margin: '-8px -8px 0',
                position: 'sticky',
                top: -8,
                zIndex: 1,
                background: BRAND.poolBg,
                fontSize: 8,
                textTransform: 'uppercase',
                color: '#64748B',
                textAlign: 'center',
              }}
            >
              <span style={{ textAlign: 'left' }}>Player</span>
              <span>OVR</span>
              <span>Hit</span>
              <span>Fld</span>
              <span>Thr</span>
              <span>Run</span>
              {showPitch && <span>Pit</span>}
              {showCatch && <span>C</span>}
            </div>
            {filtered.map((player) => {
              const hasConflict =
                conflictPracticeDay !== null &&
                getPracticeConflicts([conflictPracticeDay], player.unavailableDays).length > 0;
              const hasOut = player.unavailableDays.length > 0;
              const availLabel = hasOut ? player.unavailableDays.join('/') : 'NONE';
              const stats = statItems(player);
              const overallText = player.effectiveRating !== null ? player.effectiveRating.toFixed(2) : '—';

              return (
                <button
                  key={player.id}
                  type="button"
                  onClick={() => onSelectPlayer(player)}
                  aria-label={`Open details for ${player.name}${hasConflict ? ' (practice day conflict)' : ''}`}
                  style={{
                    font: 'inherit',
                    color: '#0F172A',
                    textAlign: 'center',
                    display: 'grid',
                    gridTemplateColumns: `minmax(0, 1fr) 38px repeat(${statColsCount}, 24px)`,
                    gap: 4,
                    alignItems: 'center',
                    padding: '6px 8px',
                    background: BRAND.surface,
                    border: `1px solid ${hasConflict ? '#EF4444' : BRAND.poolBorder}`,
                    borderRadius: 6,
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ textAlign: 'left', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {player.name}
                    </span>
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 400,
                        color: hasOut ? BRAND.warnRedBright : BRAND.okEmerald,
                      }}
                    >
                      {availLabel}{' '}
                      <span style={{ color: BRAND.coachBlue }}>
                        #{player.fullPoolRank + 1} • R{player.fullPoolProjectedRound}
                      </span>
                    </span>
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 400, color: BRAND.coachBlue }}>{overallText}</span>
                  {stats.map((s) => (
                    <span key={s.label} style={{ fontSize: 11, color: s.color }}>
                      {s.short}
                    </span>
                  ))}
                </button>
              );
            })}
          </>
        )}
      </div>
    </section>
  );
}

function toggleBtnStyle(active: boolean) {
  return {
    width: 30,
    height: 28,
    border: 'none',
    borderRadius: 6,
    background: active ? '#FFFFFF' : 'transparent',
    color: active ? BRAND.coachBlue : '#64748B',
    boxShadow: active ? '0 1px 2px rgba(15, 23, 42, 0.15)' : 'none',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  } as const;
}
