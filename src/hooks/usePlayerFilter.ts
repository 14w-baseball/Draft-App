import { useMemo } from 'react';
import { ProcessedPlayer as Player } from '../services/sheetsService';

interface UsePlayerFilterProps {
  pickedPlayerIds: Record<string, string>;
  searchTerm: string;
  players: Player[];
  rounds: number;
}

export function usePlayerFilter({ pickedPlayerIds, searchTerm, players, rounds }: UsePlayerFilterProps) {
  const availablePlayers = useMemo(() => {
    const pickedIds = Object.values(pickedPlayerIds);
    let filtered = players.filter(p => !pickedIds.includes(p.id));

    // Sort by normalized score first
    const sorted = [...filtered].sort((a, b) => b.normalizedScore - a.normalizedScore);
    
    // Recalculate projected rounds based on current round count (divisor)
    const withLiveRounds = sorted.map((p, idx) => ({
      ...p,
      projectedRound: Math.floor(idx / (rounds || 1)) + 1
    }));

    // Re-apply filters on the calculated list
    let result = withLiveRounds;
    if (searchTerm) {
      const term = searchTerm.toLowerCase().trim();
      const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      
      // ... search logic ...
      if (term === 'cat' || term === 'catcher') {
        result = result.filter(p => p.isCatcher.toLowerCase().includes('yes'));
      } else if (term === 'pitch' || term === 'pitcher') {
        result = result.filter(p => p.pitcherStatus.toLowerCase().includes('pitch'));
      } else if (term.startsWith('avail ') || term.startsWith('free ')) {
        const day = term.replace('avail ', '').replace('free ', '').trim();
        if (days.includes(day)) {
          result = result.filter(p => !p.availability.toLowerCase().includes(day));
        } else {
          result = result.filter(p => !p.availability || p.availability.toLowerCase() === 'none');
        }
      } else if (days.includes(term)) {
        result = result.filter(p => !p.availability.toLowerCase().includes(term));
      } else if (term.includes('=')) {
        const [key, val] = term.split('=').map(s => s.trim());
        result = result.filter(p => {
          if (key === 'cat') return p.isCatcher.toLowerCase().includes(val);
          if (key === 'pitch') return p.pitcherStatus.toLowerCase().includes(val);
          const property = (p as any)[key];
          return property !== undefined && String(property).toLowerCase().includes(val);
        });
      } else {
        result = result.filter(p => p.name.toLowerCase().includes(term));
      }
    }

    return result;
  }, [pickedPlayerIds, searchTerm, players, rounds]);

  return availablePlayers;
}
