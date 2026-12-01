import { motion } from 'motion/react';
import { Info, AlertCircle } from 'lucide-react';
import { ProcessedPlayer as Player } from '../services/sheetsService';
import { ThemeConfig } from '../constants/themes';

function StatGroup({ label, key1, val1, key2, val2, colorTheme = "blue" }: { label: string, key1: string, val1: number, key2: string, val2: number, colorTheme?: "blue" | "emerald" | "amber" | "purple" }) {
  const colorMap = {
    blue: { text: "text-blue-500", bg: "bg-blue-500/80" },
    emerald: { text: "text-emerald-500", bg: "bg-emerald-500/80" },
    amber: { text: "text-amber-500", bg: "bg-amber-500/80" },
    purple: { text: "text-purple-500", bg: "bg-purple-500/80" },
  };

  const { text } = colorMap[colorTheme];

  return (
    <div className="space-y-1.5">
      <div className={`text-[10px] font-black ${text} uppercase tracking-widest border-b border-slate-100 pb-1 mb-1`}>{label}</div>
      <div className="flex justify-between items-center bg-slate-50 p-2 rounded-md">
         <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest min-w-[70px]">{key1}</span>
         <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden mx-3">
            <div className="h-full bg-slate-400 rounded-full" style={{ width: `${(val1/5)*100}%` }} />
         </div>
         <span className="text-[11px] font-normal text-slate-700 w-4 text-right">{val1}</span>
      </div>
      <div className="flex justify-between items-center bg-slate-50 p-2 rounded-md">
         <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest min-w-[70px]">{key2}</span>
         <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden mx-3">
            <div className="h-full bg-slate-400 rounded-full" style={{ width: `${(val2/5)*100}%` }} />
         </div>
         <span className="text-[11px] font-normal text-slate-700 w-4 text-right">{val2}</span>
      </div>
    </div>
  );
}

interface PlayerModalProps {
  selectedPlayer: Player;
  setSelectedPlayer: (player: Player | null) => void;
  players: Player[];
  t: ThemeConfig;
}

