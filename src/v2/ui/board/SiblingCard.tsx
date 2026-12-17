import { BRAND } from '../shared/theme';

export interface SiblingCardSibling {
  name: string;
  /** Full-pool rank (1 = first). */
  rank: number;
  round: number;
}

export interface SiblingCardProps {
  /** The player just drafted. */
  triggerName: string;
  siblings: readonly SiblingCardSibling[];
  /** Coach label of the team that drafted them. */
  teamLabel: string;
  /** Commissioner: Draft to team. Omit for coaches, who wait. */
  onDraft?: () => void;
  /** Commissioner: undo the pick that brought up this card. */
  onUndo?: () => void;
  pending?: boolean;
  error?: string | null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const joinNames = (names: readonly string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * Sibling card (M): right after a pick whose player has siblings, every screen shows where the
 * siblings go. The commissioner presses Draft to <team>; no other pick until then.
 */
export function SiblingCard({ triggerName, siblings, teamLabel, onDraft, onUndo, pending = false, error }: SiblingCardProps) {
  const who = joinNames(siblings.map((s) => firstName(s.name)));
  const trigger = firstName(triggerName);
  const team = <span style={{ textTransform: 'uppercase', fontWeight: 700 }}>{teamLabel}</span>;
  return (
    <div style={backdrop}>
      <div role="dialog" aria-modal="true" aria-label="Sibling" style={card}>
        <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.12em', color: '#C2410C' }}>
          SIBLING{siblings.length > 1 ? 'S' : ''}
        </span>
        <span style={{ fontSize: 24, fontWeight: 800, color: BRAND.navy, lineHeight: 1.2 }}>
          {joinNames(siblings.map((s) => s.name))} go{siblings.length > 1 ? '' : 'es'} with {trigger}
        </span>
        <ul aria-label="Siblings to draft" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {siblings.map((s, i) => (
            <li
              key={`${s.name}-${i}`}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                border: '1.5px solid #FDBA74',
                background: '#FFF7ED',
                borderRadius: 12,
                padding: '12px 16px',
              }}
            >
              <span style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: 18, fontWeight: 700, color: BRAND.ink, textTransform: 'uppercase' }}>{s.name}</span>
                <span style={{ fontSize: 13, color: BRAND.inkMuted }}>
                  {trigger}&rsquo;s sibling · ranked #{s.rank}
                </span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', textAlign: 'right' }}>
                <span style={{ fontSize: 12, color: BRAND.inkMuted }}>goes in</span>
                <span style={{ fontSize: 22, fontWeight: 800, color: BRAND.navy }}>Round {s.round}</span>
              </span>
            </li>
          ))}
        </ul>
        <span style={{ fontSize: 14, color: BRAND.inkMuted, lineHeight: 1.5 }}>
          {siblings.map((s, i) => (
            <span key={`${s.name}-${i}`} style={{ display: 'block' }}>
              {firstName(s.name)} takes {team}&rsquo;s Round {s.round} pick. {team} sits Round {s.round} out.
            </span>
          ))}
        </span>
        {error && (
          <span role="alert" style={{ fontSize: 13, fontWeight: 600, color: BRAND.warnRed }}>
            {error}
          </span>
        )}
        {onDraft ? (
          <>
            <button type="button" disabled={pending} onClick={onDraft} autoFocus style={draftButton(pending)}>
              {pending ? 'Drafting…' : `Draft ${who} to ${teamLabel.toUpperCase()} ›`}
            </button>
            <span style={{ fontSize: 12.5, color: BRAND.inkSubtle, textAlign: 'center' }}>
              This card stays until {who} {siblings.length > 1 ? 'are' : 'is'} drafted.{' '}
              {onUndo && (
                <button type="button" disabled={pending} onClick={onUndo} style={linkButton}>
                  Undo last pick
                </button>
              )}{' '}
              takes {trigger} off too.
            </span>
          </>
        ) : (
          <span role="status" style={{ alignSelf: 'center', display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: BRAND.inkMuted }}>
            <span aria-hidden style={{ width: 9, height: 9, borderRadius: '50%', background: '#16A34A', boxShadow: '0 0 0 4px rgba(22,163,74,.2)' }} />
            Waiting for the commissioner to draft {who}
          </span>
        )}
      </div>
    </div>
  );
}

const draftButton = (pending: boolean): React.CSSProperties => ({
  font: 'inherit',
  fontSize: 17,
  fontWeight: 700,
  padding: '13px 20px',
  borderRadius: 999,
  border: 'none',
  background: BRAND.navy,
  color: '#FFFFFF',
  cursor: pending ? 'not-allowed' : 'pointer',
  opacity: pending ? 0.6 : 1,
});

const linkButton: React.CSSProperties = {
  font: 'inherit',
  fontSize: 'inherit',
  padding: 0,
  border: 'none',
  background: 'none',
  color: BRAND.navy,
  textDecoration: 'underline',
  cursor: 'pointer',
};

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
  borderRadius: 16,
  width: 'min(520px, 100%)',
  maxHeight: 'calc(100vh - 32px)',
  overflowY: 'auto',
  boxSizing: 'border-box',
  padding: '28px 32px',
  boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
  textAlign: 'left',
  color: BRAND.ink,
};
