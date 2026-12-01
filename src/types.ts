export interface Player {
  id: string;
  name: string;
  availability: string;
  powerH: number;
  contactH: number;
  infieldF: number;
  outfieldF: number;
  accuracyT: number;
  powerT: number;
  speedB: number;
  aggrB: number;
  pitcherStatus: string;
  speedP: number;
  strikesP: number;
  isCatcher: string;
  awareness: string;
  maturity: string;
  overall: number;
  normalizedScore: number;
  projectedRound: number;
  notes: string;
  specialNeeds: string;
  newToDivision: string;
  potentialFieldPosition: string;
  potentialDraftPick: string;
}

export interface Team {
  id: string;
  name: string;
  owner: string;
  coachEmails?: string[];
  practiceDay?: string;
}

export type AppTheme = 'classic' | 'emerald' | 'night' | 'vintage';

export interface Season {
  id: string; // e.g., "2026_SPRING"
  year: number;
  type: 'SPRING' | 'FALL';
  status: 'planning' | 'live' | 'completed';
  isActive: boolean;
}

export interface DivisionConfig {
  id: string; // AA, AAA, MAJORS, PONY
  teamsCount: number;
  rosterMax: number;
  commishName: string;
  commishEmail: string;
  playersSheetUrl?: string;
  teamsSheetUrl?: string;
}

export interface DivisionAdmin {
  name: string;
  email: string;
}

export type DraftPhase = 'setup' | 'commissioner_review' | 'coach_review' | 'drafting' | 'complete';

