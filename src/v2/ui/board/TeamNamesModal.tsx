import { type FormEvent, useState } from 'react';
import type { TeamColumn } from '../../state';
import { BRAND } from '../shared/theme';

export interface TeamNamesModalProps {
  columns: readonly TeamColumn[];
  existingNames: Readonly<Record<string, string>>;
  pending: boolean;
  error: string | null;
  onSave: (names: Record<string, string>) => Promise<boolean>;
  onClose: () => void;
}

/**
 * Post-draft Team Name editor (D17): sets order-neutral `teamNames` (`teamId -> displayName`)
 * without altering frozen team structure or practice days.
 */
export function TeamNamesModal({
  columns,
  existingNames,
  pending,
  error,
  onSave,
  onClose,
}: TeamNamesModalProps) {
  const [draftNames, setDraftNames] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const col of columns) {
      initial[col.team.id] = existingNames[col.team.id] ?? '';
    }
    return initial;
  });

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    const ok = await onSave(draftNames);
    if (ok) onClose();
  };

  return (
    <div
      onClick={onClose}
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
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Edit team names"
        onClick={(ev) => ev.stopPropagation()}
        onSubmit={handleSubmit}
        style={{
          width: '100%',
          maxWidth: 520,
          maxHeight: '85vh',
          background: BRAND.surface,
          borderRadius: 16,
          padding: 24,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Team names</h2>
          <span style={{ fontSize: 13, color: BRAND.inkMuted }}>
            Assign real team names for exports and coach views. Leave blank to show “Team N”.
          </span>
        </div>

        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
          {columns.map((col) => (
            <label
              key={col.team.id}
              style={{
                display: 'grid',
                gridTemplateColumns: '140px minmax(0, 1fr)',
                alignItems: 'center',
                gap: 12,
                fontSize: 13,
              }}
            >
              <span style={{ display: 'flex', flexDirection: 'column' }}>
                <strong style={{ color: BRAND.ink }}>Team {col.team.slotIndex}</strong>
                <span style={{ fontSize: 12, color: BRAND.coachBlue }}>{col.coachLastNames || '—'}</span>
              </span>
              <input
                type="text"
                aria-label={`Team ${col.team.slotIndex} name`}
                placeholder={`Team ${col.team.slotIndex}`}
                value={draftNames[col.team.id] ?? ''}
                onChange={(ev) =>
                  setDraftNames((prev) => ({ ...prev, [col.team.id]: ev.target.value }))
                }
                style={{
                  font: 'inherit',
                  fontSize: 14,
                  height: 40,
                  padding: '0 12px',
                  border: `1.5px solid ${BRAND.borderStrong}`,
                  borderRadius: 8,
                }}
              />
            </label>
          ))}
        </div>

        {error && (
          <span role="alert" style={{ fontSize: 13, color: BRAND.warnRed }}>
            {error}
          </span>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            style={{
              font: 'inherit',
              fontSize: 14,
              fontWeight: 600,
              minHeight: 42,
              padding: '0 16px',
              borderRadius: 10,
              border: `1.5px solid ${BRAND.borderStrong}`,
              background: BRAND.surface,
              color: BRAND.ink,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={pending}
            style={{
              font: 'inherit',
              fontSize: 14,
              fontWeight: 700,
              minHeight: 42,
              padding: '0 18px',
              borderRadius: 10,
              border: 'none',
              background: BRAND.navy,
              color: '#FFFFFF',
              cursor: pending ? 'not-allowed' : 'pointer',
              opacity: pending ? 0.65 : 1,
            }}
          >
            {pending ? 'Saving…' : 'Save team names'}
          </button>
        </div>
      </form>
    </div>
  );
}
