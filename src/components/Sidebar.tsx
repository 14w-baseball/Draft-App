import { motion, AnimatePresence } from 'motion/react';
import { 
  Users, Search, Maximize2, Minimize2, List, LayoutGrid, Plus,
  Settings, User as UserIcon, RefreshCcw, AlertCircle
} from 'lucide-react';
import { Player, Team } from '../types';
import { ThemeConfig } from '../constants/themes';
import { abbreviateAvailability } from '../lib/utils';

interface SidebarProps {
  t: ThemeConfig;
  sidebarWidth: number;
  setSidebarWidth: (w: number) => void;
  isResizing: boolean;
  setIsResizing: (w: boolean) => void;
  viewMode: string;
  setViewMode: (mode: string) => void;
  searchTerm: string;
  setSearchTerm: (q: string) => void;
  availablePlayers: Player[];
  players: Player[];
  pickedPlayerIds: Record<string, string>;
  setPickedPlayerIds: (v: Record<string, string>) => void;
  selectedPlayer: Player | null;
  setSelectedPlayer: (p: Player | null) => void;
  phase: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isCommissioner: boolean;
  isCoach: boolean;
  rounds: number;
  activeSlot: { round: number; teamId: string } | null;
  currentTurn: { round: number; teamId: string } | null;
  turnIndex: number;
  turnOrder: string[];
  setPendingPick: (p: {playerId: string, round: number, teamId: string} | null) => void;
  setShowConflictConfirm: (b: boolean) => void;
  executePick: (id: string) => void;
  division: string;
  setShowAddPlayerModal: (b: boolean) => void;
  isSyncing: boolean;
  teams: Team[];
  getPlayerConflict: (p: Player) => string | null;
  handlePick: (playerId: string) => void;
  assignedTeam: Team | null;
  syncFromSheets?: () => void;
}

