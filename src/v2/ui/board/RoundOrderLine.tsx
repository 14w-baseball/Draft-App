import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
  /**
   * Before the draft (M): "Round 1 order" then the coach names in pick order, with no one on
   * the clock or on deck yet. Pass the whole round as `upcomingTeamIds`.
   */
  preview?: boolean;
  /** Buttons at the right end of the strip (before the draft: Initiate pre-draft, Start draft) (M). */
  actions?: ReactNode;
}

const DEFAULT_VISIBLE_TEAMS = 5;
const GAP_PX = 9;
const HORIZONTAL_PADDING_PX = 32; // 16px left + 16px right
const FALLBACK_CHAR_PX = 7.6;

function fallbackChipWidth(text: string, bold = false): number {
  return Math.ceil(text.length * (bold ? FALLBACK_CHAR_PX * 1.04 : FALLBACK_CHAR_PX) + 24);
}

/**
 * Pure width-fitter using real rendered DOM chip widths.
 * Always keeps chip 0 ("on the clock") leftmost, then adds as many subsequent chips as fit
 * alongside the `+N` overflow badge (when any chips remain hidden).
 */
export function fitMeasuredChips(
  innerWidth: number,
  prefixWidth: number,
  chipWidths: readonly number[],
  gapPx: number = GAP_PX,
): number {
  if (chipWidths.length <= 1) return chipWidths.length;

  let used = prefixWidth + gapPx + chipWidths[0];
  let count = 1;

  for (let i = 1; i < chipWidths.length; i++) {
    const remainingAfter = chipWidths.length - (i + 1);
    const overflowReserve = remainingAfter > 0 ? gapPx + (remainingAfter >= 10 ? 44 : 32) : 0;
    if (used + gapPx + chipWidths[i] + overflowReserve > innerWidth) break;
    used += gapPx + chipWidths[i];
    count++;
  }

  return count;
}

/**
 * Single-line live draft order strip (Issue #49):
 * `R2 · pick 3/11` · `▶ Walsh · on the clock` (green) · `Lindgren/Brooks · on deck` · rest of round · `+N`.
 * Teams drop off after they pick so on deck slides left onto the clock.
 * Measures real rendered chip widths synchronously in `useLayoutEffect` before paint so the bar
 * fills all available horizontal space without leaving empty room behind `+N`.
 */
