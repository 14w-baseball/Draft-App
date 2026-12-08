/**
 * Synthetic AAA division for screen work and tests. Every name and email is made up;
 * never put real player or family data here (SPEC §1.3).
 */
import {
  ALL_DAYS,
  computeCoachLockAt,
  DayOfWeek,
  DivisionConfig,
  DivisionMember,
  LivePick,
  Player,
  PreDraftPick,
  RoundSuggestion,
  StoredDraftPhase,
  Team,
  divisionDocId,
  makeSlotKey,
  seasonId,
} from '../../core';

export const MOCK_SUPER_ADMIN = 'league.admin@example.com';
/** Commissioner who also coaches Team 1 (multi-role, D16). */
export const MOCK_COMMISSIONER = 'pat.commissioner@example.com';
/** Coach of Team 3 only. */
export const MOCK_COACH = 'sam.coach@example.com';
/** Signed in but not a member anywhere ("You're not set up yet"). */
export const MOCK_STRANGER = 'nobody@example.com';

export const MOCK_SEASON_ID = seasonId(2027, 'SPRING');
export const MOCK_AAA_ID = divisionDocId(MOCK_SEASON_ID, 'aaa');

const FIRST = ['Alex', 'Jordan', 'Casey', 'Riley', 'Morgan', 'Taylor', 'Jamie', 'Avery', 'Quinn', 'Rowan', 'Emerson', 'Finley', 'Harper', 'Kai', 'Logan', 'Micah', 'Noah', 'Parker', 'Reese', 'Sawyer'];
const LAST = ['Abbott', 'Baker', 'Castillo', 'Dunn', 'Ellis', 'Fischer', 'Garcia', 'Hughes', 'Ibarra', 'Jensen', 'Kowalski', 'Lindqvist', 'Moreno', 'Nakamura', 'Okafor', 'Patel', 'Quintero', 'Rossi', 'Sato', 'Turner', 'Underwood', 'Vance', 'Weber', 'Xu'];
const COACH_LAST = ['Subramanian', 'Jones', 'Okafor', 'Reyes', 'Kim', 'Novak', 'Walsh', 'Haddad', 'Lindgren', 'Brooks', 'Mendez', 'Park', 'Carver', 'Doyle'];
const PRACTICE: DayOfWeek[] = ['MON', 'TUE', 'WED', 'THU', 'MON', 'TUE', 'WED', 'THU', 'SAT', 'SAT', 'SUN', 'FRI'];

/** Small seeded PRNG (mulberry32) so fixtures are identical on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MockDivisionData {
  config: DivisionConfig;
  players: Player[];
  preDraft: PreDraftPick[];
  picks: LivePick[];
  members: DivisionMember[];
  suggestions: RoundSuggestion[];
}

export interface AaaFixtureOptions {
  phase?: StoredDraftPhase;
  coachesCanView?: boolean;
  teamCount?: number;
  rounds?: number;
  /** "Now" used for the draft date; the draft is 3 days after it. */
  now?: number;
  /** Leave a few players unscored or missing pitching (to see the Review warnings). */
  withOpenItems?: boolean;
}

const pad = (n: number) => String(n).padStart(3, '0');

