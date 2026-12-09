import { AlertTriangle } from 'lucide-react';
import { BRAND } from './theme';

export interface IntegrityBannerProps {
  issues: readonly string[];
  canManage: boolean;
}

/**
 * Surfaces any `derived.integrityIssues` clearly. Picks are blocked by `core/deriveDraft`
 * until the commissioner undoes the bad pick or resolves the data issue.
 */
export function IntegrityBanner({ issues, canManage }: IntegrityBannerProps) {
  if (issues.length === 0) return null;

  return (
    <div
      role="alert"
      style={{
        background: BRAND.warnRedBg,
        border: `1.5px solid ${BRAND.warnRedBright}`,
        borderRadius: 12,
        padding: '12px 16px',
        color: '#991B1B',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
      }}
    >
      <AlertTriangle size={20} style={{ flexShrink: 0, marginTop: 2, color: BRAND.warnRedBright }} aria-hidden="true" />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
        <strong style={{ fontSize: 14, color: BRAND.warnRed }}>
          Draft integrity issue — live picks are paused
        </strong>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {issues.map((issue, idx) => (
            <li key={idx}>{issue}</li>
          ))}
        </ul>
        <span style={{ color: '#7F1D1D', fontSize: 12 }}>
          {canManage
            ? 'Undo the last pick or return to Review to resolve this issue before drafting continues.'
            : 'Waiting for your division commissioner to resolve this issue.'}
        </span>
      </div>
    </div>
  );
}
