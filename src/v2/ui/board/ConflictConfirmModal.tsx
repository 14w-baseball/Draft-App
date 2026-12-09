import { formatDayShort, type DayOfWeek } from '../../core';
import { BRAND } from '../shared/theme';

export interface ConflictConfirmModalProps {
  playerName: string;
  conflictDay: DayOfWeek;
  teamLabel: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Practice-day conflict override confirmation matching `docs/mocks/source/DraftBoard.dc.html`.
 * Explicit confirmation logs `conflictOverride: true` on the live pick.
 */
export function ConflictConfirmModal({
  playerName,
  conflictDay,
  teamLabel,
  pending,
  onCancel,
  onConfirm,
}: ConflictConfirmModalProps) {
  const day = formatDayShort(conflictDay);
  return (
    <div
      onClick={onCancel}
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
        aria-label="Practice day conflict"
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
        <span style={{ fontSize: 18, fontWeight: 700, color: BRAND.ink }}>Practice day conflict</span>
        <span style={{ fontSize: 14, color: '#374151', lineHeight: 1.5 }}>
          <strong>{playerName}</strong> can’t play {day}s, and <strong>{teamLabel}</strong> practice on{' '}
          {day}. Draft anyway? The override is saved with your name.
        </span>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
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
              cursor: pending ? 'not-allowed' : 'pointer',
            }}
          >
            Pick someone else
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            style={{
              font: 'inherit',
              fontSize: 14,
              fontWeight: 700,
              minHeight: 44,
              padding: '0 16px',
              borderRadius: 10,
              border: 'none',
              background: BRAND.warnOrange,
              color: '#FFFFFF',
              cursor: pending ? 'not-allowed' : 'pointer',
              opacity: pending ? 0.65 : 1,
            }}
          >
            {pending ? 'Drafting…' : 'Draft anyway (logged)'}
          </button>
        </div>
      </div>
    </div>
  );
}