/** A full synthetic AAA division: 12 teams, 10 rounds, 120 players, siblings, coach's kids. */
export function buildAaaFixture(options: AaaFixtureOptions = {}): MockDivisionData {
  const {
    phase = 'review',
    coachesCanView = true,
    teamCount = 12,
    rounds = 10,
    now = Date.UTC(2027, 2, 1, 17, 0),
    withOpenItems = false,
  } = options;
  const rand = rng(2027);
  const rating = (bias: number) => Math.min(5, Math.max(1, Math.round(1 + rand() * 3 + bias)));

  const teams: Team[] = Array.from({ length: teamCount }, (_, i) => {
    const coaches = [
      { firstName: 'Coach', lastName: COACH_LAST[(2 * i) % COACH_LAST.length], email: `coach${i + 1}a@example.com` },
    ];
    if (i % 2 === 0) {
      coaches.push({ firstName: 'Coach', lastName: COACH_LAST[(2 * i + 1) % COACH_LAST.length], email: `coach${i + 1}b@example.com` });
    }
    return { id: `team-${i + 1}`, slotIndex: i + 1, practiceDay: PRACTICE[i % PRACTICE.length], coaches };
  });
  // Named mock accounts: the commissioner coaches Team 1, the coach coaches Team 3.
  teams[0].coaches[0] = { firstName: 'Pat', lastName: 'Subramanian', email: MOCK_COMMISSIONER };
  if (teams[2]) teams[2].coaches[0] = { firstName: 'Sam', lastName: 'Okafor', email: MOCK_COACH };

  const players: Player[] = Array.from({ length: teamCount * rounds }, (_, i) => {
    const bias = 1 - (2 * i) / (teamCount * rounds); // spread of strong → weak
    const pitches = rand();
    const pitcherStatus = pitches < 0.55 ? 'Pitched' : pitches < 0.75 ? 'Can Pitch, But Did Not Pitch' : 'Cannot Pitch';
    const unavailable: DayOfWeek[] = rand() < 0.25 ? [ALL_DAYS[Math.floor(rand() * 7)]] : [];
    return {
      id: `p-${pad(i + 1)}`,
      name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`,
      unavailableDays: unavailable,
      availabilityRaw: unavailable.length ? `Not ${unavailable[0]}` : 'None',
      powerH: rating(bias),
      contactH: rating(bias),
      infieldF: rating(bias),
      outfieldF: rating(bias),
      accuracyT: rating(bias),
      powerT: rating(bias),
      speedB: rating(bias),
      aggrB: rating(bias),
      pitcherStatus,
      speedP: pitcherStatus === 'Cannot Pitch' ? null : rating(bias),
      strikesP: pitcherStatus === 'Cannot Pitch' ? null : rating(bias),
      isCatcher: rand() < 0.15,
      awareness: rand() < 0.5 ? 'Good' : 'Developing',
      maturity: rand() < 0.5 ? 'Good' : 'Developing',
      newToDivision: rand() < 0.2,
      potentialFieldPosition: rand() < 0.5 ? 'IF' : 'OF',
      potentialDraftPick: '',
      notes: rand() < 0.2 ? 'Strong arm; working on footwork.' : '',
      specialNeeds: i === 17 ? 'Needs extra water breaks (synthetic example).' : '',
    };
  });

  // Twins (D9): one strong, one mid-pack.
  players[20].siblingGroupId = 'fam-twins';
  players[64].siblingGroupId = 'fam-twins';
  players[64].name = `${FIRST[3]} ${players[20].name.split(' ')[1]}`;

  if (withOpenItems) {
    const blank = players[110];
    Object.assign(blank, { powerH: null, contactH: null, infieldF: null, outfieldF: null, accuracyT: null, powerT: null, speedB: null, aggrB: null, speedP: null, strikesP: null, pitcherStatus: '' });
    Object.assign(players[90], { pitcherStatus: '', speedP: null, strikesP: null });
  }

  // Coach's kids pre-drafted (Teams 1 and 2).
  const preDraft: PreDraftPick[] = [
    { slotKey: makeSlotKey(2, 'team-1'), round: 2, teamId: 'team-1', playerId: 'p-015', by: MOCK_COMMISSIONER, at: now },
    { slotKey: makeSlotKey(4, 'team-2'), round: 4, teamId: 'team-2', playerId: 'p-045', by: MOCK_COMMISSIONER, at: now },
  ].filter((p) => teams.some((t) => t.id === p.teamId) && p.round <= rounds);

  const draftAt = now + 3 * 24 * 60 * 60 * 1000;
  const config: DivisionConfig = {
    id: MOCK_AAA_ID,
    seasonYear: 2027,
    seasonType: 'SPRING',
    division: 'aaa',
    teams,
    rounds,
    phase,
    coachesCanView,
    draftAt,
    coachLockAt: computeCoachLockAt(draftAt),
    coachLockedEarly: false,
    tradesOpen: false,
    tieBreakSeed: 'mock-seed-1',
    playersFrozenAt: phase === 'drafting' ? now : null,
  };

  const members = new Map<string, DivisionMember>();
  const addRole = (email: string, name: string, role: DivisionMember['roles'][number], teamId?: string) => {
    const m = members.get(email) ?? { email, name, roles: [] };
    if (!m.roles.includes(role)) m.roles.push(role);
    if (teamId) m.teamId = teamId;
    members.set(email, m);
  };
  addRole(MOCK_COMMISSIONER, 'Pat Subramanian', 'commissioner');
  for (const team of teams) {
    for (const c of team.coaches) addRole(c.email, `${c.firstName} ${c.lastName}`, 'coach', team.id);
  }
  members.get(MOCK_COMMISSIONER)!.signedInAt = now - 60_000;

  const suggestions: RoundSuggestion[] = coachesCanView
    ? [
        { id: 's-1', playerId: 'p-030', suggestedRound: 1, note: 'Pitched well in fall ball.', coachEmail: MOCK_COACH, status: 'open', at: now - 3_600_000 },
        { id: 's-2', playerId: 'p-030', suggestedRound: 2, coachEmail: 'coach5a@example.com', status: 'open', at: now - 7_200_000 },
      ]
    : [];

  return { config, players, preDraft, picks: [], members: [...members.values()], suggestions };
}
