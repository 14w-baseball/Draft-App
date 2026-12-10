import { useEffect, useRef, useState } from 'react';
import { BRAND } from '../shared/theme';

export interface RoundOrderLineProps {
  round: number;
  totalRounds: number;
  /** Teams picking live in this round, in 1-based pick order. */
  currentRoundOrder: readonly string[];
  /** Teams still to pick in this round, starting with the team on the clock. */
  upcomingTeamIds: readonly string[];
  /** Coach last names only (e.g. "Walsh" or "Lindgren/Brooks"). */
  teamLabel: (teamId: string) => string;
}

const DEFAULT_VISIBLE_TEAMS = 5;
const GAP_PX = 9;
const CHAR_PX = 11.2;

function estimatePillWidth(text: string, bold = false): number {
  return Math.ceil(text.length * (bold ? CHAR_PX * 1.04 : CHAR_PX) + 28);
}

function fitVisibleTeamCount(
  containerWidth: number,
  prefix: string,
  upcomingLabels: readonly string[],
): number {
  if (upcomingLabels.length <= 1) return upcomingLabels.length;
  if (containerWidth <= 0) return Math.min(upcomingLabels.length, DEFAULT_VISIBLE_TEAMS);

  const innerWidth = Math.max(0, containerWidth - 32);
  let used = Math.ceil(prefix.length * CHAR_PX * 1.04) + GAP_PX;

  // On the clock chip is always shown leftmost.
  used += estimatePillWidth(`▶ ${upcomingLabels[0]} · on the clock`, true);
  let count = 1;

  for (let i = 1; i < upcomingLabels.length; i++) {
    const text = i === 1 ? `${upcomingLabels[i]} · on deck` : upcomingLabels[i];
    const pillW = estimatePillWidth(text, i === 1);
    const remainingAfter = upcomingLabels.length - (i + 1);
    const overflowReserve = remainingAfter > 0 ? GAP_PX + 42 : 0;
    if (used + GAP_PX + pillW + overflowReserve > innerWidth) break;
    used += GAP_PX + pillW;
    count++;
  }

  return count;
}

/**
 * Single-line live draft order strip (Issue #49):
 * `R2 · pick 3/11` · `▶ Walsh · on the clock` (green) · `Lindgren/Brooks · on deck` · rest of round · `+N`.
 * Teams drop off after they pick so on deck slides left onto the clock.
 */
export function RoundOrderLine({
  round,
  totalRounds,
  currentRoundOrder,
  upcomingTeamIds,
  teamLabel,
}: RoundOrderLineProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setContainerWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const total = currentRoundOrder.length;
  const onClockId = upcomingTeamIds[0];
  if (!onClockId || total === 0) return null;

  const idxInRound = currentRoundOrder.indexOf(onClockId);
  const pickInRound = idxInRound >= 0 ? idxInRound + 1 : total - upcomingTeamIds.length + 1;
  const prefix = `R${round} · pick ${pickInRound}/${total}`;
  const upcomingLabels = upcomingTeamIds.map((id) => teamLabel(id));
  const isLastPickOfRound = upcomingLabels.length === 1;
  const visibleCount = fitVisibleTeamCount(containerWidth, prefix, upcomingLabels);
  const hiddenCount = Math.max(0, upcomingLabels.length - visibleCount);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="Draft order"
      style={{
        flex: '1 1 560px',
        minWidth: 0,
        display: 'flex',
        alignItems: 'center',
        gap: GAP_PX,
        flexWrap: 'nowrap',
        whiteSpace: 'nowrap',
        fontSize: 20,
        lineHeight: 1.25,
        background: BRAND.surface,
        border: `1px solid ${BRAND.border}`,
        borderRadius: 12,
        padding: '12px 16px',
        boxShadow: '0 1px 4px rgba(0, 0, 0, 0.06)',
        overflow: 'hidden',
      }}
    >
      <strong style={{ flexShrink: 0, color: BRAND.ink }}>{prefix}</strong>

      <span
        data-testid="order-on-clock"
        style={{
          padding: '4px 12px',
          borderRadius: 999,
          background: '#16A34A',
          color: '#FFFFFF',
          fontWeight: 800,
          flexShrink: 0,
        }}
      >
        ▶ {upcomingLabels[0]} · on the clock
      </span>

      {isLastPickOfRound ? (
        <span
          data-testid="order-next-round"
          style={{
            padding: '4px 12px',
            borderRadius: 999,
            background: '#EEF4FF',
            color: BRAND.ink,
            fontWeight: 600,
            flexShrink: 0,
          }}
        >
          {round < totalRounds ? `Round ${round + 1} next` : 'Final pick'}
        </span>
      ) : (
        <>
          {visibleCount >= 2 && (
            <span
              data-testid="order-on-deck"
              style={{
                padding: '4px 12px',
                borderRadius: 999,
                background: '#EEF4FF',
                color: BRAND.ink,
                fontWeight: 600,
                flexShrink: 0,
              }}
            >
              {upcomingLabels[1]} · on deck
            </span>
          )}
          {upcomingLabels.slice(2, visibleCount).map((label, i) => (
            <span
              key={`${upcomingTeamIds[i + 2]}-${i}`}
              style={{
                padding: '4px 12px',
                borderRadius: 999,
                background: '#F1F4FA',
                color: BRAND.ink,
                fontWeight: 500,
                flexShrink: 0,
              }}
            >
              {label}
            </span>
          ))}
          {hiddenCount > 0 && (
            <span data-testid="order-overflow" style={{ color: '#8A93A3', fontWeight: 600, flexShrink: 0 }}>
              +{hiddenCount}
            </span>
          )}
        </>
      )}
    </div>
  );
}
