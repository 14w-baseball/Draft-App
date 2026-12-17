import { BRAND } from '../shared/theme';

export interface RoundCardProps {
  round: number;
  /** Coach labels of the teams picking this round, in pick order. */
  order: readonly string[];
  /** Coach labels of the teams that already hold this round's player (coach's kid or sibling). */
  sittingOut: readonly string[];
  /** Commissioner: Start Round N. Omit for coaches, who wait. */
  onStart?: () => void;
  pending?: boolean;
  error?: string | null;
}

/**
 * New-round card (M): after the last pick of a round, every screen shows the next round's
 * pick order. The commissioner reads it out and presses Start Round N; until then no one picks.
 */
export function RoundCard({ round, order, sittingOut, onStart, pending = false, error }: RoundCardProps) {
  return (
    <div style={backdrop}>
      <div role="dialog" aria-modal="true" aria-label={`Round ${round}`} style={card}>
        <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: '0.08em', color: BRAND.inkSubtle }}>
          ROUND {round - 1} COMPLETE
        </span>
        <span style={{ fontSize: 56, fontWeight: 900, lineHeight: 1, color: BRAND.navy }}>ROUND {round}</span>
        <span style={{ fontSize: 14, color: BRAND.inkMuted }}>
          {order.length} pick{order.length === 1 ? '' : 's'} this round · pick order
        </span>
        <ol aria-label={`Round ${round} pick order`} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {order.map((label, i) => {
            const first = i === 0;
            return (
              <li
                key={`${label}-${i}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '7px 12px',
                  borderRadius: 10,
                  fontSize: 17,
                  fontWeight: 700,
                  textAlign: 'left',
                  textTransform: 'uppercase',
                  background: first ? '#DCFCE7' : BRAND.surfaceMuted,
                  color: first ? '#14532D' : BRAND.ink,
                }}
              >
                <span
                  style={{
                    display: 'inline-flex',
                    width: 26,
                    height: 26,
                    flexShrink: 0,
                    boxSizing: 'border-box',
                    borderRadius: '50%',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 12,
                    fontWeight: 800,
                    border: `1.5px solid ${first ? '#16A34A' : BRAND.navy}`,
                    background: first ? '#16A34A' : BRAND.surface,
                    color: first ? '#FFFFFF' : BRAND.navy,
                  }}
                >
                  {i + 1}
                </span>
                {label}
                {first && (
                  <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, textTransform: 'none', color: '#15803D' }}>
                    picks first
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {sittingOut.map((label, i) => (
          <span key={`${label}-${i}`} style={{ fontSize: 14, fontWeight: 600, color: '#9CA3AF', textAlign: 'left', paddingLeft: 12 }}>
            — <span style={{ textTransform: 'uppercase' }}>{label}</span> already has a Round {round} player
          </span>
        ))}
        {error && (
          <span role="alert" style={{ fontSize: 13, fontWeight: 600, color: BRAND.warnRed }}>
            {error}
          </span>
        )}
        {onStart ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={onStart}
              autoFocus
              style={{
                alignSelf: 'center',
                font: 'inherit',
                fontSize: 17,
                fontWeight: 800,
                padding: '12px 28px',
                borderRadius: 999,
                border: 'none',
                background: BRAND.navy,
                color: '#FFFFFF',
                cursor: pending ? 'not-allowed' : 'pointer',
                opacity: pending ? 0.6 : 1,
              }}
            >
              {pending ? 'Starting…' : `Start Round ${round} ›`}
            </button>
            <span style={{ fontSize: 12, color: BRAND.inkSubtle }}>No picks until you start the round. Read the order out first.</span>
          </>
        ) : (
          <span role="status" style={{ alignSelf: 'center', display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: BRAND.inkMuted }}>
            <span aria-hidden style={{ width: 9, height: 9, borderRadius: '50%', background: '#16A34A', boxShadow: '0 0 0 4px rgba(22,163,74,.2)' }} />
            Waiting for the commissioner to start Round {round}
          </span>
        )}
      </div>
    </div>
  );
}

const backdrop: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(18, 22, 28, 0.55)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  zIndex: 70,
};

const card: React.CSSProperties = {
  background: BRAND.surface,
  borderRadius: 18,
  width: 'min(560px, 100%)',
  maxHeight: 'calc(100vh - 32px)',
  overflowY: 'auto',
  boxSizing: 'border-box',
  padding: '28px 32px',
  boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  textAlign: 'center',
  color: BRAND.ink,
};
