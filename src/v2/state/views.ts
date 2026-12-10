/**
 * Pure builders that turn stored division data into what the hooks return. Shared by the
 * mock backend and the Firestore stores so both produce identical screens.
 */
import {
  coachesCanSuggest,
  deriveDraft,
  DIVISION_LABELS,
  DivisionConfig,
  DivisionId,
  DivisionMember,
  divisionDocId,
  divisionStage,
  LivePick,
  Player,
  PreDraftPick,
  RoundSuggestion,
  teamDisplayName,
  Team,
} from '../core';
import type {
  AuthStatus,
  DivisionCard,
  RoleChoice,
  TeamColumn,
  UseAuthResult,
  UseDraftResult,
  UseLeagueHQResult,
  Viewer,
} from './contracts';

/** Snapshot parts of each hook result (no commands or per-command status). */
export type AuthSnapshot = Omit<UseAuthResult, 'signInWithGoogle' | 'sendEmailLink' | 'cancelEmailLink' | 'confirmEmailLink' | 'chooseRole' | 'switchRole' | 'signOut' | 'command'>;
export type DraftSnapshot = Omit<UseDraftResult, 'commands' | 'status'>;
export type LeagueSnapshot = Omit<UseLeagueHQResult, 'commands' | 'status'>;

/** Stored data for one division as a viewer can read it. */
export interface DivisionView {
  config: DivisionConfig;
  players: readonly Player[];
  preDraft: readonly PreDraftPick[];
  picks: readonly LivePick[];
  members: readonly DivisionMember[];
  suggestions: readonly RoundSuggestion[];
}

export function buildColumns(config: DivisionConfig): TeamColumn[] {
  return [...config.teams]
    .sort((a, b) => a.slotIndex - b.slotIndex)
    .map((team) => ({
      team,
      displayName: teamDisplayName(config, team),
      coachLastNames: team.coaches.map((c) => c.lastName).join('/'),
      practiceDay: team.practiceDay,
    }));
}

/** "Team 1 · Subramanian/Jones" on the coach's role card. */
export function teamLabel(config: Pick<DivisionConfig, 'teamNames'>, team: Team): string {
  const coaches = team.coaches.map((c) => c.lastName).join('/');
  return coaches ? `${teamDisplayName(config, team)} · ${coaches}` : teamDisplayName(config, team);
}

export function makeViewer(
  email: string,
  isSuperAdmin: boolean,
  member: Pick<DivisionMember, 'roles' | 'teamId'> | undefined,
): Viewer {
  const isCommissioner = !!member?.roles.includes('commissioner');
  const isCoach = !!member?.roles.includes('coach');
  return {
    email,
    isSuperAdmin,
    isCommissioner,
    isCoach,
    teamId: isCoach ? member?.teamId ?? null : null,
    canManage: isSuperAdmin || isCommissioner,
  };
}

/** The viewer for one division from the sign-in role choices (Firestore hooks). */
export function viewerFromChoices(email: string, choices: readonly RoleChoice[], divisionId: string): Viewer {
  const mine = choices.filter((c) => c.divisionId === divisionId);
  const roles = mine.map((c) => c.role).filter((r): r is DivisionMember['roles'][number] => r !== 'super_admin');
  return makeViewer(
    email,
    choices.some((c) => c.role === 'super_admin'),
    mine.length ? { roles, teamId: mine.find((c) => c.role === 'coach')?.teamId } : undefined,
  );
}

export function emptyDraftView(viewer: Viewer, extra: Partial<DraftSnapshot> = {}): DraftSnapshot {
  return {
    loading: false,
    error: null,
    config: null,
    derived: null,
    stage: null,
    columns: [],
    viewer,
    members: [],
    roundSuggestions: [],
    canSuggest: false,
    backup: null,
    offline: false,
    hasPendingWrites: false,
    ...extra,
  };
}

