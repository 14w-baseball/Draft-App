import React from 'react';
import { motion } from 'motion/react';
import { LayoutGrid, RefreshCcw, Trash2, PlusCircle } from 'lucide-react';
import { db, doc, setDoc, deleteDoc, writeBatch } from '../lib/firebase';
import { ProcessedPlayer as Player } from '../services/sheetsService';
import { Team } from '../types';
import { abbreviateAvailability } from '../lib/utils';

import { ThemeConfig } from '../constants/themes';

interface DraftBoardGridProps {
  t: ThemeConfig;
  phase: string;
  currentTurn: { round: number; teamId: string } | null;
  teams: Team[];
  isSyncing: boolean;
  division: string;
  setDivision: (val: string) => void;
  rounds: number;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isCommissioner: boolean;
  isCoach: boolean;
  activeSlot: { round: number; teamId: string } | null;
  setEditingTeamId: (id: string | null) => void;
  editingTeamId: string | null;
  divPath: string;
  deleteTeam: (teamId: string, teamName: string) => Promise<void>;
  updateCloudSettings: (settings: { rounds: number }) => void;
  pickedPlayerIds: Record<string, string>;
  players: Player[];
  movingPick: { playerId: string; fromKey: string } | null;
  setMovingPick: (val: { playerId: string; fromKey: string } | null) => void;
  setActiveSlot: React.Dispatch<React.SetStateAction<{ round: number; teamId: string } | null>>;
  addManualTeam: () => Promise<void>;
  turnOrder: string[];
  turnIndex: number;
}

import { DraftHeader } from './DraftHeader';

