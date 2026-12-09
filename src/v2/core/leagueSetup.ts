/**
 * League HQ set-up helpers shared by the Firestore repo and the mock backend. Pure.
 */
import { MAX_TEAMS, type CreateDivisionOptions } from './commands';
import type { Team } from './types';

export interface ResolvedDivisionSetup {
  teamCount: number;
  rounds: number;
  commissioner: { name: string; email: string } | null;
}

/** Validates League HQ's create-division form; returns the reason it can't be used, or the values. */
export function resolveDivisionSetup(options: CreateDivisionOptions = {}): { ok: true; value: ResolvedDivisionSetup } | { ok: false; reason: string } {
  const teamCount = options.teamCount ?? 0;
  const rounds = options.rounds ?? 10;
  if (!Number.isInteger(teamCount) || teamCount < 0 || teamCount > MAX_TEAMS || teamCount === 1) {
    return { ok: false, reason: `Teams must be a whole number from 2 to ${MAX_TEAMS}.` };
  }
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 30) {
    return { ok: false, reason: 'Rounds must be a whole number from 1 to 30.' };
  }
  const c = options.commissioner;
  const name = c?.name.trim() ?? '';
  const email = c?.email.trim().toLowerCase() ?? '';
  if (name || email) {
    if (!name) return { ok: false, reason: "Enter the commissioner's name, or leave both commissioner fields empty." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: "Enter the commissioner's email address." };
  }
  return { ok: true, value: { teamCount, rounds, commissioner: name ? { name, email } : null } };
}

/**
 * Teams 1…count with no coaches. Practice day starts on Monday, the same default the
 * Teams & coaches screen uses for a new row; the commissioner sets the real day.
 */
export function blankTeams(count: number, makeId: () => string): Team[] {
  return Array.from({ length: count }, (_, i) => ({ id: makeId(), slotIndex: i + 1, practiceDay: 'MON', coaches: [] }));
}
