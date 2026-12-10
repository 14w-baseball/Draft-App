import { useEffect } from 'react';
import {
  classifyPitcherStatus,
  formatDayShort,
  type DayOfWeek,
  type DivisionScoringProfile,
  type Rating,
  type ScoredPlayer,
  type SiblingAutoSlotResult,
} from '../../core';
import { BRAND } from '../shared/theme';

export interface PlayerDetailsModalProps {
  player: ScoredPlayer;
  profile: DivisionScoringProfile;
  /** Practice day conflict message when the player cannot make the target team's practice day. */
  conflictText: string | null;
  /** Live auto-slot preview for siblings (computed via `resolveSiblingAutoSlots`). */
  siblingPreview: SiblingAutoSlotResult | null;
  /** Names lookup for sibling placement chips. */
  playerNameById: ReadonlyMap<string, string>;
  /** True only for commissioners/admins during an active live draft with a team on the clock. */
  canDraft: boolean;
  /** Label on the Draft CTA, e.g. `"Draft to Subramanian/Jones"`. */
  draftLabel?: string;
  draftPending?: boolean;
  onDraft?: () => void;
  /** Coaches only, while suggestions are open: opens Suggest round for this player (M). */
  onSuggest?: () => void;
  onClose: () => void;
}

function SkillRow({ label, value }: { label: string; value: Rating }) {
  const pct = typeof value === 'number' && Number.isFinite(value) ? `${Math.min(100, Math.max(0, (value / 5) * 100))}%` : '0%';
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        background: '#F8FAFC',
        borderRadius: 6,
        padding: '7px 8px',
      }}
    >
      <span
        style={{
          minWidth: 92,
          fontSize: 9,
          fontWeight: 800,
          letterSpacing: '0.1em',
          textTransform: 'uppercase',
          color: '#64748B',
        }}
      >
        {label}
      </span>
      <span style={{ flex: 1, height: 6, background: '#E2E8F0', borderRadius: 999, overflow: 'hidden' }}>
        <span style={{ display: 'block', height: '100%', width: pct, background: '#94A3B8', borderRadius: 999 }} />
      </span>
      <span style={{ width: 22, textAlign: 'right', fontSize: 11, color: '#334155' }}>
        {value === null ? '—' : value}
      </span>
    </div>
  );
}

/**
 * v1-style Player Details Modal matching `DraftBoard.dc.html` & `CoachView.dc.html` (D14, D19, D21, D22).
 * - Commissioners see Close + "Draft to {team}" (clicking a card never drafts directly).
 * - Coaches see Close only (read-only), including `specialNeeds` (D14).
 */
