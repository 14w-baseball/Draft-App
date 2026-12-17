import { makeSlotKey, type BoardEntry, type DayOfWeek } from '../../core';
import { BRAND } from '../shared/theme';

export interface RoundStageProps {
  round: number;
  /** Teams picking live in this round, in 1-based pick order. */
  currentRoundOrder: readonly string[];
  /** Teams still to pick in this round, starting with the team on the clock. */
  upcomingTeamIds: readonly string[];
  /** Teams holding a coach's kid or sibling in this round (they sit it out). */
  sittingOutTeamIds: readonly string[];
  board: Readonly<Record<string, BoardEntry>>;
  playerNameById: ReadonlyMap<string, string>;
  /** Coach last names, e.g. "Okafor/Reyes". */
  teamLabel: (teamId: string) => string;
  practiceDay: (teamId: string) => DayOfWeek | null;
  /** A coach's own team: tagged YOU (M). */
  youTeamId?: string | null;
}

const DAY_NAMES: Record<DayOfWeek, string> = {
  MON: 'Monday',
  TUE: 'Tuesday',
  WED: 'Wednesday',
  THU: 'Thursday',
  FRI: 'Friday',
  SAT: 'Saturday',
  SUN: 'Sunday',
};

const GREEN = '#16A34A';
const LINE = 'rgba(14, 17, 22, 0.08)';

const pad2 = (n: number) => String(n).padStart(2, '0');
/** "Okafor/Reyes" → "Okafor / Reyes" for the big on-the-clock line (M). */
const spacedSlash = (s: string) => s.split('/').map((p) => p.trim()).join(' / ');

/**
 * Live round screen (M, `docs/mocks/source/RoundScreen.html`): while a round is being picked it
 * takes the grid's place. A numbered diamond track on top (picked = navy, on the clock = pulsing
 * green), the team on the clock with On deck and In the hole cards under it, then the round's
 * picks in two columns (number · team · player).
 */