export function PlayerModal({ selectedPlayer, setSelectedPlayer, players, t }: PlayerModalProps) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={() => setSelectedPlayer(null)}
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
      />
      <motion.div
        layoutId={`player-${selectedPlayer.id}`}
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className={`w-full max-w-lg ${t.playerCardBg} rounded-xl shadow-2xl border ${t.playerCardBorder} z-[101] flex flex-col max-h-[95vh]`}
      >
        {/* Modal Header */}
        <div className={`p-6 border-b ${t.id === 'night' ? 'border-slate-800' : 'border-slate-100'} flex justify-between items-start`}>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className={`text-[10px] font-black uppercase tracking-[0.2em] ${t.id === 'night' ? 'text-blue-400' : 'text-blue-600'}`}>
                Rank #{players.findIndex(p => p.id === selectedPlayer.id) + 1} • Projected R{selectedPlayer.projectedRound}
              </span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-widest ${selectedPlayer.availability && selectedPlayer.availability.toLowerCase() !== 'none' && selectedPlayer.availability.trim() !== '' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'}`}>
                {selectedPlayer.availability && selectedPlayer.availability.toLowerCase() !== 'none' && selectedPlayer.availability.trim() !== '' ? selectedPlayer.availability.toUpperCase() : 'AVAILABLE'}
              </span>
            </div>
            <h2 className={`text-2xl font-[1000] uppercase tracking-tight ${t.id === 'night' ? 'text-white' : 'text-slate-900'}`}>{selectedPlayer.name}</h2>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none mb-1">Overall</div>
            <div className={`text-3xl font-[1000] tracking-tighter ${t.id === 'night' ? 'text-blue-400' : 'text-blue-600'}`}>{selectedPlayer.overall.toFixed(2)}</div>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto custom-scrollbar flex-1">
          <div className="grid grid-cols-2 gap-6 mb-8">
            <div className="space-y-4">
              <StatGroup label="Hitting" key1="Power" val1={selectedPlayer.powerH} key2="Contact" val2={selectedPlayer.contactH} colorTheme="blue" />
              <StatGroup label="Fielding" key1="Infield" val1={selectedPlayer.infieldF} key2="Outfield" val2={selectedPlayer.outfieldF} colorTheme="emerald" />
              <StatGroup label="Throwing" key1="Accuracy" val1={selectedPlayer.accuracyT} key2="Power" val2={selectedPlayer.powerT} colorTheme="amber" />
              <StatGroup label="Baserunning" key1="Speed" val1={selectedPlayer.speedB} key2="Aggressiveness" val2={selectedPlayer.aggrB} colorTheme="purple" />
            </div>
            <div className="space-y-4">
              <div className="p-3 bg-slate-50/50 rounded-lg border border-slate-100">
                <div className="text-[10px] font-black text-rose-500 uppercase tracking-widest mb-1">Pitching Status</div>
                <div className="text-sm font-bold text-slate-800">{selectedPlayer.pitcherStatus}</div>
                {(selectedPlayer.speedP > 0 || selectedPlayer.strikesP > 0 || selectedPlayer.pitcherStatus.toLowerCase().includes('yes') || selectedPlayer.pitcherStatus.toLowerCase().includes('pitch')) && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-500">SPEED: {selectedPlayer.speedP || '—'}</span>
                    <span className="text-slate-300">•</span>
                    <span className="text-[10px] font-bold text-slate-500">STRIKES: {selectedPlayer.strikesP || '—'}</span>
                  </div>
                )}
              </div>
              <div className="p-3 bg-slate-50/50 rounded-lg border border-slate-100">
                <div className="text-[10px] font-black text-cyan-500 uppercase tracking-widest mb-1">Catching Status</div>
                <div className="text-sm font-bold text-slate-600">
                  {selectedPlayer.isCatcher === 'Yes' ? 'Catcher' : 'Not a catcher'}
                </div>
              </div>
              <div className="p-3 bg-slate-50/50 rounded-lg border border-slate-100 flex justify-between gap-2 overflow-hidden">
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1 truncate">Awareness</div>
                  <div className="text-sm font-bold text-slate-600 truncate">{selectedPlayer.awareness}</div>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[8px] font-black text-slate-500 uppercase tracking-wider mb-1 truncate">Maturity/Coachability</div>
                  <div className="text-sm font-bold text-slate-600 truncate">{selectedPlayer.maturity}</div>
                </div>
              </div>
              
              {(selectedPlayer.newToDivision || selectedPlayer.potentialFieldPosition || selectedPlayer.potentialDraftPick) && (
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg mt-4">
                   <div className="text-[10px] font-black text-indigo-400 uppercase tracking-widest mb-2 border-b border-slate-200 pb-1">Additional Projections</div>
                   <div className="flex flex-wrap gap-2">
                      {selectedPlayer.newToDivision && selectedPlayer.newToDivision.toLowerCase().includes('new to') && (
                        <span className="px-2 py-1 bg-white text-slate-600 text-[9px] font-black uppercase rounded shadow-sm border border-slate-200">New to Div (-1 OVR)</span>
                      )}
                      {selectedPlayer.potentialFieldPosition && (
                        <span className="px-2 py-1 bg-white text-slate-600 text-[9px] font-black uppercase rounded shadow-sm border border-slate-200">Pos: {selectedPlayer.potentialFieldPosition}</span>
                      )}
                      {selectedPlayer.potentialDraftPick && (
                        <span className="px-2 py-1 bg-white text-slate-600 text-[9px] font-black uppercase rounded shadow-sm border border-slate-200">{selectedPlayer.potentialDraftPick}</span>
                      )}
                   </div>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
            {selectedPlayer.notes && (
              <div>
                <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 flex items-center gap-2">
                  <Info className="w-3 h-3" /> Scouting Notes
                </h4>
                <p className="text-xs font-medium text-slate-600 leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-100">
                  {selectedPlayer.notes}
                </p>
              </div>
            )}

            {selectedPlayer.specialNeeds && (
              <div>
                <h4 className="text-[10px] font-black text-red-400 uppercase tracking-widest mb-1.5 flex items-center gap-2">
                  <AlertCircle className="w-3 h-3" /> Special Considerations
                </h4>
                <p className="text-xs font-bold text-red-700 leading-relaxed bg-red-50/50 p-3 rounded-lg border border-red-100">
                  {selectedPlayer.specialNeeds}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className={`p-4 border-t ${t.id === 'night' ? 'border-slate-800' : 'border-slate-50'} bg-slate-50/50 flex gap-3`}>
          <button 
            onClick={() => setSelectedPlayer(null)}
            className="flex-1 py-3 text-xs font-black uppercase tracking-widest text-slate-500 hover:text-slate-700 transition-colors bg-white rounded-lg border border-slate-200"
          >
            Close View
          </button>
        </div>
      </motion.div>
    </div>
  );
}
