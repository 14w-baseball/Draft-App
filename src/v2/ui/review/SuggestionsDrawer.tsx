import { useMemo, useState, type FormEvent } from 'react';
import type { RoundSuggestion, RoundSuggestionStatus, ScoredPlayer } from '../../core';
import { S5_BRAND } from '../s5Tokens';

// ---------------------------------------------------------------------------
// Coach 2-tap Suggest Round modal (D20)
// ---------------------------------------------------------------------------

export interface SuggestRoundModalProps {
  player: ScoredPlayer;
  rounds: number;
  pending: boolean;
  error: string | null;
  onSubmit(suggestedRound: number, note?: string): Promise<boolean>;
  onClose(): void;
}

export function SuggestRoundModal({
  player,
  rounds,
  pending,
  error,
  onSubmit,
  onClose,
}: SuggestRoundModalProps) {
  const defaultRound = Math.max(1, Math.min(rounds, player.fullPoolProjectedRound));
  const [selectedRound, setSelectedRound] = useState(defaultRound);
  const [note, setNote] = useState('');

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault();
    const ok = await onSubmit(selectedRound, note.trim() || undefined);
    if (ok) onClose();
  }

  return (
    <div style={backdropStyle}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Suggest round for ${player.name}`}
        onSubmit={(ev) => void handleSubmit(ev)}
        style={modalStyle}
      >
        <div style={{ padding: '16px 20px', borderBottom: `1px solid ${S5_BRAND.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Suggest round · {player.name}</h2>
            <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>
              Currently projected Round {player.fullPoolProjectedRound}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label="Close suggest modal" style={closeBtnStyle}>
            ✕
          </button>
        </div>

        <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && (
            <div role="alert" style={errorBoxStyle}>
              {error}
            </div>
          )}

          <div>
            <span style={{ display: 'block', fontSize: 12, fontWeight: 700, color: S5_BRAND.inkMuted, marginBottom: 8 }}>
              Tap suggested round (R{player.fullPoolProjectedRound} → R{selectedRound})
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => {
                const active = r === selectedRound;
                return (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedRound(r)}
                    style={{
                      font: 'inherit',
                      fontSize: 13,
                      fontWeight: 700,
                      minWidth: 44,
                      height: 36,
                      borderRadius: 8,
                      border: `1.5px solid ${active ? S5_BRAND.navy : S5_BRAND.borderStrong}`,
                      background: active ? S5_BRAND.navy : S5_BRAND.surface,
                      color: active ? '#FFFFFF' : S5_BRAND.ink,
                      cursor: 'pointer',
                    }}
                  >
                    R{r}
                  </button>
                );
              })}
            </div>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: S5_BRAND.inkMuted }}>
            Note for commissioner (optional, max 500 chars)
            <textarea
              rows={3}
              maxLength={500}
              placeholder="e.g. Pitched strongly in fall ball; great arm."
              value={note}
              onChange={(ev) => setNote(ev.target.value)}
              style={{
                font: 'inherit',
                fontSize: 13,
                padding: '8px 10px',
                border: `1.5px solid ${S5_BRAND.borderStrong}`,
                borderRadius: 8,
                color: S5_BRAND.ink,
              }}
            />
          </label>
        </div>

        <div style={{ padding: '12px 20px', borderTop: `1px solid ${S5_BRAND.border}`, background: S5_BRAND.surfaceMuted, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={secondaryBtnStyle}>
            Cancel
          </button>
          <button type="submit" disabled={pending} style={primaryBtnStyle}>
            {pending ? 'Sending…' : `Suggest R${selectedRound}`}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Commissioner Most-Flagged Inbox (D20)
// ---------------------------------------------------------------------------

export interface MostFlaggedInboxProps {
  suggestions: readonly RoundSuggestion[];
  poolById: ReadonlyMap<string, ScoredPlayer>;
  canEdit: boolean;
  pending: boolean;
  onMovePlayerToRound(playerId: string, targetRound: number, reason: string): Promise<void>;
  onResolve(id: string, status: Exclude<RoundSuggestionStatus, 'open'>): Promise<void>;
}

export function MostFlaggedInbox({
  suggestions,
  poolById,
  canEdit,
  pending,
  onMovePlayerToRound,
  onResolve,
}: MostFlaggedInboxProps) {
  const grouped = useMemo(() => {
    const byPlayer = new Map<string, RoundSuggestion[]>();
    for (const s of suggestions) {
      if (s.status !== 'open') continue;
      const list = byPlayer.get(s.playerId) ?? [];
      list.push(s);
      byPlayer.set(s.playerId, list);
    }
    return [...byPlayer.entries()]
      .map(([playerId, items]) => ({
        playerId,
        player: poolById.get(playerId),
        items: [...items].sort((a, b) => b.at - a.at),
      }))
      .sort((a, b) => b.items.length - a.items.length);
  }, [suggestions, poolById]);

  if (grouped.length === 0) {
    return (
      <div style={inboxShellStyle}>
        <strong style={{ fontSize: 14 }}>Most-Flagged Inbox</strong>
        <span style={{ fontSize: 13, color: S5_BRAND.inkMuted }}>No open coach suggestions to review.</span>
      </div>
    );
  }

  return (
    <section aria-label="Most-Flagged Inbox" style={inboxShellStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 15 }}>Most-Flagged Inbox</strong>
        <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>
          Sorted by most coach flags · commissioner decides each suggestion
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {grouped.map(({ playerId, player, items }) => (
          <div
            key={playerId}
            style={{
              background: S5_BRAND.surface,
              border: `1px solid ${S5_BRAND.border}`,
              borderRadius: 10,
              padding: '10px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>
                {player?.name ?? playerId}{' '}
                {player && (
                  <span style={{ fontSize: 12, fontWeight: 600, color: S5_BRAND.inkMuted }}>
                    (Currently R{player.fullPoolProjectedRound} · #{player.fullPoolRank + 1})
                  </span>
                )}
              </span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: S5_BRAND.warnAmberPillBg,
                  color: S5_BRAND.warnOrangeDark,
                }}
              >
                {items.length} {items.length === 1 ? 'flag' : 'flags'}
              </span>
            </div>

            {items.map((s) => (
              <div
                key={s.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                  paddingTop: 6,
                  borderTop: `1px solid ${S5_BRAND.rowDivider}`,
                  fontSize: 13,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span>
                    <strong>Suggested R{s.suggestedRound}</strong> · <span style={{ color: S5_BRAND.inkMuted }}>{s.coachEmail}</span>
                  </span>
                  {s.note && <span style={{ color: S5_BRAND.inkMuted }}>“{s.note}”</span>}
                </div>
                {canEdit && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    {player && player.fullPoolProjectedRound !== s.suggestedRound && (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() =>
                          void onMovePlayerToRound(
                            playerId,
                            s.suggestedRound,
                            `Coach suggestion (${s.coachEmail})`,
                          )
                        }
                        style={{
                          font: 'inherit',
                          fontSize: 12,
                          fontWeight: 700,
                          height: 30,
                          padding: '0 10px',
                          borderRadius: 8,
                          border: `1px solid ${S5_BRAND.coachBlueBorder}`,
                          background: S5_BRAND.coachBlueBg,
                          color: S5_BRAND.coachBlue,
                          cursor: 'pointer',
                        }}
                      >
                        Move to R{s.suggestedRound}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void onResolve(s.id, 'resolved')}
                      style={{
                        font: 'inherit',
                        fontSize: 12,
                        fontWeight: 700,
                        height: 30,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: 'none',
                        background: S5_BRAND.navy,
                        color: '#FFFFFF',
                        cursor: 'pointer',
                      }}
                    >
                      Resolve
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void onResolve(s.id, 'dismissed')}
                      style={{
                        font: 'inherit',
                        fontSize: 12,
                        fontWeight: 600,
                        height: 30,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: `1px solid ${S5_BRAND.borderStrong}`,
                        background: S5_BRAND.surface,
                        color: S5_BRAND.inkMuted,
                        cursor: 'pointer',
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

const backdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(15, 23, 42, 0.45)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  zIndex: 50,
};

const modalStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: 460,
  background: S5_BRAND.surface,
  borderRadius: 14,
  boxShadow: '0 24px 60px rgba(15, 23, 42, 0.25)',
  overflow: 'hidden',
};

const inboxShellStyle: React.CSSProperties = {
  background: S5_BRAND.navySoft,
  border: `1px solid ${S5_BRAND.navyBorder}`,
  borderRadius: 12,
  padding: '12px 16px',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const primaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 700,
  height: 38,
  padding: '0 16px',
  borderRadius: 8,
  border: 'none',
  background: S5_BRAND.navy,
  color: '#FFFFFF',
  cursor: 'pointer',
};

const secondaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  height: 38,
  padding: '0 14px',
  borderRadius: 8,
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  cursor: 'pointer',
};

const closeBtnStyle: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  fontSize: 16,
  color: S5_BRAND.inkMuted,
  cursor: 'pointer',
};

const errorBoxStyle: React.CSSProperties = {
  background: S5_BRAND.warnRedBg,
  border: `1px solid ${S5_BRAND.warnRedBorder}`,
  color: S5_BRAND.warnRed,
  borderRadius: 8,
  padding: '8px 12px',
  fontSize: 13,
  fontWeight: 600,
};