export function Sidebar({
  t,
  sidebarWidth,
  setSidebarWidth,
  isResizing,
  setIsResizing,
  viewMode,
  setViewMode,
  searchTerm,
  setSearchTerm,
  availablePlayers,
  players,
  pickedPlayerIds,
  setPickedPlayerIds,
  selectedPlayer,
  setSelectedPlayer,
  phase,
  isAdmin,
  isSuperAdmin,
  isCommissioner,
  isCoach,
  rounds,
  activeSlot,
  currentTurn,
  turnIndex,
  turnOrder,
  setPendingPick,
  setShowConflictConfirm,
  executePick,
  division,
  setShowAddPlayerModal,
  isSyncing,
  teams,
  getPlayerConflict,
  handlePick,
  assignedTeam,
  syncFromSheets
}: SidebarProps) {

  // Sidebar implementation returned in next step
  return (
        <aside 
          className={`border-r border-slate-200 flex flex-col ${t.sidebarBg} shadow-inner shrink-0 transition-colors relative`}
          style={{ width: `${sidebarWidth}px` }}
        >
          <div className={`p-0 border-b ${t.sidebarHeader}`}>
            <div className="p-3">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-[10px] font-black text-slate-800 uppercase tracking-widest flex items-center gap-1.5">
                  Available Players
                </h2>
                <div className="flex items-center gap-3">
                  <div className="flex bg-slate-100 rounded-md p-0.5 border border-slate-200">
                    <button 
                      onClick={() => setViewMode('cards')}
                      className={`p-1 rounded-sm transition-all ${viewMode === 'cards' ? 'bg-white shadow-sm text-blue-600' : 'text-slate-400 hover:text-slate-600'}`}
                      title="Card View"
                    >
                      <LayoutGrid className="w-3 h-3" />
                    </button>
                    <button 
                      onClick={() => setViewMode('sheet')}
                      className={`p-1 rounded-sm transition-all ${viewMode === 'sheet' ? 'bg-white shadow-sm text-blue-600' : 'text-slate-400 hover:text-slate-600'}`}
                      title="Sheet View"
                    >
                      <List className="w-3 h-3" />
                    </button>
                    <button 
                      onClick={() => {
                        if (sidebarWidth > window.innerWidth / 2) {
                          setSidebarWidth(288);
                          setViewMode('cards');
                        } else {
                          setSidebarWidth(window.innerWidth - 80);
                          setViewMode('sheet');
                        }
                      }}
                      className="p-1 rounded-sm transition-all text-slate-400 hover:text-slate-600 ml-0.5 border-l border-slate-200"
                      title="Toggle Full Width"
                    >
                      {sidebarWidth > window.innerWidth / 2 ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                    </button>
                  </div>

                  {Object.keys(pickedPlayerIds).length > 0 && (phase === 'setup') && isSuperAdmin && (
                    <button 
                      onClick={() => {
                        if (confirm('Clear all pre-draft assignments?')) setPickedPlayerIds({});
                      }}
                      className="text-[8px] text-red-500 hover:text-red-600 font-bold uppercase transition-colors"
                    >
                      Clear All
                    </button>
                  )}
                </div>
              </div>

              <div className="relative flex items-center mb-3">
                <Search className="absolute left-2.5 w-3.5 h-3.5 text-slate-400" />
                <input 
                  type="text" 
                  placeholder="Search name, 'pitch', or 'mon' (for available)..."
                  className={`w-full ${t.playerCardBg} border border-slate-200 rounded-md py-2 pl-8 pr-2 text-xs focus:ring-2 focus:ring-blue-500/20 outline-none transition-all shadow-sm`}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              {/* Coach Emails block removed from here */}
            </div>
          </div>

          <div className={`flex-1 p-2 space-y-1.5 custom-scrollbar flex flex-col ${viewMode === 'sheet' ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'}`}>
            <div key="pool-content" className="h-full flex flex-col flex-1 min-h-0 gap-1.5">
            {players.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full text-center px-6 py-10 shrink-0">
                <Users className="w-10 h-10 text-slate-300 mb-3 animate-pulse" />
                {phase === 'setup' ? (
                  <>
                    <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest leading-relaxed mb-4">
                      Connect Google Sheets to load prospects and start current draft phase
                    </p>
                    {isAdmin && (
                      <button 
                        onClick={() => setShowAddPlayerModal(true)}
                        className="px-4 py-2 bg-slate-900 text-white rounded-lg text-[9px] font-black uppercase tracking-widest shadow-xl active:scale-95 transition-all"
                      >
                        Add First Player Manually
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-[10px] font-black text-red-500 uppercase tracking-widest mb-1">
                      No prospects in pool
                    </p>
                    <p className="text-[9px] text-slate-400 uppercase tracking-wider leading-normal mb-4">
                      {isAdmin 
                        ? `The roster database is currently empty for the ${division.toUpperCase()} division.` 
                        : `No roster profiles have been synced yet for the ${division.toUpperCase()} division.`}
                    </p>
                    {isAdmin && syncFromSheets && (
                      <button 
                        onClick={syncFromSheets}
                        disabled={isSyncing}
                        className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-lg text-[9px] font-black uppercase tracking-widest shadow-lg active:scale-95 transition-all"
                      >
                        {isSyncing ? (
                          <>
                            <RefreshCcw className="w-3 h-3 animate-spin" />
                            Syncing...
                          </>
                        ) : (
                          <>
                            <RefreshCcw className="w-3 h-3" />
                            Sync Prospect Pool
                          </>
                        )}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            
            {viewMode === 'cards' ?
              <AnimatePresence mode="popLayout">
                {availablePlayers.map((player) => {
                  const rank = players.findIndex(p => p.id === player.id) + 1;
                  const activeConflictDay = getPlayerConflict(player);

                  return (
                    <motion.div
                      key={player.id}
                      layout
                      initial={{ opacity: 0, scale: 0.98 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className={`p-1.5 bg-white border ${activeConflictDay ? 'border-red-500 shadow-[0_0_10px_rgba(239,68,68,0.1)]' : t.playerCardBorder} rounded-md group transition-all shadow-sm relative cursor-pointer ${t.playerCardHover}`}
                      onClick={() => {
                        if (isAdmin && phase === 'drafting' && currentTurn) {
                           handlePick(player.id);
                        } else {
                          setSelectedPlayer(player);
                        }
                      }}
                    >
                      {activeConflictDay && (
                        <div className="absolute -top-1 -right-1 bg-red-600 text-white rounded-full p-0.5 shadow-lg z-20" title={`Practice Conflict: ${activeConflictDay}`}>
                           <AlertCircle className="w-2.5 h-2.5" />
                        </div>
                      )}
                      <div className="flex justify-between items-start mb-0.5">
                        <div className="min-w-0">
                          <div className={`text-[8px] font-black ${t.id === 'night' ? 'text-blue-400' : 'text-blue-600'} uppercase tracking-tight flex items-center gap-1.5 mb-0.5`}>
                            <span className={`px-1 rounded-[2px] ${player.availability && player.availability.toLowerCase() !== 'none' && player.availability.trim() !== '' ? 'bg-red-50 text-red-600 border border-red-100' : 'bg-emerald-50 text-emerald-600'}`}>
                              {player.availability && player.availability.toLowerCase() !== 'none' && player.availability.trim() !== '' 
                                ? abbreviateAvailability(player.availability) 
                                : 'NONE'}
                            </span>
                            <span>#{rank} • R{player.projectedRound}</span>
                          </div>
                          <span className={`text-[11px] font-black uppercase tracking-tight text-slate-900 leading-none block truncate flex items-center gap-1`}>
                              {player.name}
                              {player.newToDivision && player.newToDivision.toLowerCase().includes('new to') && (
                                 <span className="bg-orange-100 text-orange-700 text-[6px] px-1 py-0.5 rounded leading-none">NEW</span>
                              )}
                          </span>
                        </div>
                <div className="flex items-center gap-1 ml-1">
                          <div className={`px-0 py-0`}>
                            <span className={`text-[9px] font-black tracking-tighter ${t.id === 'night' ? 'text-blue-400' : 'text-blue-600'}`}>
                              {player.overall.toFixed(2)}
                            </span>
                          </div>
                        </div>
                      </div>
                      
                      <div className={`grid grid-cols-6 pt-0.5 mt-0.5 border-t px-2 ${t.id === 'night' ? 'border-slate-800' : 'border-slate-100'} ${t.id === 'night' ? 'text-slate-200' : 'text-slate-800'}`}>
                        <div className="flex flex-col items-center border-r border-slate-50 last:border-0 h-full">
                          <span className={`text-[6px] uppercase font-black ${t.headerSubText} leading-none mb-0.5`}>HIT</span>
                          <div className="font-sans text-[9px] font-[1000] text-center leading-none tracking-tighter">{Math.round((player.powerH + player.contactH)/2)}</div>
                        </div>
                        <div className="flex flex-col items-center border-r border-slate-50 last:border-0 h-full">
                          <span className={`text-[6px] uppercase font-black ${t.headerSubText} leading-none mb-0.5`}>Field</span>
                          <div className="font-sans text-[9px] font-[1000] text-center leading-none tracking-tighter">{Math.round((player.infieldF + player.outfieldF)/2)}</div>
                        </div>
                        <div className="flex flex-col items-center border-r border-slate-50 last:border-0 h-full">
                          <span className={`text-[6px] uppercase font-black ${t.headerSubText} leading-none mb-0.5`}>Throw</span>
                          <div className="font-sans text-[9px] font-[1000] text-center leading-none tracking-tighter">
                            {Math.round((player.accuracyT + player.powerT)/2)}
                          </div>
                        </div>
                        <div className="flex flex-col items-center border-r border-slate-50 last:border-0 h-full">
                          <span className={`text-[6px] uppercase font-black ${t.headerSubText} leading-none mb-0.5`}>Run</span>
                          <div className="font-sans text-[9px] font-[1000] text-center leading-none tracking-tighter">
                            {Math.round((player.speedB + player.aggrB)/2)}
                          </div>
                        </div>
                        <div className="flex flex-col items-center border-r border-slate-50 last:border-0 h-full">
                          <span className={`text-[6px] uppercase font-black ${t.headerSubText} leading-none mb-0.5`}>Pitch</span>
                          <div className="font-sans text-[9px] font-[1000] text-center leading-none tracking-tighter">
                            {player.speedP > 0 || player.strikesP > 0 || player.pitcherStatus.toLowerCase().includes('yes') || player.pitcherStatus.toLowerCase().includes('pitch') ? Math.round((player.speedP + player.strikesP)/2) : '—'}
                          </div>
                        </div>
                        <div className="flex flex-col items-center h-full">
                          <span className={`text-[6px] uppercase font-black ${t.headerSubText} leading-none mb-0.5`}>Catch</span>
                          <div className={`font-sans text-[8px] font-[1000] text-center leading-none tracking-tighter ${player.isCatcher === 'Yes' ? 'text-emerald-600' : (t.id === 'night' ? 'text-slate-400' : 'text-slate-800')}`}>
                            {player.isCatcher === 'Yes' ? 'YES' : 'NO'}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            :
              <div className="overflow-auto flex-1 h-full min-h-0 custom-scrollbar">
                <table className="w-full text-left border-collapse min-w-[1800px]">
                  <thead className={`sticky top-0 z-20 ${t.id === 'night' ? 'bg-slate-900 border-slate-700' : 'bg-slate-50'}`}>
                    <tr className={`border-b ${t.id === 'night' ? 'border-slate-800 bg-slate-900 text-slate-300' : 'border-slate-200 bg-slate-100/50 text-slate-500'}`}>
                      <th rowSpan={2} className={`py-2 pl-4 pr-4 text-[7pt] font-black uppercase text-slate-400 tracking-widest whitespace-nowrap sticky left-0 z-30 shadow-[2px_0_5px_-1px_rgba(0,0,0,0.1)] ${t.id === 'night' ? 'bg-[#0f172a]' : 'bg-slate-50'}`}>Player Name</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-slate-400 tracking-widest text-center whitespace-nowrap">Unavailable</th>
                      <th colSpan={2} className="py-1 px-2 text-[7pt] font-black uppercase text-blue-500 tracking-widest text-center whitespace-nowrap border-b border-slate-200">Hitting</th>
                      <th colSpan={2} className="py-1 px-2 text-[7pt] font-black uppercase text-emerald-500 tracking-widest text-center whitespace-nowrap border-b border-slate-200">Fielding</th>
                      <th colSpan={2} className="py-1 px-2 text-[7pt] font-black uppercase text-amber-500 tracking-widest text-center whitespace-nowrap border-b border-slate-200">Throwing</th>
                      <th colSpan={2} className="py-1 px-2 text-[7pt] font-black uppercase text-purple-500 tracking-widest text-center whitespace-nowrap border-b border-slate-200">Baserunning</th>
                      <th colSpan={3} className="py-1 px-2 text-[7pt] font-black uppercase text-rose-500 tracking-widest text-center whitespace-nowrap border-b border-slate-200">Pitching</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-cyan-500 tracking-widest text-center whitespace-nowrap">Catching</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-slate-400 tracking-widest text-center whitespace-nowrap">Awareness</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-slate-400 tracking-widest text-center whitespace-nowrap">Maturity</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-slate-400 tracking-widest text-center whitespace-nowrap">Field Pos</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-slate-400 tracking-widest text-center whitespace-nowrap">Proj Pick</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-orange-500 tracking-widest text-center whitespace-nowrap">New Div</th>
                      <th rowSpan={2} className="py-2 px-2 text-[7pt] font-black uppercase text-slate-600 tracking-widest text-center whitespace-nowrap">OVR</th>
                      <th rowSpan={2} className="py-2 pl-4 text-[7pt] font-black uppercase text-slate-400 tracking-widest text-left whitespace-nowrap">Notes</th>
                      <th rowSpan={2} className="py-2 pl-4 text-[7pt] font-black uppercase text-slate-400 tracking-widest text-left whitespace-nowrap">Special Needs</th>
                    </tr>
                    <tr className={`border-b ${t.id === 'night' ? 'border-slate-800 bg-slate-900 text-slate-300' : 'border-slate-200 bg-slate-100/50 text-slate-500'}`}>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-blue-500 tracking-widest text-center whitespace-nowrap" title="Hitting: Power">Pow</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-blue-500 tracking-widest text-center whitespace-nowrap" title="Hitting: Contact">Con</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-emerald-500 tracking-widest text-center whitespace-nowrap" title="Fielding: Infield">Inf</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-emerald-500 tracking-widest text-center whitespace-nowrap" title="Fielding: Outfield">Out</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-amber-500 tracking-widest text-center whitespace-nowrap" title="Throwing: Accuracy">Acc</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-amber-500 tracking-widest text-center whitespace-nowrap" title="Throwing: Power">Pow</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-purple-500 tracking-widest text-center whitespace-nowrap" title="Baserunning: Speed">Spd</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-purple-500 tracking-widest text-center whitespace-nowrap" title="Baserunning: Aggressiveness">Agr</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-rose-500 tracking-widest text-center whitespace-nowrap">Status</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-rose-500 tracking-widest text-center whitespace-nowrap" title="Pitching: Speed">Spd</th>
                      <th className="py-1 px-2 text-[7pt] font-black uppercase text-rose-500 tracking-widest text-center whitespace-nowrap" title="Pitching: Strikes">Str</th>
                    </tr>
                  </thead>
                  <tbody>
                    {availablePlayers.map((player) => {
                      const rank = players.findIndex(p => p.normalizedScore === player.normalizedScore) + 1;
                      const hasConflict = player.availability && player.availability.toLowerCase() !== 'none' && player.availability.trim() !== '';
                      const activeConflictDay = getPlayerConflict(player);
                      
                      return (
                        <tr 
                          key={player.id} 
                          onClick={() => {
                            if (isAdmin && phase === 'drafting' && currentTurn) {
                              handlePick(player.id);
                            } else {
                              setSelectedPlayer(player);
                            }
                          }}
                          className={`border-b border-slate-100 cursor-pointer transition-colors group ${activeConflictDay ? 'bg-red-50/30' : ''} ${t.id === 'night' ? (activeConflictDay ? 'bg-red-900/10 hover:bg-red-900/20' : 'hover:bg-slate-800/50 border-slate-800') : 'hover:bg-slate-50'}`}
                        >
                          <td className={`py-2 pl-4 pr-4 sticky left-0 transition-colors z-10 shadow-[2px_0_5px_-1px_rgba(0,0,0,0.1)] ${t.id === 'night' ? (activeConflictDay ? 'bg-[#2a1318] group-hover:bg-[#3f1922]' : 'bg-slate-800/50 group-hover:bg-slate-800') : (activeConflictDay ? 'bg-red-50 group-hover:bg-red-100' : 'bg-slate-50 group-hover:bg-slate-100')}`}>
                            <div className="flex items-center gap-2">
                              {activeConflictDay && <AlertCircle className="w-3 h-3 text-red-500 shrink-0" />}
                              <div className="flex flex-col">
                                <span className={`text-[9pt] font-bold ${t.id === 'night' ? 'text-slate-200' : 'text-slate-800'} whitespace-nowrap ${activeConflictDay ? 'text-red-700' : ''}`}>
                                  {player.name}
                                </span>
                                <span className="text-[7pt] text-slate-400 uppercase font-black">#{rank} • R{player.projectedRound}</span>
                              </div>
                            </div>
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-bold uppercase ${t.id === 'night' ? 'text-slate-300' : 'text-slate-600'}`}>
                            {hasConflict ? (
                               <span className="text-red-650 font-extrabold">{abbreviateAvailability(player.availability)}</span>
                            ) : (
                              <span className="text-emerald-500">None</span>
                            )}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.powerH}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.contactH}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.infieldF}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.outfieldF}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.accuracyT}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.powerT}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.speedB}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {player.aggrB}
                          </td>
                          <td className={`py-2 px-2 text-center uppercase text-[8pt] font-black ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'}`}>
                            {player.pitcherStatus}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {(player.speedP > 0 || player.strikesP > 0 || player.pitcherStatus.toLowerCase().includes('yes') || player.pitcherStatus.toLowerCase().includes('pitch')) ? player.speedP || '—' : '—'}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-mono font-bold ${t.id === 'night' ? 'text-slate-305' : 'text-slate-600'}`}>
                            {(player.speedP > 0 || player.strikesP > 0 || player.pitcherStatus.toLowerCase().includes('yes') || player.pitcherStatus.toLowerCase().includes('pitch')) ? player.strikesP || '—' : '—'}
                          </td>
                          <td className={`py-2 px-2 text-center uppercase text-[8pt] font-black ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'}`}>
                            {player.isCatcher}
                          </td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-black uppercase ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'}`}>{player.awareness}</td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-black uppercase ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'}`}>{player.maturity}</td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-black uppercase ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'}`}>{player.potentialFieldPosition || '—'}</td>
                          <td className={`py-2 px-2 text-center text-[8pt] font-black uppercase ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'}`}>{player.potentialDraftPick || '—'}</td>
                          <td className="py-2 px-2 text-center text-[8pt] font-black text-orange-550 uppercase">{player.newToDivision && player.newToDivision.toLowerCase().includes('new to') ? 'YES' : '—'}</td>
                          <td className="py-2 px-2 text-center">
                            <div className={`inline-block px-0 py-0`}>
                              <span className={`text-[9pt] font-black tracking-tighter ${t.id === 'night' ? 'text-blue-400' : 'text-blue-600'}`}>
                                {player.overall.toFixed(2)}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 pl-4 text-left min-w-[300px]">
                            <span 
                              title={player.notes}
                              className={`text-[8pt] ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'} italic whitespace-normal break-words cursor-default`}
                            >
                              {player.notes || '—'}
                            </span>
                          </td>
                          <td className="py-2 pl-4 text-left min-w-[300px]">
                            <span 
                              title={player.specialNeeds}
                              className={`text-[8pt] ${t.id === 'night' ? 'text-slate-400' : 'text-slate-500'} whitespace-normal break-words cursor-default`}
                            >
                              {player.specialNeeds || '—'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            }
          </div>
        </div>
          
          <footer className="p-3 border-t bg-slate-50 shrink-0">
            <div className="text-[9px] text-slate-400 font-bold uppercase tracking-tighter mb-2">Live Pick List (Next 5)</div>
            <div className="flex gap-1 overflow-x-auto pb-1 no-scrollbar min-h-6">
              {turnOrder.slice(turnIndex, turnIndex + 5).map((tid, idx) => {
                const isTied = tid.includes('=');
                const tids = isTied ? tid.split('=') : [tid];
                const resolvedNames = tids.map(id => teams.find(t => t.id === id)?.name || id).join(" vs ");

                return (
                  <div key={idx} className="bg-white border border-slate-200 px-2 py-1 rounded text-[8px] font-black text-slate-600 whitespace-nowrap">
                    {resolvedNames}
                  </div>
                );
              })}
            </div>
          </footer>

          {/* Resizer Handle */}
          <div 
            className="absolute -right-1 top-0 bottom-0 w-2 cursor-col-resize z-30 group"
            onMouseDown={() => setIsResizing(true)}
          >
            <div className={`absolute left-1/2 -translate-x-1/2 top-0 bottom-0 w-[2px] ${isResizing ? t.accent : 'bg-transparent group-hover:bg-slate-300'} transition-colors`} />
          </div>
        </aside>
  );
}
