import { motion, AnimatePresence } from 'motion/react';
import { AlertCircle, Trash2, CircleDot as Baseball, RefreshCcw } from 'lucide-react';
import { Player, Team } from '../types';
import { abbreviateAvailability } from '../lib/utils';

interface ConfirmationModalsProps {
  showStopConfirm: boolean;
  setShowStopConfirm: (val: boolean) => void;
  confirmStopDrafting: () => void;
  
  showResetConfirm: boolean;
  setShowResetConfirm: (val: boolean) => void;
  cleanReload: () => void;
  confirmTotalReset: () => void;
  
  showClearConfirm: boolean;
  setShowClearConfirm: (val: boolean) => void;
  confirmClearPreDraft: () => void;
  
  showDisconnectConfirm: boolean;
  setShowDisconnectConfirm: (val: boolean) => void;
  confirmDisconnectSheet: () => void;
  
  showConflictConfirm: boolean;
  setShowConflictConfirm: (val: boolean) => void;
  pendingPick: { playerId: string; round: number; teamId: string } | null;
  setPendingPick: (val: { playerId: string; round: number; teamId: string } | null) => void;
  getPlayerConflict: (player: Player) => string | null;
  players: Player[];
  assignedTeam: Team | null;
  handlePick: (playerId: string) => void;
  

  showCoinFlipModal: boolean;
  setShowCoinFlipModal: (val: boolean) => void;
  tiedTeamIds: string[];
  teams: Team[];
  updateCloudState: (updates: any) => Promise<void>;
  currentTurn: { round: number; teamId: string } | null;
}