/** Everything a division screen shows, derived from stored data. */
export function buildDraftView(
  d: DivisionView,
  viewer: Viewer,
  now: number,
  flags: { offline: boolean; hasPendingWrites: boolean },
): DraftSnapshot {
  const members = viewer.canManage ? [...d.members] : [];
  const derived = deriveDraft(d.config, [...d.players], [...d.preDraft], [...d.picks]);
  const roundSuggestions = viewer.canManage ? [...d.suggestions] : d.suggestions.filter((s) => s.coachEmail === viewer.email);
  return {
    ...emptyDraftView(viewer, flags),
    config: d.config,
    derived,
    stage: divisionStage(d.config, now, { pool: derived.pool, hasLivePicks: d.picks.length > 0 }),
    columns: buildColumns(d.config),
    members,
    roundSuggestions,
    canSuggest: viewer.isCoach && coachesCanSuggest(d.config, now, d.picks.length > 0),
    backup: {
      config: d.config,
      players: [...d.players],
      preDraft: [...d.preDraft],
      picks: [...d.picks],
      members,
      suggestions: roundSuggestions,
    },
  };
}

/** One League HQ card. `d` is undefined when the division doesn't exist this season. */
export function buildDivisionCard(
  season: string,
  division: DivisionId,
  d: Pick<DivisionView, 'config' | 'players' | 'members' | 'suggestions'> & Partial<Pick<DivisionView, 'preDraft' | 'picks'>> | undefined,
  now: number,
): DivisionCard {
  const card: DivisionCard = {
    divisionId: divisionDocId(season, division),
    division,
    divisionLabel: DIVISION_LABELS[division],
    exists: !!d,
    stage: null,
    draftAt: null,
    coachLockAt: null,
    coachLockedEarly: false,
    rosterSize: 0,
    teamCount: 0,
    topOpenItem: null,
    commissioners: [],
  };
  if (!d) return card;
  const derived = deriveDraft(d.config, [...d.players], [...(d.preDraft ?? [])], [...(d.picks ?? [])]);
  const unscored = derived.pool.filter((p) => p.rawOverall === null).length;
  const noPitching = derived.pool.filter((p) => p.needsPitchingEval).length;
  const openSuggestions = d.suggestions.filter((s) => s.status === 'open').length;
  const topOpenItem =
    derived.integrityIssues[0] ??
    (unscored ? `${unscored} player${unscored === 1 ? '' : 's'} missing scores` : null) ??
    (noPitching ? `${noPitching} player${noPitching === 1 ? ' needs' : 's need'} pitching scores` : null) ??
    (openSuggestions ? `${openSuggestions} coach suggestion${openSuggestions === 1 ? '' : 's'} waiting` : null);
  return {
    ...card,
    stage: divisionStage(d.config, now, { pool: derived.pool, hasLivePicks: (d.picks ?? []).length > 0 }),
    draftAt: d.config.draftAt ?? null,
    coachLockAt: d.config.coachLockAt ?? null,
    coachLockedEarly: d.config.coachLockedEarly === true,
    rosterSize: derived.pool.length,
    teamCount: d.config.teams.length,
    topOpenItem,
    commissioners: d.members
      .filter((m) => m.roles.includes('commissioner'))
      .map((m) => ({ name: m.name, email: m.email, signedIn: typeof m.signedInAt === 'number' })),
  };
}

/**
 * D24 routing: one choice goes straight in, more than one asks every time. A chosen role
 * that no longer exists (role removed, season switched) is dropped.
 */
export function resolveAuth(input: {
  signedIn: boolean;
  emailLinkSentTo: string | null;
  /** A sign-in link is open on this device but its email is unknown. */
  needsEmailConfirm?: boolean;
  choices: readonly RoleChoice[];
  activeChoice: RoleChoice | null;
}): { status: AuthStatus; active: RoleChoice | null } {
  const { signedIn, emailLinkSentTo, choices, activeChoice } = input;
  const chosen = activeChoice
    ? choices.find((c) => c.role === activeChoice.role && c.divisionId === activeChoice.divisionId) ?? null
    : null;
  const active = chosen ?? (choices.length === 1 ? choices[0] : null);
  if (!signedIn) {
    if (input.needsEmailConfirm) return { status: 'confirm_email', active: null };
    return { status: emailLinkSentTo ? 'email_link_sent' : 'signed_out', active: null };
  }
  if (choices.length === 0) return { status: 'not_set_up', active: null };
  return { status: active ? 'ready' : 'choose_role', active };
}
