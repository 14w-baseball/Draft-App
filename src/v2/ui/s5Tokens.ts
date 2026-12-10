/**
 * Brand tokens (D25) and pure UI formatting helpers for S5 screens
 * (League HQ, Teams & Coaches Setup, Player Details & the 6-stage tracker).
 *
 * Self-contained under `src/v2/ui/` so this PR stays conflict-free with S4.
 */
import type { DivisionStageKey } from '../core';

export const S5_BRAND = {
  navy: '#1F3A68',
  navyDark: '#152A4D',
  navySoft: '#EEF3FA',
  navyBorder: '#BACAE3',
  navyStepDone: '#9DB3D8',
  redAccent: '#B22234',
  okGreen: '#166534',
  okBg: '#ECFDF5',
  warnOrange: '#B45309',
  warnOrangeDark: '#7A3A00',
  warnOrangeBg: '#FFF7ED',
  warnOrangeBorder: '#FED7AA',
  warnAmberPillBg: '#FDE7D3',
  warnRed: '#B91C1C',
  warnRedBg: '#FEF2F2',
  warnRedBorder: '#FECACA',
  coachBlue: '#1D4ED8',
  coachBlueBg: '#EFF6FF',
  coachBlueBorder: '#93C5FD',
  siblingBg: '#FCE7F3',
  siblingFg: '#831843',
  pageBg: '#F5F6F8',
  surface: '#FFFFFF',
  surfaceMuted: '#F9FAFB',
  headerRowGrey: '#E5E7EB',
  border: '#E2E5EA',
  borderStrong: '#C9CED6',
  rowDivider: '#EEF1F4',
  ink: '#12161C',
  inkMuted: '#4B5563',
  inkSubtle: '#6B7280',
} as const;

export const STAGE_BADGE_COLORS: Readonly<Record<DivisionStageKey, { bg: string; fg: string }>> = {
  teams_setup: { bg: '#F3F4F6', fg: '#374151' },
  player_setup: { bg: '#F3F4F6', fg: '#374151' },
  board_setup: { bg: '#E0EAFF', fg: '#1E3A8A' },
  open_to_coaches: { bg: '#DCE6F4', fg: '#152A4D' },
  locked_for_coaches: { bg: '#FFF7ED', fg: '#7A3A00' },
  draft: { bg: '#1F3A68', fg: '#FFFFFF' },
};

/** Formats an epoch-ms timestamp like "Sat, Mar 7 · 6:00 PM". */
export function formatDateTime(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'Not scheduled';
  const d = new Date(ms);
  const datePart = d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

/** Formats a positive duration like "2 days 4 hours", "5 hours 12 minutes", or "< 1 minute". */
export function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return 'now';
  const totalMinutes = Math.floor(remainingMs / 60_000);
  if (totalMinutes < 1) return 'under 1 minute';
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (days === 0 && minutes > 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' ');
}

/** Converts epoch ms to a `<input type="datetime-local">` value in local time. */
export function toDateTimeLocalValue(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Triggers a browser download of a text file (CSV / JSON). */
export function triggerTextDownload(filename: string, content: string, mimeType = 'text/csv;charset=utf-8'): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
