import React, { useState, useMemo } from 'react';
import { Search, X, Check, AlertTriangle } from 'lucide-react';
import { Player, Team } from '../types';

interface MobilePickOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  availablePlayers: Player[];
  players: Player[];
  currentTurn: { round: number; teamId: string } | null;
  currentTeam: Team | null;
  handlePick: (playerId: string) => void;
  getPlayerConflict: (player: Player) => string | null;
}

export const MobilePickOverlay: React.FC<MobilePickOverlayProps> = ({
  isOpen,
  onClose,
  availablePlayers,
  players,
  currentTurn,
  currentTeam,
  handlePick,
  getPlayerConflict
}) => {
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState<'search' | 'confirm'>('search');
  const [selectedForPick, setSelectedForPick] = useState<Player | null>(null);

  const filteredPlayers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return availablePlayers;
    return availablePlayers.filter((p) => {
      const rank = players.findIndex(all => all.id === p.id) + 1;
      return (
        p.name.toLowerCase().includes(q) ||
        p.pitcherStatus.toLowerCase().includes(q) ||
        (p.availability && p.availability.toLowerCase().includes(q)) ||
        rank.toString() === q
      );
    });
  }, [query, availablePlayers, players]);

  if (!isOpen) return null;

  const handleSelectPlayer = (player: Player) => {
    setSelectedForPick(player);
    setStage('confirm');
  };

  const handleConfirmPick = () => {
    if (selectedForPick) {
      handlePick(selectedForPick.id);
      setSelectedForPick(null);
      setStage('search');
      onClose();
    }
  };

  const handleCancelConfirm = () => {
    setSelectedForPick(null);
    setStage('search');
  };

  return (
    <div className="fixed inset-0 bg-slate-950 z-[150] flex flex-col md:hidden animate-in fade-in slide-in-from-bottom duration-200">
      {stage === 'search' ? (
        <>
          {/* Header */}
          <div className="bg-slate-900 border-b border-slate-800 px-4 py-3 flex items-center justify-between shrink-0">
            <div>
              <h2 className="text-xs font-black uppercase text-indigo-400 tracking-wider">Commissioner Portal</h2>
              <p className="text-[10px] font-bold text-white truncate max-w-[200px]">
                Drafting for: {currentTeam?.name || 'Unknown'}
              </p>
            </div>
            <button 
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white bg-slate-800 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Search bar */}
          <div className="p-3 bg-slate-905 border-b border-slate-850 shrink-0">
            <div className="relative flex items-center">
              <Search className="absolute left-3 w-4 h-4 text-slate-500" />
              <input 
                type="text" 
                placeholder="Search player name, skill, availability..." 
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full text-xs font-semibold bg-slate-900 border border-slate-800 rounded-xl py-2.5 pl-10 pr-3 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                style={{ fontSize: '16px' }}
              />
            </div>
          </div>

          {/* Players List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2 pb-8">
            {filteredPlayers.length === 0 ? (
              <div className="text-center py-12 text-slate-500 font-bold uppercase text-[10px] tracking-widest">
                No matching prospects available
              </div>
            ) : (
              filteredPlayers.map((player) => {
                const rank = players.findIndex(p => p.id === player.id) + 1;
                const conflict = getPlayerConflict(player);

                return (
                  <div
                    key={player.id}
                    onClick={() => handleSelectPlayer(player)}
                    className={`p-3 bg-slate-900 border ${conflict ? 'border-red-500/50' : 'border-slate-800'} rounded-xl flex items-center justify-between active:scale-[0.98] transition-all cursor-pointer`}
                  >
                    <div>
                      <div className="text-[8px] font-black uppercase text-blue-400 tracking-wide mb-1">
                        #{rank} • R{player.projectedRound} • {conflict ? `Conflict (${conflict})` : 'No Contract Issues'}
                      </div>
                      <h4 className="text-xs font-extrabold text-white uppercase">{player.name}</h4>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-mono font-black text-rose-400">{player.overall.toFixed(2)}</span>
                      <div className="w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-white text-xs">
                        +
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div className="flex-1 flex flex-col justify-center items-center p-6 text-center bg-slate-950">
          <div className="w-16 h-16 bg-blue-600/10 border border-blue-500/20 rounded-2xl flex items-center justify-center mb-6">
            <Check className="w-8 h-8 text-blue-400" />
          </div>

          <h2 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-1">CONFIRM SELECTION</h2>
          <h3 className="text-xl font-black text-white uppercase mb-1">{selectedForPick?.name}</h3>
          
          <div className="bg-slate-900 rounded-xl p-4 my-6 w-full max-w-xs space-y-2 border border-slate-800">
            <div className="flex justify-between text-xs">
              <span className="text-slate-500 font-bold uppercase text-[9px] tracking-wider">Drafting Team:</span>
              <span className="text-white font-extrabold truncate max-w-[150px] uppercase">{currentTeam?.name}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-500 font-bold uppercase text-[9px] tracking-wider">Draft Round:</span>
              <span className="text-white font-extrabold font-mono">Round {currentTurn?.round}</span>
            </div>
            
            {selectedForPick && getPlayerConflict(selectedForPick) && (
              <div className="mt-3 p-2.5 bg-red-500/10 border border-red-500/20 rounded-lg flex items-center gap-2 text-left justify-center text-red-400">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="text-[9px] font-bold uppercase tracking-wider leading-relaxed">
                  Has practice conflict: {getPlayerConflict(selectedForPick)}
                </span>
              </div>
            )}
          </div>

          <div className="w-full max-w-xs space-y-3">
            <button
              onClick={handleConfirmPick}
              className="w-full py-3.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black uppercase text-[10px] tracking-widest transition-all shadow-lg shadow-blue-600/20 active:scale-95"
            >
              Confirm & Draft Player
            </button>
            <button
              onClick={handleCancelConfirm}
              className="w-full py-3.5 bg-slate-905 border border-slate-850 hover:bg-slate-800 text-slate-400 rounded-xl font-black uppercase text-[10px] tracking-widest transition-all active:scale-95"
            >
              Cancel Selection
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