export function DraftBoardGrid({
  t,
  phase,
  currentTurn,
  teams,
  isSyncing,
  division,
  setDivision,
  rounds,
  isAdmin,
  isSuperAdmin,
  isCommissioner,
  isCoach,
  activeSlot,
  setEditingTeamId,
  editingTeamId,
  divPath,
  deleteTeam,
  updateCloudSettings,
  pickedPlayerIds,
  players,
  movingPick,
  setMovingPick,
  setActiveSlot,
  addManualTeam,
  turnOrder,
  turnIndex
}: DraftBoardGridProps) {
  const showAddColumn = isSuperAdmin && (phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review');
  const gridCols = `48px repeat(${teams.length || 1}, 1fr) ${showAddColumn ? '40px' : ''}`;

  return (
    <section className="flex-1 flex flex-col bg-white overflow-hidden">
      <DraftHeader 
        phase={phase}
        currentTurn={currentTurn}
        teams={teams}
        isSyncing={isSyncing}
        division={division}
        setDivision={setDivision}
      />

      <div className={`flex-1 overflow-auto md:overflow-hidden ${t.id === 'night' ? 'bg-slate-950 p-3' : 'bg-slate-50/30 p-3'} custom-scrollbar flex flex-col relative`}>
        {isSyncing && (
          <div className="absolute inset-0 bg-white/20 backdrop-blur-[1px] z-[60] pointer-events-none" />
        )}
        
        <div 
          className={`grid border-t border-l border-slate-200 shadow-lg ${t.id === 'night' ? 'bg-slate-900' : 'bg-white'} rounded-lg overflow-hidden flex-1 min-w-[700px] md:min-w-0`}
          style={{ 
            gridTemplateColumns: gridCols,
            gridTemplateRows: `minmax(30px, auto) minmax(40px, auto) minmax(40px, auto) repeat(${rounds}, 1fr) ${showAddColumn ? 'minmax(30px, auto)' : ''}`
          }}
        >
          {teams.length > 0 && (
            <>
            <div 
              className="sticky top-0 left-0 z-30 bg-slate-950 border-r border-b border-slate-200 flex flex-col items-center justify-center p-1 font-mono select-none"
              style={{ gridRow: 'span 3' }}
            >
              <span className={`text-[10px] font-black ${t.matrixCornerText} uppercase tracking-widest`}>Pick</span>
            </div>

          {/* Row 1: Coach Practice Day */}
          {teams.map((team, idx) => (
            <div 
              key={`practice-${team.id}`} 
              className={`sticky top-0 z-20 border-r border-b border-slate-200 flex flex-col items-center justify-center p-0.5 overflow-hidden relative transition-all ${t.id === 'night' ? 'bg-slate-800' : 'bg-slate-50'}`}
            >
              <span className={`text-[7px] text-slate-400 font-bold tracking-widest uppercase`}>
                Practice
              </span>
              <span className={`text-[9px] sm:text-[10px] font-black w-full text-center uppercase tracking-tighter ${t.id === 'night' ? 'text-green-400' : 'text-green-600'}`}>
                {abbreviateAvailability(team.practiceDay) || 'TBD'}
              </span>
            </div>
          ))}

          {/* Row 1 Extension: Add Team Button */}
          {showAddColumn && (
            <div 
              className={`${t.id === 'night' ? 'bg-slate-800' : 'bg-slate-50'} border-r border-b border-slate-200 flex items-center justify-center cursor-pointer hover:bg-emerald-50 transition-colors`}
              style={{ gridRow: 'span 3' }}
              onClick={addManualTeam}
              title="Add Team Manually"
            >
              <PlusCircle className="w-5 h-5 text-emerald-500" />
            </div>
          )}

          {/* Row 2: Team Names / Numbers */}
          {teams.map((team, idx) => (
            <div 
              key={`name-${team.id}`} 
              className={`sticky top-[24px] z-20 border-r border-b border-slate-200 flex items-center justify-center px-1 overflow-hidden relative group cursor-pointer transition-all ${t.id === 'night' ? 'bg-slate-800' : 'bg-slate-50'}`}
              onClick={() => setEditingTeamId(`name-${team.id}`)}
            >
              {editingTeamId === `name-${team.id}` ? (
                <div className="absolute inset-0 bg-white z-50 flex items-center px-1">
                  <input 
                    autoFocus
                    className="text-[11px] font-black w-full text-center outline-none"
                    value={team.name}
                    onChange={(e) => {
                      if (!isAdmin) return;
                      setDoc(doc(db, `${divPath}/teams`, team.id), { ...team, name: e.target.value });
                    }}
                    onBlur={() => setEditingTeamId(null)}
                    onKeyDown={(e) => e.key === 'Enter' && setEditingTeamId(null)}
                    placeholder="Team Name"
                  />
                </div>
              ) : (
            <div className="flex flex-col items-center py-1.5 px-0.5 relative w-full">
              <span className={`text-[11px] font-black tracking-widest uppercase w-full text-center leading-[1.1] transition-colors ${t.id === 'night' ? 'text-slate-300' : 'text-slate-800'}`}>
                {team.name}
              </span>
                  {(phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review') && isSuperAdmin && (
                    <button 
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        deleteTeam(team.id, team.name);
                      }}
                      className="absolute -top-2 -right-2 opacity-0 group-hover:opacity-100 text-red-500 hover:text-red-700 bg-white rounded-full shadow-md p-1.5 border border-red-100 transition-all z-20"
                      title="Delete Team"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* Row 3: Coach Names */}
          {teams.map(team => (
            <div 
              key={`coach-${team.id}`} 
              className={`sticky top-[58px] z-20 border-r border-b border-slate-200 flex items-center justify-center px-1 overflow-hidden relative group cursor-pointer transition-all ${
                ((phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review') && activeSlot?.teamId === team.id) || (phase === 'drafting' && currentTurn?.teamId === team.id)
                  ? 'ring-2 ring-emerald-500 ring-inset z-20 animate-active-pulse' 
                  : `${t.matrixHeader} ${t.matrixHeaderHover}`
              }`}
              onClick={() => setEditingTeamId(`coach-${team.id}`)}
            >
              {editingTeamId === `coach-${team.id}` ? (
                <div className="absolute inset-0 bg-white z-50 flex items-center px-1">
                  <input 
                    autoFocus
                    className="text-[12px] font-black w-full outline-none"
                    value={team.owner}
                    onChange={(e) => {
                      if (!isAdmin) return;
                      setDoc(doc(db, `${divPath}/teams`, team.id), { ...team, owner: e.target.value });
                    }}
                    onBlur={() => setEditingTeamId(null)}
                    onKeyDown={(e) => e.key === 'Enter' && setEditingTeamId(null)}
                    placeholder="Coach"
                  />
                </div>
              ) : (
                <span className={`text-[12px] font-black tracking-widest uppercase w-full text-center leading-[1.1] transition-colors py-2 flex flex-col ${
                  ((phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review') && activeSlot?.teamId === team.id) || (phase === 'drafting' && currentTurn?.teamId === team.id) 
                    ? (t.id === 'night' ? 'text-emerald-400' : 'text-emerald-900') 
                    : t.matrixHeaderText
                }`}>
                  {team.owner.split('/').map((name, i) => (
                    <span key={i} className={i === 0 ? "mb-0.5" : ""}>
                      {name.trim()}
                    </span>
                  ))}
                </span>
              )}
            </div>
          ))}

          {Array.from({ length: rounds }).map((_, rIdx) => {
            const round = rIdx + 1;
            return (
              <div key={round} className="contents">
                <div className="sticky left-0 z-10 bg-slate-950 border-r border-b border-slate-200 flex flex-col items-center justify-center text-[11px] font-black uppercase tracking-widest text-slate-400 select-none col-start-1 group relative py-1">
                  R{round}
                  {showAddColumn && rounds > 1 && (
                    <button 
                      onClick={() => {
                        if (!isSuperAdmin) return;
                        updateCloudSettings({ rounds: rounds - 1 });
                      }}
                      className="absolute -left-1 top-1 text-red-500 opacity-0 group-hover:opacity-100 transition-opacity bg-white rounded-full shadow-sm"
                      title="Remove Round"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
                {teams.map(team => {
                  const pickKey = `${round}-${team.id}`;
                  const pickedPlayerId = pickedPlayerIds[pickKey];
                  const player = players.find(p => p.id === pickedPlayerId);
                  const isActiveTurn = phase === 'drafting' && currentTurn?.round === round && currentTurn?.teamId === team.id;
                  const isPreDraft = phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review';
                  const isTargeted = isPreDraft && activeSlot?.round === round && activeSlot?.teamId === team.id;

                  return (
                    <div 
                      key={team.id} 
                      className={`border-r border-b ${t.id === 'night' ? 'border-slate-800' : 'border-slate-100'} transition-all relative group overflow-hidden p-0.5 ${
                        isActiveTurn || isTargeted ? 'bg-emerald-500/10 ring-1 ring-emerald-500/30 ring-inset z-10 animate-pulse' : ''
                      } ${
                        movingPick?.fromKey === pickKey ? 'ring-2 ring-blue-500 ring-inset z-20 bg-blue-50/50' : ''
                      } ${
                        isAdmin && isPreDraft && (!player || movingPick)
                          ? `cursor-pointer ${t.id === 'night' ? 'hover:bg-blue-500/10' : 'hover:bg-brand/5'}` 
                          : (phase === 'drafting' || !isAdmin ? 'cursor-default' : 'hover:bg-slate-50/50 cursor-pointer')
                      }`}
                      onClick={() => {
                        if (!isAdmin || !isPreDraft) return;

                        if (movingPick) {
                          if (movingPick.fromKey === pickKey) {
                            setMovingPick(null);
                            return;
                          }
                          
                          // Move the player to this new slot
                          const batch = writeBatch(db);
                          // Delete old
                          batch.delete(doc(db, `${divPath}/picks`, movingPick.fromKey));
                          // Create new
                          batch.set(doc(db, `${divPath}/picks`, pickKey), {
                            playerId: movingPick.playerId,
                            teamId: team.id,
                            round: round,
                            timestamp: Date.now()
                          });
                          batch.commit().then(() => setMovingPick(null));
                          return;
                        }

                        if (!player) {
                          setActiveSlot(prev => 
                            prev?.round === round && prev?.teamId === team.id ? null : { round, teamId: team.id }
                          );
                        } else {
                          // Clicked a player, start moving
                          setMovingPick({ playerId: player.id, fromKey: pickKey });
                        }
                      }}
                    >
                      <div className="w-full h-full flex flex-col justify-center items-center font-sans">
                        {player ? (
                          <motion.div 
                            initial={{ opacity: 0, scale: 0.9 }}
                            animate={{ opacity: 1, scale: 1 }}
                            className={`w-full h-full ${movingPick?.fromKey === pickKey ? 'bg-blue-100 ring-2 ring-blue-500' : 'bg-slate-200'} rounded-sm flex flex-col items-center justify-center p-1 shadow-[0_1px_2px_rgba(0,0,0,0.1)] relative`}
                          >
                            <span className={`text-[11px] font-black ${movingPick?.fromKey === pickKey ? 'text-blue-900 font-black' : 'text-slate-950'} text-center leading-[1] line-clamp-2`}>
                              {player.name}
                            </span>
                            {(phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review') && isAdmin && (
                              <div className="absolute -top-1 -right-1 flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity z-20">
                                <button 
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    deleteDoc(doc(db, `${divPath}/picks`, pickKey));
                                  }}
                                  className="w-3 h-3 bg-red-500 rounded-full text-white text-[8px] flex items-center justify-center hover:bg-red-600 shadow-sm"
                                  title="Delete Pick"
                                >
                                  <Trash2 className="w-2 h-2" />
                                </button>
                              </div>
                            )}
                          </motion.div>
                        ) : (
                          <div className={`w-full h-full rounded-sm flex items-center justify-center transition-all ${
                            isActiveTurn || isTargeted 
                              ? (t.id === 'night' ? 'bg-slate-800 shadow-inner' : 'bg-white shadow-inner') 
                              : (t.id === 'night' ? 'bg-white/[0.02]' : 'bg-slate-100/30')
                          }`}>
                            <span className={`text-[10px] font-black tracking-tighter ${isActiveTurn || isTargeted ? (t.id === 'night' ? 'text-blue-400' : 'text-brand') : (t.id === 'night' ? 'text-slate-800' : 'text-slate-200')}`}>
                              {isActiveTurn || isTargeted ? `R${round} Pick` : ''}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}

          {showAddColumn && (
            <div 
              className="col-start-1 -col-end-1 bg-blue-50/30 border-b border-slate-200 flex items-center justify-center py-2 cursor-pointer hover:bg-blue-50/60 transition-colors group"
              onClick={() => {
                if (!isSuperAdmin) return;
                updateCloudSettings({ rounds: rounds + 1 });
              }}
            >
              <div className="flex items-center gap-2 text-blue-400 group-hover:text-blue-600">
                <PlusCircle className="w-3 h-3" />
                <span className="text-[9px] font-black uppercase tracking-widest">Add Roster Slot (Add Round)</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  </div>

      <footer className="h-8 border-t bg-slate-900 border-slate-800 text-slate-400 px-4 flex items-center justify-between text-[9px] font-bold uppercase tracking-widest shrink-0">
        <div className="flex items-center gap-4 overflow-hidden flex-1">
          <span className="text-slate-500 shrink-0">Live Pick List (Next 5)</span>
          <div className="flex gap-2 overflow-hidden">
            {turnOrder.slice(turnIndex, turnIndex + 5).map((tid, idx) => {
              const ids = tid.split('=');
              const names = ids.map(id => teams.find(t => t.id === id)?.name || id).join(" vs ");
              return (
                <div key={idx} className="bg-slate-800 px-2 py-0.5 rounded border border-slate-700 whitespace-nowrap text-slate-300">
                  {names}
                </div>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-2 text-slate-500 shrink-0">
          <span>{division.toUpperCase()} Division</span>
          <span>•</span>
          <span>{rounds} Rounds</span>
        </div>
      </footer>
    </section>
  );
}
