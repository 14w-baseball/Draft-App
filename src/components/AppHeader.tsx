import { RefreshCcw, AlertCircle, UserPlus, Undo, Play, ArrowLeft } from 'lucide-react';
import { BaseballLogo } from './BaseballLogo';
import { ThemeConfig } from '../constants/themes';
import { User } from 'firebase/auth';

interface AppHeaderProps {
  t: ThemeConfig;
  activeSeason: string | null;
  setupYear: number;
  setupType: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isCommissioner: boolean;
  isCoach: boolean;
  setPhase: (phase: any) => void;
  division: string;
  setDivision: (div: string) => void;
  getDivisionName: (div: string) => string;
  phase: string;
  realPhase: string;
  syncFromSheets: (full: boolean) => void;
  isSyncing: boolean;
  playersSheetUrl: string;
  teamsSheetUrl: string;
  disconnectSheet: () => void;
  autoAssignByLastName: () => void;
  clearPreDraft: () => void;
  startDraft: () => void;
  currentUser: User | null;
  handleLogout: () => void;
  handleLogin: () => void;
  history: any[];
  undoLastPick: () => void;
  stopDrafting: () => void;
}

export function AppHeader({
  t,
  activeSeason,
  setupYear,
  setupType,
  isAdmin,
  isSuperAdmin,
  isCommissioner,
  isCoach,
  setPhase,
  division,
  setDivision,
  getDivisionName,
  phase,
  realPhase,
  syncFromSheets,
  isSyncing,
  playersSheetUrl,
  teamsSheetUrl,
  disconnectSheet,
  autoAssignByLastName,
  clearPreDraft,
  startDraft,
  currentUser,
  handleLogout,
  handleLogin,
  history,
  undoLastPick,
  stopDrafting
}: AppHeaderProps) {
  return (
    <>
      <header className={`h-14 border-b ${t.headerBg} flex items-center justify-between px-6 shadow-sm z-20 shrink-0 transition-colors relative`}>
        <div className="flex items-center gap-2">
          <BaseballLogo />
          
          <div className="flex flex-col ml-3 mr-4 gap-1">
            <span className="text-[9px] font-black uppercase tracking-widest opacity-70">
              {setupYear} {setupType}
            </span>
          </div>
          
          {/* Admin toggle. ONLY Super Admin can return to setup from deeper phases if needed. */}
          {isSuperAdmin && (
            <div className="flex items-center gap-1.5 ml-3">
              <button 
                onClick={() => {
                  setPhase('setup');
                }}
                className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest transition-all shadow-md active:scale-95 cursor-pointer ${realPhase === 'setup' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'}`}
              >
                Setup
              </button>
            </div>
          )}

        <div className="hidden md:flex items-center gap-1.5">
          {(isSuperAdmin || isCommissioner || isCoach) && ['AA', 'AAA', 'Majors', 'Pony'].map((div) => (
            <button
              key={div}
              onClick={() => {
                if (isSuperAdmin) setDivision(div.toLowerCase());
              }}
              className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest transition-all ${
                division === div.toLowerCase()
                  ? `bg-blue-600 text-white shadow-md scale-105`
                  : 'bg-slate-100/50 text-slate-400 hover:bg-slate-100 hover:text-slate-600'
              } ${!isSuperAdmin ? 'cursor-default' : 'cursor-pointer'}`}
            >
              {div}
            </button>
          ))}
        </div>
        
        {!(isSuperAdmin || isCommissioner || isCoach) && (
          <div className="ml-4 px-3 py-1 bg-slate-100/50 rounded-full border border-slate-200/50">
            <span className={`text-[10px] font-black text-slate-600 uppercase tracking-widest`}>
              {getDivisionName(division)} Division
            </span>
          </div>
        )}

        {!isAdmin && (
          <div className="flex items-center gap-2 px-3 py-1 ml-2 bg-amber-50 border border-amber-200/40 rounded-full">
            <span className="text-[8px] font-black text-amber-600 uppercase tracking-tighter">Read-Only View</span>
          </div>
        )}
      </div>
      
      <div className="hidden md:flex items-center gap-4">
        {(isSuperAdmin || (isAdmin && phase !== 'complete')) && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => syncFromSheets(false)}
              disabled={isSyncing || !playersSheetUrl}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${
                isSyncing 
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed' 
                  : 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100 active:scale-95 shadow-sm'
              }`}
              title="Refresh Player Pool from Google Sheets"
            >
              <RefreshCcw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing...' : 'Sync Pool'}
            </button>
            
            {isSuperAdmin && (
              <button
                onClick={disconnectSheet}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all bg-red-50 text-red-600 hover:bg-red-100 active:scale-95 shadow-sm"
                title="Disconnect Sheet and Clear Players"
              >
                <AlertCircle className="w-3 h-3" />
                Disconnect Sheet
              </button>
            )}
          </div>
        )}
        
        {(isSuperAdmin || (isAdmin && (phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review'))) && (
          <button 
            onClick={autoAssignByLastName}
            className="flex items-center gap-1.5 bg-slate-100 text-slate-700 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase border border-slate-200 hover:bg-slate-200 transition-all"
            title="Match players to coaches by last name"
          >
            <UserPlus className="w-3 h-3" />
            Assign Pre-draft
          </button>
        )}
        
        {isAdmin && (
          <div className="flex items-center gap-3">
            {isSuperAdmin && (
              <button 
                onClick={clearPreDraft}
                className="p-1.5 hover:bg-red-50 text-slate-400 hover:text-red-600 rounded-md transition-all border border-transparent hover:border-red-100"
                title="Clear All Pre-Draft Picks"
              >
                <Undo className="w-3.5 h-3.5" />
              </button>
            )}

            <div className="w-[1px] h-4 bg-slate-200 mx-1" />
            
            {(phase === 'commissioner_review' || phase === 'coach_review') && (
              <span className="text-[10px] bg-amber-400 text-black px-2 py-0.5 rounded font-black uppercase tracking-wider animate-pulse border border-black/10">
                {phase === 'coach_review' ? 'Coach Review' : 'Commish Review'}
              </span>
            )}

            {(phase === 'commissioner_review' || phase === 'coach_review') && (isSuperAdmin || isCommissioner) && (
              <button 
                onClick={startDraft}
                className={`flex items-center gap-2 ${t.accent} text-white px-4 py-1.5 rounded text-[10px] font-black uppercase shadow-lg shadow-blue-500/20 ${t.accentHover} transition-all`}
              >
                <Play className="w-3 h-3 fill-current" />
                Go Live Draft
              </button>
            )}

            <div className="flex items-center gap-3 ml-4 border-l pl-4 border-slate-200">
              <div className="text-right">
                <p className="text-[8px] text-slate-400 uppercase font-black tracking-widest leading-none mb-0.5">
                  {isSuperAdmin ? 'Super Admin' : isCommissioner ? 'Commissioner' : 'Coach'}
                </p>
                <p className="text-[10px] font-bold text-slate-700 leading-none truncate max-w-[120px]">
                  {currentUser?.displayName || currentUser?.email || 'Authenticated User'}
                </p>
              </div>
              <button 
                onClick={handleLogout}
                className="p-1.5 hover:bg-slate-100 rounded-md transition-colors text-slate-400 hover:text-slate-600"
                title="Sign Out"
              >
                <ArrowLeft className="w-3.5 h-3.5 rotate-180" />
              </button>
            </div>
          </div>
        )}

        <div className="h-6 w-px bg-slate-200"></div>
        
        <div className="text-right flex items-center gap-4">
          {phase === 'drafting' && isAdmin && (
            <div className="flex items-center gap-3">
              {history.length > 0 && (
                <button 
                  onClick={undoLastPick}
                  className="flex items-center gap-1.5 text-[9px] font-black bg-amber-50 text-amber-600 uppercase hover:bg-amber-100 px-3 py-1.5 rounded transition-all border border-amber-200"
                  title="Reverse the last pick"
                >
                  <Undo className="w-3" />
                  Back / Undo Pick
                </button>
              )}
              <button 
                onClick={stopDrafting}
                className="flex items-center gap-1.5 text-[9px] font-black text-red-500 uppercase hover:bg-red-50 px-3 py-1.5 rounded transition-all border border-red-100"
              >
                <AlertCircle className="w-3 h-3" />
                Stop Draft
              </button>
            </div>
          )}
          {phase === 'complete' && history.length > 0 && isAdmin && (
            <button 
              onClick={undoLastPick}
              className="flex items-center gap-1.5 text-[9px] font-black text-amber-600 uppercase hover:bg-amber-50 px-2 py-1 rounded transition-colors border border-amber-200/50"
            >
              <RefreshCcw className="w-3 h-3" />
              Undo last pick
            </button>
          )}
        </div>
      </div>
    </header>
    </>
  );
}
