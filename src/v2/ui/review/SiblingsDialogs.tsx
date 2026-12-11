import { useMemo, useState } from 'react';
import type { Player, SiblingCandidate } from '../../core';
import { S5_BRAND } from '../s5Tokens';

/**
 * Check siblings (M): one card per family the app found. Tick the kids who are siblings and
 * press Link; unticked kids on the card are remembered as not related. Not related hides the
 * whole card for good. Same parent email starts ticked; same last name starts unticked, so the
 * commissioner confirms each kid.
 */
export function SiblingCheckDialog({
  candidates,
  playerById,
  pending,
  onLink,
  onNotRelated,
  onClose,
}: {
  candidates: readonly SiblingCandidate[];
  playerById: ReadonlyMap<string, Player>;
  pending: boolean;
  onLink: (linkIds: string[], notIds: string[]) => void;
  onNotRelated: (ids: string[]) => void;
  onClose: () => void;
}) {
  // Kids whose box was flipped from the card's default.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const toggle = (cardKey: string, id: string) =>
    setFlipped((prev) => {
      const next = new Set(prev);
      const k = `${cardKey}:${id}`;
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <div onClick={onClose} style={backdrop}>
      <div role="dialog" aria-modal="true" aria-label="Check siblings" onClick={(ev) => ev.stopPropagation()} style={panel}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <span style={{ fontSize: 18, fontWeight: 700 }}>Check siblings</span>
          <button type="button" onClick={onClose} style={linkBtn}>
            Close
          </button>
        </div>
        <span style={{ fontSize: 13, color: S5_BRAND.inkMuted }}>
          These kids may be siblings. Tick the ones who are and press <strong>Link</strong>; kids left unticked won’t be
          suggested with them again. <strong>Not related</strong> hides a card for good.
        </span>
        {candidates.length === 0 ? (
          <span role="status" style={{ fontSize: 13, color: S5_BRAND.okGreen, fontWeight: 600 }}>
            ✓ Nothing left to check.
          </span>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto', minHeight: 0 }}>
            {candidates.map((c) => {
              const strong = c.reason === 'parent_email';
              const isTicked = (id: string) => flipped.has(`${c.key}:${id}`) !== strong;
              const ticked = c.playerIds.filter(isTicked);
              const notTicked = c.playerIds.filter((id) => !isTicked(id));
              return (
                <div
                  key={c.key}
                  role="group"
                  aria-label={c.playerIds.map((id) => playerById.get(id)?.name ?? id).join(', ')}
                  style={{
                    border: `1px solid ${strong ? '#A7F3D0' : S5_BRAND.border}`,
                    background: strong ? S5_BRAND.okBg : S5_BRAND.surface,
                    borderRadius: 10,
                    padding: '10px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.3, color: strong ? S5_BRAND.okGreen : S5_BRAND.inkMuted }}>
                    {strong ? 'SAME PARENT EMAIL' : 'SAME LAST NAME'}
                  </span>
                  {c.playerIds.map((id) => {
                    const p = playerById.get(id);
                    const linked = p?.siblingGroupId
                      ? c.playerIds.filter((o) => o !== id && playerById.get(o)?.siblingGroupId === p.siblingGroupId)
                      : [];
                    return (
                      <label key={id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                        <input
                          type="checkbox"
                          checked={isTicked(id)}
                          onChange={() => toggle(c.key, id)}
                          disabled={pending}
                        />
                        <span style={{ fontWeight: 600 }}>{p?.name ?? id}</span>
                        <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>
                          {p?.scoreSource ?? ''}
                          {linked.length > 0 && ` · already linked to ${linked.map((o) => playerById.get(o)?.name ?? o).join(', ')}`}
                        </span>
                      </label>
                    );
                  })}
                  <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                    <button
                      type="button"
                      disabled={pending || ticked.length < 2}
                      onClick={() => onLink(ticked, notTicked)}
                      style={{ ...primaryBtn, opacity: pending || ticked.length < 2 ? 0.5 : 1 }}
                    >
                      {ticked.length < 2 ? 'Tick 2 or more to link' : `Link ${ticked.length} as siblings`}
                    </button>
                    <button type="button" disabled={pending} onClick={() => onNotRelated(c.playerIds)} style={secondaryBtn}>
                      Not related
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** + Link siblings (M): for kids the app didn't find. Search, tick two or more, Link. */
export function LinkSiblingsDialog({
  players,
  pending,
  onLink,
  onClose,
}: {
  players: readonly Player[];
  pending: boolean;
  onLink: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const query = q.trim().toLowerCase();
  const matches = query
    ? players.filter((p) => !picked.includes(p.id) && p.name.toLowerCase().includes(query)).slice(0, 8)
    : [];

  return (
    <div onClick={onClose} style={backdrop}>
      <div role="dialog" aria-modal="true" aria-label="Link siblings" onClick={(ev) => ev.stopPropagation()} style={{ ...panel, width: 'min(480px, 100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <span style={{ fontSize: 18, fontWeight: 700 }}>Link siblings</span>
          <button type="button" onClick={onClose} style={linkBtn}>
            Close
          </button>
        </div>
        <span style={{ fontSize: 13, color: S5_BRAND.inkMuted }}>Find each sibling by name and add them. Two or more.</span>
        {picked.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {picked.map((id) => (
              <span key={id} style={chip}>
                {byId.get(id)?.name ?? id}
                <button
                  type="button"
                  aria-label={`Remove ${byId.get(id)?.name ?? id}`}
                  onClick={() => setPicked((prev) => prev.filter((x) => x !== id))}
                  style={{ ...linkBtn, padding: 0, minHeight: 0, fontSize: 13 }}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        <input
          type="search"
          aria-label="Find a player"
          placeholder="Type a name…"
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
          autoFocus
          style={{ font: 'inherit', fontSize: 14, height: 38, padding: '0 12px', borderRadius: 8, border: `1.5px solid ${S5_BRAND.borderStrong}` }}
        />
        {matches.length > 0 && (
          <div role="listbox" aria-label="Matching players" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {matches.map((p) => (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  setPicked((prev) => [...prev, p.id]);
                  setQ('');
                }}
                style={{ ...linkBtn, textAlign: 'left', fontWeight: 500, color: S5_BRAND.ink }}
              >
                + {p.name}
              </button>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            disabled={pending || picked.length < 2}
            onClick={() => onLink(picked)}
            style={{ ...primaryBtn, height: 38, opacity: pending || picked.length < 2 ? 0.5 : 1 }}
          >
            Link {picked.length || ''} as siblings
          </button>
        </div>
      </div>
    </div>
  );
}

const backdrop: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(18, 22, 28, 0.45)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 16,
  zIndex: 50,
};

const panel: React.CSSProperties = {
  background: S5_BRAND.surface,
  borderRadius: 14,
  padding: '16px 18px',
  width: 'min(560px, 100%)',
  maxHeight: 'calc(100vh - 32px)',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  boxShadow: '0 20px 50px rgba(0,0,0,0.25)',
  color: S5_BRAND.ink,
};

const primaryBtn: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 700,
  height: 32,
  padding: '0 12px',
  borderRadius: 8,
  border: 'none',
  background: S5_BRAND.navy,
  color: '#FFFFFF',
  cursor: 'pointer',
};

const secondaryBtn: React.CSSProperties = {
  ...primaryBtn,
  fontWeight: 600,
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
};

const linkBtn: React.CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  fontWeight: 600,
  minHeight: 32,
  padding: '0 6px',
  border: 'none',
  background: 'transparent',
  color: S5_BRAND.navyDark,
  cursor: 'pointer',
};

const chip: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  fontSize: 13,
  fontWeight: 600,
  padding: '4px 10px',
  borderRadius: 999,
  background: S5_BRAND.siblingBg,
  color: S5_BRAND.siblingFg,
};