export function RoundStage({
  round,
  currentRoundOrder,
  upcomingTeamIds,
  sittingOutTeamIds,
  board,
  playerNameById,
  teamLabel,
  practiceDay,
  youTeamId = null,
}: RoundStageProps) {
  const n = currentRoundOrder.length;
  const picked = Math.max(0, n - upcomingTeamIds.length);
  const onClockId = upcomingTeamIds[0] ?? null;
  const onClockDay = onClockId ? practiceDay(onClockId) : null;
  const isYou = onClockId !== null && onClockId === youTeamId;
  const pct = (i: number) => (n < 2 ? 50 : (i / (n - 1)) * 100);
  const rowsPerColumn = Math.ceil(n / 2);
  const nextUp = [
    { teamId: upcomingTeamIds[1], label: 'On deck', deck: true },
    { teamId: upcomingTeamIds[2], label: 'In the hole', deck: false },
  ].filter((x): x is { teamId: string; label: string; deck: boolean } => x.teamId !== undefined);

  const playerIn = (teamId: string) => {
    const entry = board[makeSlotKey(round, teamId)];
    return entry ? (playerNameById.get(entry.playerId) ?? '') : '';
  };

  const youTag = (teamId: string) =>
    teamId === youTeamId ? (
      <span data-you="true" style={youTagStyle}>
        YOU
      </span>
    ) : null;

  return (
    <section
      aria-label={`Round ${round} picks`}
      data-testid="round-stage"
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}
    >
      <style>{STAGE_KEYFRAMES}</style>

      {/* Numbered diamond track: picked = navy, on the clock = pulsing green (M). */}
      <div
        role="list"
        aria-label={`Round ${round} pick track`}
        style={{ position: 'relative', height: 38, flex: '0 0 38px', margin: '0 20px' }}
      >
        <span aria-hidden style={{ position: 'absolute', left: 0, right: 0, top: '50%', height: 2, marginTop: -1, background: LINE, borderRadius: 2 }} />
        <span
          aria-hidden
          data-track-fill="true"
          style={{ position: 'absolute', left: 0, top: '50%', height: 2, marginTop: -1, width: `${pct(picked)}%`, background: BRAND.navy, borderRadius: 2 }}
        />
        {currentRoundOrder.map((teamId, i) => {
          const state = i < picked ? 'done' : i === picked ? 'now' : 'next';
          return (
            <span
              key={teamId}
              role="listitem"
              aria-label={`Pick ${i + 1}${state === 'now' ? ', on the clock' : state === 'done' ? ', picked' : ''}`}
              data-diamond={state}
              style={{ position: 'absolute', top: '50%', left: `${pct(i)}%`, width: 30, height: 30, margin: '-15px 0 0 -15px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <span
                aria-hidden
                data-diamond-shape={state}
                style={{
                  position: 'absolute',
                  inset: 4,
                  transform: 'rotate(45deg)',
                  borderRadius: 3,
                  background: state === 'done' ? BRAND.navy : state === 'now' ? GREEN : BRAND.pageBg,
                  border: `1.5px solid ${state === 'done' ? BRAND.navy : state === 'now' ? GREEN : BRAND.inkSubtle}`,
                }}
              />
              <span style={{ position: 'relative', fontSize: 10.5, fontWeight: 700, letterSpacing: '-0.02em', color: state === 'next' ? BRAND.inkSubtle : '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>
                {i + 1}
              </span>
            </span>
          );
        })}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', width: '100%', maxWidth: 1080, margin: '0 auto', padding: '0 12px', boxSizing: 'border-box' }}>
        {/* The team on the clock, with the list right under it (M). */}
        <div
          key={`${round}-${picked}`}
          data-stage-hero="true"
          style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', padding: 'clamp(10px, 2.4vh, 28px) 0 0 46px' }}
        >
          {onClockId && (
            <>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: GREEN }}>
                <span aria-hidden style={{ width: 7, height: 7, borderRadius: '50%', background: GREEN, display: 'inline-block' }} />
                On the clock
                {isYou && <span style={{ color: BRAND.navy, fontWeight: 700 }}>· You</span>}
                <span style={{ color: BRAND.inkSubtle, fontWeight: 500, letterSpacing: '0.04em' }}>
                  · Round {round} · Pick {picked + 1} of {n}
                </span>
              </span>
              <span
                role="heading"
                aria-level={2}
                style={{ fontSize: 'clamp(34px, 5.6vh, 52px)', fontWeight: 700, letterSpacing: '-0.035em', lineHeight: 1.05, marginTop: 6, color: BRAND.ink }}
              >
                {spacedSlash(teamLabel(onClockId))}
              </span>
              {onClockDay && (
                <span style={{ fontSize: 'clamp(14px, 2vh, 17px)', fontWeight: 500, color: BRAND.inkMuted, marginTop: 4 }}>
                  {DAY_NAMES[onClockDay]} Practice
                </span>
              )}
            </>
          )}
        </div>

        {/* On deck and In the hole as cards under the team on the clock, so they are ready (M). */}
        {nextUp.length > 0 && (
          <div
            data-stage-next="true"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, margin: 'clamp(12px, 2.4vh, 24px) 0 clamp(14px, 3vh, 30px) 46px', maxWidth: 760 }}
          >
            {nextUp.map(({ teamId, label, deck }) => {
              const day = practiceDay(teamId);
              return (
                <div
                  key={label}
                  role="group"
                  aria-label={label}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '96px minmax(0, 1fr)',
                    alignItems: 'center',
                    gap: 12,
                    padding: '10px 14px',
                    background: BRAND.surface,
                    border: `1px solid ${LINE}`,
                    borderLeft: `4px solid ${deck ? BRAND.navy : '#94A3B8'}`,
                    borderRadius: 12,
                  }}
                >
                  <span style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: deck ? BRAND.navy : '#64748B' }}>
                    {label}
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: deck ? 'clamp(17px, 2.6vh, 22px)' : 'clamp(15px, 2.3vh, 19px)', fontWeight: deck ? 650 : 600, letterSpacing: '-0.02em', lineHeight: 1.15, color: BRAND.ink }}>
                      {spacedSlash(teamLabel(teamId))}
                      {youTag(teamId)}
                    </span>
                    {day && <span style={{ display: 'block', fontSize: 13, color: BRAND.inkMuted, marginTop: 2 }}>{DAY_NAMES[day]} Practice</span>}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* The round's picks in two columns: number · team · player (M). No practice days here. */}
        <ol
          aria-label={`Round ${round} pick order`}
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            flex: '0 0 auto',
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
            gridTemplateRows: `repeat(${rowsPerColumn}, auto)`,
            gridAutoFlow: 'column',
            columnGap: 40,
            borderBottom: `1px solid ${LINE}`,
          }}
        >
          {currentRoundOrder.map((teamId, j) => {
            const isDone = j < picked;
            const isCur = j === picked;
            const d = j - picked;
            const meta = isCur ? 'On the clock' : '';
            const fade = isDone || isCur || teamId === youTeamId ? 1 : d === 1 ? 0.8 : d === 2 ? 0.6 : d === 3 ? 0.45 : 0.3;
            return (
              <li
                key={teamId}
                data-pick-row={isDone ? 'done' : isCur ? 'now' : 'next'}
                style={{
                  position: 'relative',
                  display: 'grid',
                  gridTemplateColumns: '34px minmax(0, 1fr) minmax(0, 1fr) auto',
                  columnGap: 12,
                  alignItems: 'center',
                  minHeight: 'clamp(40px, 6.4vh, 58px)',
                  borderTop: `1px solid ${LINE}`,
                  opacity: fade,
                  ...(isCur ? { background: 'rgba(22, 163, 74, 0.10)', borderRadius: 10, margin: '0 -10px', padding: '0 10px' } : {}),
                }}
              >
                <span style={{ fontSize: 13, color: isCur ? GREEN : BRAND.inkSubtle, fontWeight: isCur ? 600 : 400, fontVariantNumeric: 'tabular-nums' }}>
                  {pad2(j + 1)}
                </span>
                <span style={{ fontSize: 13, fontWeight: isDone ? 600 : 500, letterSpacing: '0.03em', textTransform: 'uppercase', color: isDone ? BRAND.inkMuted : BRAND.ink, lineHeight: 1.2, overflowWrap: 'break-word' }}>
                  {teamLabel(teamId).split('/').map((part, k, all) => (
                    <span key={k}>
                      {part}
                      {k < all.length - 1 && (
                        <>
                          /<wbr />
                        </>
                      )}
                    </span>
                  ))}
                  {youTag(teamId)}
                </span>
                <span style={{ fontSize: 15, fontWeight: 600, letterSpacing: '-0.01em', color: BRAND.ink, lineHeight: 1.2 }}>
                  {isDone ? playerIn(teamId) : ''}
                </span>
                <span style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: isCur ? GREEN : BRAND.inkMuted, whiteSpace: 'nowrap' }}>
                  {meta}
                </span>
              </li>
            );
          })}
        </ol>

        {sittingOutTeamIds.length > 0 && (
          <p style={{ margin: '12px 0 0 46px', fontSize: 12.5, color: BRAND.inkSubtle }}>
            {sittingOutTeamIds
              .map((id) => {
                const name = playerIn(id);
                const team = teamLabel(id).toUpperCase();
                return name ? `${name} (${team})` : team;
              })
              .reduce<string>((acc, s, i) => (i === 0 ? `Sitting out · ${s}` : `${acc} · ${s}`), '')}
          </p>
        )}
      </div>
    </section>
  );
}

const youTagStyle = {
  display: 'inline-block',
  marginLeft: 8,
  padding: '1px 7px',
  borderRadius: 999,
  background: BRAND.navy,
  color: '#FFFFFF',
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: '0.04em',
  verticalAlign: 1,
} as const;

/** The on-the-clock diamond pulses and the hero rises in on each pick; both still for reduced motion (M). */
const STAGE_KEYFRAMES = `@keyframes stageDiamondPulse{0%{box-shadow:0 0 0 0 rgba(22,163,74,.55)}70%{box-shadow:0 0 0 9px rgba(22,163,74,0)}100%{box-shadow:0 0 0 0 rgba(22,163,74,0)}}
[data-diamond-shape="now"]{animation:stageDiamondPulse 1.6s ease-in-out infinite}
@keyframes stageRise{from{opacity:0;transform:translateY(12px);filter:blur(6px)}to{opacity:1;transform:none;filter:none}}
[data-stage-hero="true"]{animation:stageRise .5s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion: reduce){[data-diamond-shape="now"],[data-stage-hero="true"]{animation:none}}`;
