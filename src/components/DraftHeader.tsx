import { LayoutGrid, RefreshCcw } from 'lucide-react';
import { Team } from '../types';

interface DraftHeaderProps {
  phase: string;
  currentTurn: { round: number; teamId: string } | null;
  teams: Team[];
  isSyncing: boolean;
  division: string;
  setDivision: (val: string) => void;
}

export function DraftHeader({
  phase,
  currentTurn,
  teams,
  isSyncing,
  division,
  setDivision
}: DraftHeaderProps) {
  return (
    <div className="px-4 py-2 border-b flex justify-between items-center bg-slate-50/50 shrink-0">
      <div className="flex items-center gap-2">
        <LayoutGrid className="w-3.5 h-3.5 text-slate-400" />
        <h2 className="text-[10px] font-black text-slate-800 uppercase tracking-widest flex items-center gap-2">
          Draft Board
          {phase === 'drafting' && currentTurn && <span className="text-[8px] bg-red-100 text-red-600 px-2 py-0.5 rounded-full animate-pulse shadow-sm">Up Next: {teams.find(t => t.id === currentTurn.teamId)?.name}</span>}
          {isSyncing && <span className="text-[8px] bg-blue-100 text-blue-600 px-2 py-0.5 rounded-full animate-pulse flex items-center gap-1.5"><RefreshCcw className="w-2.5 h-2.5 animate-spin" /> Syncing freshest data...</span>}
        </h2>
      </div>
      <div className="flex gap-2 text-[9px] font-bold uppercase text-slate-400">
        <select 
          className="bg-transparent outline-none border-none cursor-pointer hover:text-blue-600 transition-colors"
          value={division}
          onChange={(e) => setDivision(e.target.value)}
        >
          <option value="aa">AA Division</option>
          <option value="aaa">AAA Division</option>
          <option value="majors">Majors Division</option>
          <option value="pony">Pony Division</option>
        </select>
      </div>
    </div>
  );
}
