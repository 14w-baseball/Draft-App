import { Team, Player } from '../types';

/**
 * Calculates the cumulative score for a team up to a specific round.
 * If round is 0, it calculates based ONLY on pre-draft picks assigned before the draft started.
 */
export function getTeamCumulativeScoreUpTo(
  teamId: string, 
  pickedPlayerIds: Record<string, string>, 
  players: Player[],
  upToRound: number
): number {
  return Object.entries(pickedPlayerIds)
    .filter(([key, pid]) => {
      const [r, tid] = key.split('-');
      const roundNum = parseInt(r);
      // If upToRound is 0, we are looking at the pre-draft state (all confirmed picks)
      if (upToRound === 0) return tid === teamId;
      // Otherwise, look at picks in previous rounds
      return tid === teamId && roundNum <= upToRound;
    })
    .map(([, pid]) => players.find(p => p.id === pid))
    .filter(Boolean)
    .reduce((acc, p) => acc + ((p as Player).overall || 0), 0);
}

/**
 * Determines the pick order for a specific round based on cumulative scores.
 */
export function determineRoundOrder(
  round: number, 
  teams: Team[], 
  pickedPlayerIds: Record<string, string>, 
  players: Player[]
): string[] {
  const teamScoring = teams.map(team => ({
    id: team.id,
    // For Round 1, use pre-draft scores. For others, use cumulative scores of previous rounds.
    score: getTeamCumulativeScoreUpTo(team.id, pickedPlayerIds, players, round - 1)
  }));

  // Sort ascending: lowest score picks first
  teamScoring.sort((a, b) => a.score - b.score);

  const order: string[] = [];
  let currentScore: number | null = null;
  let currentGroup: string[] = [];

  for (const t of teamScoring) {
    if (currentScore === null || t.score === currentScore) {
      currentGroup.push(t.id);
      currentScore = t.score;
    } else {
      order.push(currentGroup.join('='));
      currentGroup = [t.id];
      currentScore = t.score;
    }
  }
  
  if (currentGroup.length > 0) {
    order.push(currentGroup.join('='));
  }

  return order;
}

/**
 * finds the next available turn, skipping teams that already have a player in that round slot.
 */
export function getNextTurn(
  state: { 
    pickedPlayerIds: Record<string, string>; 
    currentRound: number; 
    currentTurnIndex: number; 
    turnOrder: string[] 
  }, 
  teams: Team[], 
  players: Player[],
  maxRounds: number = 10
): { 
  round: number; 
  teamId: string; 
  turnIndex: number;
  isTied?: boolean;
  tiedTeamIds?: string[];
  turnOrder: string[];
} | null {
  let { currentRound, currentTurnIndex, turnOrder, pickedPlayerIds } = state;

  while (currentRound <= maxRounds) {
    // If we finished the current round's order, move to next round
    if (currentTurnIndex >= turnOrder.length) {
      currentRound++;
      if (currentRound > maxRounds) return null;
      
      // Recalculate order for the new round based on cumulative rankings
      turnOrder = determineRoundOrder(currentRound, teams, pickedPlayerIds, players);
      currentTurnIndex = 0;
    }

    const rawTeamId = turnOrder[currentTurnIndex];
    if (!rawTeamId) {
      currentTurnIndex++;
      continue;
    }

    const isTied = rawTeamId ? rawTeamId.includes('=') : false;
    const tiedTeamIds = isTied ? rawTeamId.split('=') : undefined;
    
    // Safety check: if rawTeamId is missing or tied group is empty
    if (!rawTeamId || (isTied && (!tiedTeamIds || tiedTeamIds.length === 0))) {
      currentTurnIndex++;
      continue;
    }

    const teamId = isTied ? (tiedTeamIds ? tiedTeamIds[0] : rawTeamId) : rawTeamId;

    const pickKey = `${currentRound}-${teamId}`;

    // CHECK: Does this team already have a player in this round?
    // If it's a tied group, we don't skip since we need to flip a coin anyway.
    if (!isTied && pickedPlayerIds[pickKey]) {
      // SKIP: Move to next index in order
      currentTurnIndex++;
      continue;
    }

    // FOUND: This team needs to pick
    return {
      round: currentRound,
      teamId,
      turnIndex: currentTurnIndex,
      isTied,
      tiedTeamIds,
      turnOrder
    };
  }

  return null;
}

export function getTeamCumulativeScore(teamId: string, pickedPlayerIds: Record<string, string>, players: Player[], rounds: number): number {
  return getTeamCumulativeScoreUpTo(teamId, pickedPlayerIds, players, rounds);
}