export function ConfirmationModals({
  showStopConfirm, setShowStopConfirm, confirmStopDrafting,
  showResetConfirm, setShowResetConfirm, cleanReload, confirmTotalReset,
  showClearConfirm, setShowClearConfirm, confirmClearPreDraft,
  showDisconnectConfirm, setShowDisconnectConfirm, confirmDisconnectSheet,
  showConflictConfirm, setShowConflictConfirm, pendingPick, setPendingPick, getPlayerConflict, players, assignedTeam, handlePick,
  showCoinFlipModal, setShowCoinFlipModal, tiedTeamIds, teams, updateCloudState, currentTurn
}: ConfirmationModalsProps) {

  const resolveTie = async (winnerId: string) => {
    // We update the current turn to be the winner
    // and we also hide the modal
    await updateCloudState({
      currentTurn: { ...currentTurn, teamId: winnerId }
    });
    setShowCoinFlipModal(false);
  };

  return (
    <>
      <AnimatePresence>
        {(showStopConfirm || showResetConfirm || showClearConfirm || showConflictConfirm || showDisconnectConfirm || showCoinFlipModal) && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[100] flex items-center justify-center p-6"
            onClick={() => {
              if (showStopConfirm) setShowStopConfirm(false);
              if (showResetConfirm) setShowResetConfirm(false);
              if (showClearConfirm) setShowClearConfirm(false);
              if (showDisconnectConfirm) setShowDisconnectConfirm(false);
              // Do not allow clicking background to close coin flip if we want to force resolution?
              // Actually, better to allow closing it if they want to decide later.
              if (showCoinFlipModal) setShowCoinFlipModal(false);
            }}
          >
            <motion.div 
              onClick={(e) => e.stopPropagation()}
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className={`bg-white rounded-xl shadow-2xl ${showConflictConfirm || showCoinFlipModal ? 'max-w-md' : 'max-w-sm'} w-full p-6 border border-slate-200`}
            >
              <div className="flex items-center gap-3 mb-4">
                <div className={`p-2 rounded-full ${showStopConfirm || showClearConfirm || showConflictConfirm || showDisconnectConfirm || showCoinFlipModal ? 'bg-amber-100 text-amber-600' : 'bg-red-100 text-red-600'}`}>
                  <AlertCircle className="w-6 h-6" />
                </div>
                <h3 className="text-sm font-black uppercase tracking-tight text-slate-900">
                  {showStopConfirm ? "Stop Current Draft?" : showResetConfirm ? "WARNING: Total Reset" : showClearConfirm ? "Clear All Slots?" : showDisconnectConfirm ? "Disconnect Google Sheet?" : showCoinFlipModal ? "Score Tie Detected!" : "Practice Conflict Found!"}
                </h3>
              </div>
              
              <p className="text-xs text-slate-600 leading-relaxed mb-6">
                {showStopConfirm && "This will pause the draft and return you to the pre-draft setup. Any picks made during the actual draft will be reversed, keeping only your original pre-draft assignments."}
                {showResetConfirm && "How would you like to reset? 'Clean Reload' keeps your Teams/Coaches and Sheet ID but wipes all players and picks. 'Full System Wipe' erases everything."}
                {showClearConfirm && "This will remove every player from the pre-draft slots. This cannot be undone."}
                {showDisconnectConfirm && "Are you sure you want to disconnect this sheet? This will return you to the setup phase, and clear all players and picks. Teams will be preserved."}
                {showCoinFlipModal && "Two or more teams have identical cumulative scores. A virtual coin flip or manual decision is needed to determine who picks first."}
                {showConflictConfirm && pendingPick && (
                  <>
                    <strong className="block mb-2 text-slate-900">
                      {players.find(p => p.id === pendingPick.playerId)?.name} has a conflict on {getPlayerConflict(players.find(p => p.id === pendingPick.playerId))}
                    </strong>
                    You are trying to draft them to <strong>{assignedTeam?.name}</strong> which practices on <strong className="text-green-600">{abbreviateAvailability(assignedTeam?.practiceDay || '') || 'TBD'}</strong>. Are you absolutely sure?
                  </>
                )}
              </p>

              {showResetConfirm ? (
                <div className="flex flex-col gap-2">
                  <button 
                    onClick={() => cleanReload()}
                    className="w-full px-4 py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[10px] font-black uppercase transition-all shadow-sm"
                  >
                    Clean Reload (Keep Teams/Sheet)
                  </button>
                  <button 
                    onClick={() => {
                       confirmTotalReset();
                    }}
                    className="w-full px-4 py-3 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[10px] font-black uppercase transition-all shadow-sm"
                  >
                    Full System Wipe (Start from scratch)
                  </button>
                  <button 
                    onClick={() => setShowResetConfirm(false)}
                    className="w-full mt-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-black uppercase transition-all"
                  >
                    Cancel
                  </button>
                </div>
              ) : showCoinFlipModal ? (
                <div className="flex flex-col gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1">Select Winner to Pick First:</span>
                  <div className="grid grid-cols-1 gap-2">
                    {tiedTeamIds.map((teamId) => {
                      const team = teams.find(t => t.id === teamId);
                      return (
                        <button
                          key={teamId}
                          onClick={() => resolveTie(teamId)}
                          className="flex items-center justify-between px-4 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-all group"
                        >
                          <div className="text-left">
                            <div className="text-[10px] font-black uppercase leading-tight">{team?.name}</div>
                            <div className="text-[8px] opacity-70 font-bold uppercase tracking-widest">{team?.owner}</div>
                          </div>
                          <motion.div 
                            whileHover={{ rotate: 360 }}
                            className="bg-white/20 p-1 rounded-full"
                          >
                            <Baseball className="w-4 h-4" />
                          </motion.div>
                        </button>
                      );
                    })}
                  </div>
                  <button 
                    onClick={() => {
                      const randomId = tiedTeamIds[Math.floor(Math.random() * tiedTeamIds.length)];
                      resolveTie(randomId);
                    }}
                    className="w-full mt-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[10px] font-black uppercase transition-all flex items-center justify-center gap-2"
                  >
                    <RefreshCcw className="w-3 h-3 animate-spin-slow" />
                    Random Coin Flip
                  </button>
                </div>
              ) : showConflictConfirm ? (
                <div className="flex gap-3">
                  <button 
                    onClick={() => {
                      setShowConflictConfirm(false);
                      setPendingPick(null);
                    }}
                    className="flex-1 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-black uppercase transition-all"
                  >
                    Cancel Pick
                  </button>
                  <button 
                    onClick={() => {
                      if (pendingPick) {
                        handlePick(pendingPick.playerId);
                      }
                      setShowConflictConfirm(false);
                    }}
                    className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[10px] font-black uppercase transition-all shadow-lg shadow-red-500/10"
                  >
                    Draft Anyway
                  </button>
                </div>
              ) : (
                <div className="flex gap-3">
                  <button 
                    onClick={() => {
                      if (showStopConfirm) setShowStopConfirm(false);
                      if (showClearConfirm) setShowClearConfirm(false);
                      if (showDisconnectConfirm) setShowDisconnectConfirm(false);
                    }}
                    className="flex-1 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-black uppercase transition-all"
                  >
                    Cancel
                  </button>
                  <button 
                    onClick={() => {
                      if (showStopConfirm) confirmStopDrafting();
                      if (showClearConfirm) confirmClearPreDraft();
                      if (showDisconnectConfirm) confirmDisconnectSheet();
                    }}
                    className={`flex-1 px-4 py-2 ${showStopConfirm || showClearConfirm || showDisconnectConfirm ? 'bg-amber-600 hover:bg-amber-700' : 'bg-red-600 hover:bg-red-700'} text-white rounded-lg text-[10px] font-black uppercase transition-all shadow-lg shadow-red-500/10`}
                  >
                    Confirm
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