export function RoundOrderLine({
  round,
  totalRounds,
  currentRoundOrder,
  upcomingTeamIds,
  teamLabel,
  preview = false,
  actions,
}: RoundOrderLineProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const prefixRef = useRef<HTMLElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const chipRefs = useRef<Array<HTMLSpanElement | null>>([]);

  const [containerWidth, setContainerWidth] = useState(0);
  const [fontVersion, setFontVersion] = useState(0);
  const [actionsWidth, setActionsWidth] = useState(0);
  const hasActions = Boolean(actions);
  const [measured, setMeasured] = useState<{ key: string; count: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      setContainerWidth(el.clientWidth);
      setActionsWidth(actionsRef.current?.offsetWidth ?? 0);
    };
    updateWidth();

    let active = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (active) setFontVersion((v) => v + 1);
      });
    }

    if (typeof ResizeObserver === 'undefined') {
      return () => {
        active = false;
      };
    }
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    if (actionsRef.current) ro.observe(actionsRef.current);
    return () => {
      active = false;
      ro.disconnect();
    };
    // Re-run when the buttons appear on a line already on screen, so their width is observed (agy #55).
  }, [hasActions]);

  const total = currentRoundOrder.length;
  const onClockId = upcomingTeamIds[0];
  const idxInRound = onClockId ? currentRoundOrder.indexOf(onClockId) : -1;
  const pickInRound = idxInRound >= 0 ? idxInRound + 1 : total - upcomingTeamIds.length + 1;
  const prefix = preview ? `Round ${round} order` : `R${round} · pick ${pickInRound}/${total}`;
  const upcomingLabels = upcomingTeamIds.map((id) => teamLabel(id));
  const isLastPickOfRound = !preview && upcomingLabels.length === 1;
  const labelsKey = upcomingLabels.join('\u0000');
  const measureKey = `${prefix}|${labelsKey}|${containerWidth}|${actionsWidth}|${fontVersion}`;
  const isMeasuring = Boolean(onClockId && total > 0 && !isLastPickOfRound && measured?.key !== measureKey);

  useLayoutEffect(() => {
    if (!onClockId || total === 0 || isLastPickOfRound || !isMeasuring) return;
    const el = containerRef.current;
    if (!el) return;

    const width = el.clientWidth;
    if (width !== containerWidth) {
      setContainerWidth(width);
      return;
    }

    if (width <= 0) {
      setMeasured({ key: measureKey, count: Math.min(upcomingLabels.length, DEFAULT_VISIBLE_TEAMS) });
      return;
    }

    const domPrefixW = prefixRef.current?.offsetWidth ?? 0;
    const domChipWidths = upcomingLabels.map((_, i) => chipRefs.current[i]?.offsetWidth ?? 0);
    const hasRealChipMetrics = domChipWidths[0] > 0;

    const effectivePrefixW =
      domPrefixW > 0 ? domPrefixW : Math.ceil(prefix.length * FALLBACK_CHAR_PX * 1.04);
    const effectiveChipWidths = hasRealChipMetrics
      ? domChipWidths
      : upcomingLabels.map((label, i) => {
          if (preview) return fallbackChipWidth(label);
          const text = i === 0 ? `▶ ${label} · on the clock` : i === 1 ? `${label} · on deck` : label;
          return fallbackChipWidth(text, i <= 1);
        });

    // The right-end buttons keep their room; the chips fit in what is left.
    const actionsW = actionsRef.current ? actionsRef.current.offsetWidth + GAP_PX : 0;
    const innerWidth = Math.max(0, width - HORIZONTAL_PADDING_PX - actionsW);
    const count = fitMeasuredChips(innerWidth, effectivePrefixW, effectiveChipWidths, GAP_PX);
    setMeasured({ key: measureKey, count });
  }, [onClockId, total, isLastPickOfRound, isMeasuring, containerWidth, measureKey, prefix, labelsKey, preview]);

  if (!onClockId || total === 0) return null;

  const visibleCount = isLastPickOfRound
    ? 1
    : isMeasuring
      ? upcomingLabels.length
      : (measured?.count ?? Math.min(upcomingLabels.length, DEFAULT_VISIBLE_TEAMS));
  const hiddenCount = isLastPickOfRound || isMeasuring ? 0 : Math.max(0, upcomingLabels.length - visibleCount);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={preview ? `Round ${round} order` : 'Draft order'}
      style={{
        flex: '1 1 560px',
        minWidth: 0,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: GAP_PX,
        flexWrap: 'nowrap',
        whiteSpace: 'nowrap',
        fontSize: 15,
        lineHeight: 1.25,
        background: BRAND.surface,
        border: `1px solid ${BRAND.border}`,
        borderRadius: 12,
        padding: actions ? '6px 10px 6px 16px' : '8px 16px',
        boxShadow: '0 1px 4px rgba(0, 0, 0, 0.06)',
        overflow: 'hidden',
      }}
    >
      <strong
        ref={prefixRef}
        data-testid={preview ? undefined : 'order-pick-count'}
        style={
          preview
            ? { flexShrink: 0, color: BRAND.ink }
            : // Live: the round and pick count stand out as a navy pill (M).
              { flexShrink: 0, padding: '4px 12px', borderRadius: 999, background: BRAND.navy, color: '#FFFFFF', fontWeight: 800 }
        }
      >
        {prefix}
      </strong>

      <span
        ref={(node) => {
          chipRefs.current[0] = node;
        }}
        data-testid={preview ? undefined : 'order-on-clock'}
        style={preview ? plainChipStyle : {
          padding: '4px 12px',
          borderRadius: 999,
          background: '#16A34A',
          color: '#FFFFFF',
          fontWeight: 800,
          flexShrink: 0,
        }}
      >
        {preview ? caps(upcomingLabels[0]) : <>▶ {caps(upcomingLabels[0])} · on the clock</>}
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
              ref={(node) => {
                chipRefs.current[1] = node;
              }}
              data-testid={preview ? undefined : 'order-on-deck'}
              style={preview ? plainChipStyle : {
                padding: '4px 12px',
                borderRadius: 999,
                background: '#EEF4FF',
                color: BRAND.ink,
                fontWeight: 600,
                flexShrink: 0,
              }}
            >
              {preview ? caps(upcomingLabels[1]) : <>{caps(upcomingLabels[1])} · on deck</>}
            </span>
          )}
          {upcomingLabels.slice(2, visibleCount).map((label, i) => (
            <span
              key={`${upcomingTeamIds[i + 2]}-${i}`}
              ref={(node) => {
                chipRefs.current[i + 2] = node;
              }}
              style={plainChipStyle}
            >
              {caps(label)}
            </span>
          ))}
          {hiddenCount > 0 && (
            <span data-testid="order-overflow" style={{ color: '#8A93A3', fontWeight: 600, flexShrink: 0 }}>
              +{hiddenCount}
            </span>
          )}
        </>
      )}
      {actions && (
        <div
          ref={actionsRef}
          style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, fontSize: 13 }}
        >
          {actions}
        </div>
      )}
    </div>
  );
}

const plainChipStyle = {
  padding: '4px 12px',
  borderRadius: 999,
  background: '#F1F4FA',
  color: BRAND.ink,
  fontWeight: 500,
  flexShrink: 0,
} as const;

/** Coach names in capitals (M); the text itself is unchanged. */
function caps(label: string) {
  return <span style={{ textTransform: 'uppercase' }}>{label}</span>;
}