export function PlayerDetailsModal({
  player,
  profile,
  conflictText,
  siblingPreview,
  playerNameById,
  canDraft,
  draftLabel,
  draftPending = false,
  onDraft,
  onSuggest,
  onClose,
}: PlayerDetailsModalProps) {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const hasOut = player.unavailableDays.length > 0;
  const availLabel = hasOut ? player.unavailableDays.join('/') : 'AVAILABLE';
  const overallText = player.effectiveRating !== null ? player.effectiveRating.toFixed(2) : '—';
  const pitchKind = classifyPitcherStatus(player.pitcherStatus);
  const pitchStatusLabel = player.pitcherStatus || 'Unrated';
  const pitchSub =
    pitchKind === 'cannot'
      ? 'Pitching counts as 1'
      : `SPEED: ${player.speedP ?? '—'} • STRIKES: ${player.strikesP ?? '—'}`;

  const chips: string[] = [];
  if (player.newToDivision) chips.push(`New to Div (−${profile.newToDivisionPenalty} OVR)`);
  if (player.potentialFieldPosition) chips.push(`Pos: ${player.potentialFieldPosition}`);
  if (player.potentialDraftPick) chips.push(`Proj: ${player.potentialDraftPick}`);
  if (siblingPreview) {
    for (const placement of siblingPreview.placements) {
      const sibName = playerNameById.get(placement.playerId) ?? placement.playerId;
      chips.push(`Sibling ${sibName} → R${placement.round}`);
    }
  }

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        background: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Player details: ${player.name}`}
        onClick={(ev) => ev.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 620,
          maxHeight: '90vh',
          background: BRAND.surface,
          borderRadius: 14,
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.3)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '20px 24px',
            borderBottom: '1px solid #F1F5F9',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  letterSpacing: '0.16em',
                  textTransform: 'uppercase',
                  color: BRAND.coachBlue,
                }}
              >
                Rank #{player.fullPoolRank + 1} • Projected R{player.fullPoolProjectedRound}
              </span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  letterSpacing: '0.08em',
                  padding: '2px 8px',
                  borderRadius: 4,
                  background: hasOut ? BRAND.warnRedBg : BRAND.okBg,
                  color: hasOut ? BRAND.warnRed : BRAND.okEmerald,
                }}
              >
                {availLabel}
              </span>
            </span>
            <span
              style={{
                fontSize: 26,
                fontWeight: 900,
                textTransform: 'uppercase',
                letterSpacing: '-0.01em',
                color: '#0F172A',
              }}
            >
              {player.name}
            </span>
            {conflictText && (
              <span style={{ fontSize: 13, fontWeight: 700, color: BRAND.warnRed }}>
                ⚠ {conflictText}
              </span>
            )}
          </div>

          <div style={{ textAlign: 'right' }}>
            <div
              style={{
                fontSize: 10,
                fontWeight: 800,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                color: '#64748B',
              }}
            >
              Overall
            </div>
            <div style={{ fontSize: 32, fontWeight: 900, color: BRAND.coachBlue, letterSpacing: '-0.03em' }}>
              {overallText}
            </div>
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: '20px 24px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 24 }}>
            {/* Skill bars */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <SkillGroup label="Hitting" color={BRAND.coachBlue}>
                <SkillRow label="Power" value={player.powerH} />
                <SkillRow label="Contact" value={player.contactH} />
              </SkillGroup>
              <SkillGroup label="Fielding" color={BRAND.okEmerald}>
                <SkillRow label="Infield" value={player.infieldF} />
                <SkillRow label="Outfield" value={player.outfieldF} />
              </SkillGroup>
              <SkillGroup label="Throwing" color={BRAND.warnOrange}>
                <SkillRow label="Accuracy" value={player.accuracyT} />
                <SkillRow label="Power" value={player.powerT} />
              </SkillGroup>
              <SkillGroup label="Baserunning" color="#6D28D9">
                <SkillRow label="Speed" value={player.speedB} />
                <SkillRow label="Aggressiveness" value={player.aggrB} />
              </SkillGroup>
            </div>

            {/* Pitching / Catching / Intangibles / Projections */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {profile.hasPitching && (
                <div style={infoBoxStyle}>
                  <div style={{ ...boxLabelStyle, color: '#BE123C' }}>Pitching status</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#1E293B', marginTop: 2 }}>
                    {pitchStatusLabel}
                  </div>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#64748B', marginTop: 4 }}>{pitchSub}</div>
                </div>
              )}

              {profile.hasCatching && (
                <div style={infoBoxStyle}>
                  <div style={{ ...boxLabelStyle, color: '#0E7490' }}>Catching status</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#475569', marginTop: 2 }}>
                    {player.isCatcher ? 'Catcher' : 'Not a catcher'}
                  </div>
                </div>
              )}

              <div style={{ ...infoBoxStyle, display: 'flex', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ ...boxLabelStyle, color: '#64748B' }}>Awareness</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#475569', marginTop: 2 }}>
                    {player.awareness || '—'}
                  </div>
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ ...boxLabelStyle, color: '#64748B' }}>Maturity</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#475569', marginTop: 2 }}>
                    {player.maturity || '—'}
                  </div>
                </div>
              </div>

              {chips.length > 0 && (
                <div style={{ ...infoBoxStyle, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ ...boxLabelStyle, color: '#4F46E5' }}>Additional projections</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {chips.map((chip) => (
                      <span
                        key={chip}
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          color: '#475569',
                          background: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          borderRadius: 4,
                          padding: '3px 7px',
                        }}
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {siblingPreview && siblingPreview.warnings.length > 0 && (
            <div
              role="status"
              style={{
                background: BRAND.warnOrangeBg,
                border: '1px solid #FDE68A',
                borderRadius: 8,
                padding: '10px 12px',
                fontSize: 13,
                color: '#92400E',
              }}
            >
              <strong>Sibling note:</strong> {siblingPreview.warnings.join(' ')}
            </div>
          )}

          {player.notes && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ ...boxLabelStyle, color: '#64748B' }}>Scouting notes</span>
              <span
                style={{
                  fontSize: 13,
                  color: '#475569',
                  lineHeight: 1.5,
                  background: '#F8FAFC',
                  border: '1px solid #F1F5F9',
                  borderRadius: 8,
                  padding: '10px 12px',
                }}
              >
                {player.notes}
              </span>
            </div>
          )}

          {player.specialNeeds && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ ...boxLabelStyle, color: BRAND.warnRed }}>Special considerations</span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: '#991B1B',
                  lineHeight: 1.5,
                  background: BRAND.warnRedBg,
                  border: `1px solid ${BRAND.warnRedBorder}`,
                  borderRadius: 8,
                  padding: '10px 12px',
                }}
              >
                {player.specialNeeds}
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '14px 24px',
            borderTop: '1px solid #F1F5F9',
            background: '#F8FAFC',
            display: 'flex',
            gap: 10,
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              font: 'inherit',
              flex: 1,
              minHeight: 44,
              borderRadius: 8,
              border: '1px solid #E2E8F0',
              background: BRAND.surface,
              color: '#475569',
              fontSize: 12,
              fontWeight: 800,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
          {canDraft && onDraft && (
            <button
              type="button"
              disabled={draftPending}
              onClick={onDraft}
              style={{
                font: 'inherit',
                flex: 1,
                minHeight: 44,
                borderRadius: 8,
                border: 'none',
                background: BRAND.navy,
                color: '#FFFFFF',
                fontSize: 13,
                fontWeight: 800,
                cursor: draftPending ? 'not-allowed' : 'pointer',
                opacity: draftPending ? 0.65 : 1,
              }}
            >
              {draftPending ? 'Drafting…' : draftLabel ?? 'Draft player'}
            </button>
          )}
          {onSuggest && (
            <button
              type="button"
              onClick={onSuggest}
              style={{
                font: 'inherit',
                flex: 1,
                minHeight: 44,
                borderRadius: 8,
                border: 'none',
                background: BRAND.navy,
                color: '#FFFFFF',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Suggest round
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Helper to format conflict copy consistently for commissioner vs coach view. */
export function buildConflictText(day: DayOfWeek, ownerLabel: string, isCoachSelf: boolean): string {
  const short = formatDayShort(day);
  return isCoachSelf
    ? `Can’t play ${short} — your practice day`
    : `Can’t play ${short} — ${ownerLabel}’s practice day`;
}

function SkillGroup({
  label,
  color,
  children,
}: {
  label: string;
  color: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span
        style={{
          fontSize: 10,
          fontWeight: 900,
          letterSpacing: '0.12em',
          textTransform: 'uppercase',
          color,
          borderBottom: '1px solid #F1F5F9',
          paddingBottom: 3,
        }}
      >
        {label}
      </span>
      {children}
    </div>
  );
}

const infoBoxStyle = {
  background: '#F8FAFC',
  border: '1px solid #F1F5F9',
  borderRadius: 8,
  padding: '10px 12px',
} as const;

const boxLabelStyle = {
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: '0.12em',
  textTransform: 'uppercase',
} as const;
