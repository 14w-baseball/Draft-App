/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useMemo, useEffect } from 'react';
import { 
  CircleDot as Baseball,
  Users, 
  Search, 
  TrendingUp, 
  Trophy, 
  ChevronRight, 
  LayoutGrid,
  ChevronDown,
  Info,
  AlertCircle,
  Play,
  Settings,
  UserPlus,
  User as UserIcon,
  RefreshCcw,
  Palette,
  Undo,
  ArrowLeft,
  Trash2,
  List,
  Maximize2,
  Minimize2,
  Mail,
  Zap,
  Plus,
  PlusCircle,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { fetchSheetData, calculateOverall, RawPlayerRow, RawTeamRow, processRoster, ProcessedPlayer as Player } from './services/sheetsService';
import { useAuth } from './hooks/useAuth';
import { useFirebaseSync } from './hooks/useFirebaseSync';
import { useDraftActions } from './hooks/useDraftActions';
import { LoginOverlay } from './components/LoginOverlay';
import { PlayerModal } from './components/PlayerModal';
import { DivisionSetup } from './components/DivisionSetup';
import { AppHeader } from './components/AppHeader';
import { DraftBoardGrid } from './components/DraftBoardGrid';
import { Sidebar } from './components/Sidebar';
import { ConfirmationModals } from './components/ConfirmationModals';
import { AddPlayerModal } from './components/AddPlayerModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MobilePickOverlay } from './components/MobilePickOverlay';
import { LoadingScreen } from './components/LoadingScreen';
import { 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged,
  googleProvider,
  auth,
  db,
  doc,
  setDoc,
  deleteDoc,
  collection,
  onSnapshot,
  query,
  writeBatch,
  handleFirestoreError
} from './lib/firebase';
import { User } from 'firebase/auth';
import { determineRoundOrder, getNextTurn } from './services/draftLogic';
import { AppTheme, Team, Season, DivisionAdmin, DraftPhase } from './types';



import { abbreviateAvailability, getDivisionName } from './lib/utils';
import { ThemeConfig, THEMES } from './constants/themes';
import { usePlayerFilter } from './hooks/usePlayerFilter';
import { useResizableSidebar } from './hooks/useResizableSidebar';
import { BaseballLogo } from './components/BaseballLogo';


export default function App() {
  const [isAppReady, setIsAppReady] = useState(false);
  const [division, setDivision] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const div = params.get('div') || 'majors';
    return div.toLowerCase();
  });

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('div') !== division) {
      url.searchParams.set('div', division);
      window.history.replaceState({}, '', url.toString());
    }
  }, [division]);

  const [activeSeason, setActiveSeason] = useState<string | null>(() => localStorage.getItem('active_season'));
  const [isAdminView, setIsAdminView] = useState(false);

  // Setup / Provisioning state
  const [setupYear, setSetupYear] = useState(() => {
    if (activeSeason && activeSeason.includes('_')) return parseInt(activeSeason.split('_')[0]);
    return new Date().getFullYear();
  });
  const [setupType, setSetupType] = useState<'SPRING' | 'FALL'>(() => {
    if (activeSeason && activeSeason.includes('_')) {
      const type = activeSeason.split('_')[1];
      if (type === 'SPRING' || type === 'FALL') return type;
    }
    return 'SPRING';
  });

  const namespaceId = useMemo(() => {
    if (activeSeason && activeSeason !== 'INITIAL_SETUP') {
      return `${activeSeason}_${division}`.toUpperCase().replace(/\s+/g, '_');
    }
    return null;
  }, [activeSeason, division]);

  const divPath = useMemo(() => namespaceId ? `namespaces/${namespaceId}` : null, [namespaceId]);

  const [divisionAdmins, setDivisionAdmins] = useState<DivisionAdmin[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [rounds, setRounds] = useState<number>(1);
  const [teams, setTeams] = useState<Team[]>([]);

  const {
    currentUser,
    authLoading,
    isSuperAdmin,
    isCommissioner,
    isCoach,
    isAdmin,
    loginView,
    setLoginView,
    assignedTeam,
    authError,
    setAuthError,
    handleLogin,
    handleLogout,
    verifyEmail
  } = useAuth(divisionAdmins, teams);


  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  
  const [pickedPlayerIds, setPickedPlayerIds] = useState<Record<string, string>>({}); 
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [playersSheetUrl, setPlayersSheetUrl] = useState('');
  const [teamsSheetUrl, setTeamsSheetUrl] = useState('');
  const [teamsCount, setTeamsCount] = useState(6);
  const [playersPerTeam, setPlayersPerTeam] = useState(12);
  const [commishName, setCommishName] = useState('');
  const [commishEmail, setCommishEmail] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [initLogs, setInitLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const { sidebarWidth, setSidebarWidth } = useResizableSidebar({ isResizing, setIsResizing });
  const [viewMode, setViewMode] = useState<'cards' | 'sheet'>(() => {
    return (localStorage.getItem('draft_view_mode') as 'cards' | 'sheet') || 'cards';
  });
  
  // Selection for pre-draft assignment
  const [activeSlot, setActiveSlot] = useState<{ round: number; teamId: string } | null>(null);
  
  // Phase management
  const [phase, setPhase] = useState<DraftPhase>('setup');

  const [theme, setTheme] = useState<AppTheme>('classic');
  const t = THEMES[theme];
  const [currentTurn, setCurrentTurn] = useState<{ round: number; teamId: string } | null>(null);
  const [turnIndex, setTurnIndex] = useState(0);
  const [turnOrder, setTurnOrder] = useState<string[]>([]);
  const [history, setHistory] = useState<{
    pickedPlayerIds: Record<string, string>;
    currentTurn: { round: number; teamId: string } | null;
    turnIndex: number;
    turnOrder: string[];
    phase: DraftPhase;
  }[]>([]);

  const currentTeam = useMemo(() => {
    if (!currentTurn) return null;
    return teams.find(t => t.id === currentTurn.teamId);
  }, [currentTurn, teams]);

  const getPlayerConflict = (player: Player) => {
    if (!currentTeam?.practiceDay || !player.availability) return null;
    const pDay = currentTeam.practiceDay.toLowerCase();
    const pAvail = player.availability.toLowerCase();
    if (pAvail.includes(pDay)) return currentTeam.practiceDay;
    return null;
  };

  const [preDraftPicks, setPreDraftPicks] = useState<Record<string, string>>({});
  const [coachReviewSnapshot, setCoachReviewSnapshot] = useState<Record<string, string> | null>(null);

  // Derived pick list for non-volatile coach view during review phase
  const displayedPicks = useMemo(() => {
    if (isCoach && !isAdmin && phase === 'coach_review' && coachReviewSnapshot) {
      return coachReviewSnapshot;
    }
    return pickedPlayerIds;
  }, [isCoach, isAdmin, phase, coachReviewSnapshot, pickedPlayerIds]);
  
  const [showStopConfirm, setShowStopConfirm] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [showConflictConfirm, setShowConflictConfirm] = useState(false);
  const [showCoinFlipModal, setShowCoinFlipModal] = useState(false);
  const [tiedTeamIds, setTiedTeamIds] = useState<string[]>([]);
  const [showAddTeamModal, setShowAddTeamModal] = useState(false);
  const [showAddPlayerModal, setShowAddPlayerModal] = useState(false);
  const [pendingPick, setPendingPick] = useState<{playerId: string, round: number, teamId: string} | null>(null);
  const [movingPick, setMovingPick] = useState<{playerId: string, fromKey: string} | null>(null);

  const [mobileActiveTab, setMobileActiveTab] = useState<'board' | 'pool'>('board');
  const [mobilePickOverlayOpen, setMobilePickOverlayOpen] = useState(false);

  useFirebaseSync({
    activeSeason, setActiveSeason,
    namespaceId, divPath, division,
    setPlayers, setTeams, setPickedPlayerIds, setPlayersSheetUrl, setTeamsSheetUrl,
    setRounds, setPhase, setLastSync, setError, setIsInitializing,
    setInitLogs, setDivisionAdmins, setHistory,
    setTheme, setupYear, setupType, setSetupYear, setSetupType, setTeamsCount,
    setPlayersPerTeam, setCommishName, setCommishEmail, setCurrentTurn,
    setTurnIndex, setTurnOrder, setCoachReviewSnapshot,
    setIsAppReady
  });

  const updateCloudSettings = async (updates: Partial<{ rounds: number; theme: AppTheme; teamsCount: number; playersPerTeam: number; commishName: string; divisionAdmins: string[]; setupYear?: number; setupType?: string }>) => {
    if (!isAdmin || !divPath) return;
    try {
      // Split global vs division updates
      const globalUpdates: any = {};
      const divisionUpdates: any = { ...updates };
      
      if ('setupYear' in updates) {
        globalUpdates.setupYear = updates.setupYear;
        delete divisionUpdates.setupYear;
      }
      if ('setupType' in updates) {
        globalUpdates.setupType = updates.setupType;
        delete divisionUpdates.setupType;
      }

      if (Object.keys(globalUpdates).length > 0) {
        await setDoc(doc(db, 'config', 'system'), globalUpdates, { merge: true });
      }
      
      if (Object.keys(divisionUpdates).length > 0) {
        await setDoc(doc(db, divPath, 'settings', 'current'), divisionUpdates, { merge: true });
      }
    } catch (err) {
      handleFirestoreError(err, 'update', divPath);
    }
  };

  const updateCloudState = async (updates: Partial<{ currentTurn: { round: number; teamId: string } | null; turnIndex: number; turnOrder: string[]; phase: string }>) => {
    if (!isAdmin || !divPath) return;
    try {
      await setDoc(doc(db, divPath, 'state', 'turn'), updates, { merge: true });
    } catch (err) {
      handleFirestoreError(err, 'update', `${divPath}/state/turn`);
    }
  };

  // Persistence Effects (only local view stuff now)
  useEffect(() => localStorage.setItem('draft_view_mode', viewMode), [viewMode]);



  const availablePlayers = usePlayerFilter({ pickedPlayerIds: displayedPicks, searchTerm, players, rounds });


  // Sync Logic
  // Restored states

  const {
    syncFromSheets, startDraft, shareWithCoaches, autoAssignByLastName, clearPreDraft, confirmClearPreDraft,
    stopDrafting, confirmStopDrafting, totalReset, confirmTotalReset, disconnectSheet, confirmDisconnectSheet,
    cleanReload, addManualTeam, deleteTeam, addManualPlayer, handlePick, executePick, deployDivision,
    undoLastPick, assignToSlot
  } = useDraftActions({
    isAdmin: isAdmin, division, divPath, playersSheetUrl, teamsSheetUrl, rounds, teams, players, pickedPlayerIds, history, currentTurn, activeSlot, editingTeamId,
    setError, setIsSyncing, setPhase, setShowClearConfirm, setShowStopConfirm, setShowResetConfirm,
    setShowDisconnectConfirm, setShowConflictConfirm, setShowCoinFlipModal, setTiedTeamIds, setPendingPick, setActiveSlot,
    setLastSync, setPreDraftPicks, setHistory, setPlayersSheetUrl, setTeamsSheetUrl, setPlayers, setPickedPlayerIds,
    setShowAddPlayerModal, setEditingTeamId, setIsInitializing, setInitLogs,
    commishEmail, setCommishEmail,
    theme, updateCloudSettings, isSuperAdmin: isSuperAdmin, phase, turnIndex, turnOrder, namespaceId, getDivisionName, setupYear, setupType, currentUser
  });
  if (authLoading) return (
    <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-900 text-white gap-4">
      <BaseballLogo className="animate-bounce" />
      <div className="flex items-center gap-3">
        <RefreshCcw className="w-5 h-5 animate-spin text-blue-500" />
        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-slate-400">Loading League...</p>
      </div>
    </div>
  );

  // If we are admin and no season, force Architect
  if (isAdmin && !activeSeason) {
    // Show the board as usual, but the phase='setup' and isAdmin=true will trigger Architect overlay
  }

  if (currentUser && !activeSeason) return (
    <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-900 text-white gap-4 p-8 text-center">
      <BaseballLogo className="mb-4" />
      <h2 className="text-xl font-black uppercase tracking-tighter">No Active Season</h2>
      <p className="text-slate-400 text-sm max-w-xs mx-auto font-medium">The league commissioner hasn't set the active season yet. Check back soon!</p>
      {isAdmin && (
        <button 
          onClick={() => {
            // By setting activeSeason to a placeholder, we can trigger the setup
            setPhase('setup');
            setActiveSeason('INITIAL_SETUP');
          }}
          className="mt-6 px-6 py-3 bg-blue-600 text-white rounded-full font-black text-xs uppercase tracking-widest shadow-xl shadow-blue-500/20 active:scale-95 transition-all"
        >
          Initialize Board
        </button>
      )}
    </div>
  );

  if (!isAppReady) return <LoadingScreen />;

  return (
    <>
      <div className={`flex flex-col h-screen ${t.headerBg} ${t.headerText} font-sans overflow-hidden transition-colors`}>
      {/* Header */}
      <AppHeader
        t={t}
        activeSeason={activeSeason}
        setupYear={setupYear}
        setupType={setupType}
        isAdmin={isAdmin}
        isSuperAdmin={isSuperAdmin}
        isCommissioner={isCommissioner}
        isCoach={isCoach}
        setPhase={setPhase}
        division={division}
        setDivision={setDivision}
        getDivisionName={getDivisionName}
        phase={phase}
        realPhase={phase}
        syncFromSheets={syncFromSheets}
        isSyncing={isSyncing}
        playersSheetUrl={playersSheetUrl}
        teamsSheetUrl={teamsSheetUrl}
        disconnectSheet={disconnectSheet}
        autoAssignByLastName={autoAssignByLastName}
        clearPreDraft={clearPreDraft}
        startDraft={startDraft}
        currentUser={currentUser}
        handleLogout={handleLogout}
        handleLogin={handleLogin}
        history={history}
        undoLastPick={undoLastPick}
        stopDrafting={stopDrafting}
      />

      {(() => {
        const step1Done = players.length > 0;
        const step2Done = Object.keys(pickedPlayerIds).length > 0;
        const activeStep = !step1Done ? 1 : !step2Done ? 2 : 3;

        const syncPoolClass = activeStep === 1
          ? "flex items-center gap-1 px-3 py-2 bg-blue-600 text-white animate-pulse rounded-lg text-xs font-medium whitespace-nowrap active:scale-95"
          : "flex items-center gap-1 px-3 py-2 bg-slate-700 text-slate-400 rounded-lg text-xs font-medium whitespace-nowrap active:scale-95";
        const syncPoolLabel = step1Done ? "✓ Sync Pool" : "Sync Pool";

        const assignClass = activeStep === 2
          ? "flex items-center gap-1 px-3 py-2 bg-amber-500 text-amber-900 animate-pulse rounded-lg text-xs font-medium whitespace-nowrap active:scale-95"
          : "flex items-center gap-1 px-3 py-2 bg-slate-700 text-slate-400 rounded-lg text-xs font-medium whitespace-nowrap active:scale-95";
        const assignLabel = step2Done ? "✓ Assign Predraft" : "Assign Pre-draft";

        const startClass = activeStep === 3
          ? "flex items-center gap-1 px-3 py-2 bg-emerald-600 text-white animate-pulse rounded-lg text-xs font-medium whitespace-nowrap active:scale-95"
          : "flex items-center gap-1 px-3 py-2 bg-slate-700 text-slate-400 rounded-lg text-xs font-medium whitespace-nowrap active:scale-95";

        return (isCommissioner || isSuperAdmin) && 
         (phase === 'predraft' || 
          phase === 'commissioner_review') && (
          <div className="md:hidden flex items-center gap-2 px-3 py-2 bg-slate-900 border-b border-slate-800 overflow-x-auto flex-shrink-0">
            <button onClick={syncFromSheets} className={syncPoolClass}>
              {syncPoolLabel}
            </button>
            
            <button onClick={autoAssignByLastName} className={assignClass}>
              {assignLabel}
            </button>

            <button onClick={startDraft} className={startClass}>
              Start Draft
            </button>
          </div>
        );
      })()}

      {(isCommissioner || isSuperAdmin) && 
       phase === 'drafting' && (
        <div className="md:hidden flex items-center gap-2 px-3 py-2 bg-slate-900 border-b border-slate-800 overflow-x-auto flex-shrink-0">
          <button onClick={undoLastPick}
            className="flex items-center gap-1 px-3 py-2 bg-slate-800 text-slate-300 rounded-lg text-xs font-medium whitespace-nowrap active:scale-95">
            Undo Pick
          </button>
          <button onClick={stopDrafting}
            className="flex items-center gap-1 px-3 py-2 bg-red-800 text-white rounded-lg text-xs font-medium whitespace-nowrap active:scale-95">
            Stop Draft
          </button>
        </div>
      )}

      {/* Mobile Top Info Ticker */}
      <div className="md:hidden bg-slate-950 border-b border-slate-800 px-3 py-2 flex flex-col shrink-0 gap-1 z-10">
        <div className="flex justify-between items-center">
          <div className="flex items-center gap-1">
            <span className="text-[10px] font-black uppercase text-slate-400 font-mono">
              {phase === 'drafting' ? `ROUND ${currentTurn?.round || 1}` : 'DRAFT BOARD'}
            </span>
            <span className="text-[10px] text-slate-600 font-semibold">•</span>
            <span className="text-[10px] font-black uppercase text-amber-500">
              {getDivisionName(division)}
            </span>
          </div>
          {phase === 'drafting' && currentTurn && (
            <span className="text-[9px] bg-blue-600/15 text-blue-400 border border-blue-500/20 px-1.5 py-0.5 rounded font-black font-mono">
              PICK {currentTurn.round}.{turnIndex + 1}
            </span>
          )}
        </div>
        
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping" />
            <div className="text-xs leading-none">
              <span className="text-slate-500 uppercase tracking-wider text-[9px] font-bold block">On the clock</span>
              <span className="font-extrabold text-white text-xs truncate max-w-[155px] block">
                {currentTeam?.name || 'Waiting...'}
              </span>
            </div>
          </div>

          {phase === 'drafting' && (isAdmin || isCommissioner) && (
            <button
              onClick={() => setMobilePickOverlayOpen(true)}
              className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all shadow-md shadow-blue-600/20 active:scale-95 flex items-center gap-1.5"
            >
              Make Pick
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden relative pb-14 md:pb-0">
        <AnimatePresence>
            {/* Division Architect Overlay */}
            {phase === 'setup' && isAdmin && (
              <DivisionSetup 
                division={division}
                setupYear={setupYear}
                setSetupYear={setSetupYear}
                setupType={setupType}
                setSetupType={setSetupType}
                playersSheetUrl={playersSheetUrl}
                setPlayersSheetUrl={setPlayersSheetUrl}
                teamsSheetUrl={teamsSheetUrl}
                setTeamsSheetUrl={setTeamsSheetUrl}
                teamsCount={teamsCount}
                setTeamsCount={setTeamsCount}
                playersPerTeam={playersPerTeam}
                setPlayersPerTeam={setPlayersPerTeam}
                commishName={commishName}
                setCommishName={setCommishName}
                commishEmail={commishEmail}
                setCommishEmail={setCommishEmail}
                divisionAdmins={divisionAdmins}
                updateCloudSettings={updateCloudSettings}
                deployDivision={deployDivision}
                currentUser={currentUser}
                isInitializing={isInitializing}
                initLogs={initLogs}
                error={error}
                divPath={divPath}
                phase={phase}
                isSuperAdmin={isSuperAdmin}
              />
            )}
        </AnimatePresence>

        <div className="hidden md:flex">
          <Sidebar
            t={t}
            sidebarWidth={sidebarWidth}
            setSidebarWidth={setSidebarWidth}
            isResizing={isResizing}
            setIsResizing={setIsResizing}
            viewMode={viewMode}
            setViewMode={setViewMode}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            availablePlayers={availablePlayers}
            players={players}
            pickedPlayerIds={displayedPicks}
            setPickedPlayerIds={setPickedPlayerIds}
            selectedPlayer={selectedPlayer}
            setSelectedPlayer={setSelectedPlayer}
            phase={phase}
            isAdmin={isAdmin}
            isSuperAdmin={isSuperAdmin}
            isCommissioner={isCommissioner}
            isCoach={isCoach}
            rounds={rounds}
            activeSlot={activeSlot}
            currentTurn={currentTurn}
            turnIndex={turnIndex}
            turnOrder={turnOrder}
            setPendingPick={setPendingPick}
            setShowConflictConfirm={setShowConflictConfirm}
            executePick={executePick}
            division={division}
            setShowAddPlayerModal={setShowAddPlayerModal}
            isSyncing={isSyncing}
            teams={teams}
            getPlayerConflict={getPlayerConflict}
            handlePick={handlePick}
            assignedTeam={assignedTeam}
            syncFromSheets={syncFromSheets}
          />
        </div>

        {/* Mobile Player Pool view */}
        {mobileActiveTab === 'pool' && (
          <div className="flex-1 flex flex-col md:hidden overflow-hidden bg-slate-950 text-white p-3 space-y-3 pb-14">
            {/* Search and stats bar */}
            <div className="space-y-2 shrink-0">
              <div className="relative flex items-center bg-slate-900 border border-slate-800 rounded-xl">
                <Search className="absolute left-3 w-4 h-4 text-slate-400" />
                <input 
                  type="text" 
                  style={{ fontSize: '16px' }}
                  placeholder="Search name, 'pitch', or 'mon'..."
                  className="w-full text-xs bg-transparent rounded-xl py-2.5 pl-10 pr-3 focus:outline-none text-slate-100 placeholder:text-slate-500 font-semibold"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
              <div className="flex justify-between items-center text-[10px] font-black uppercase text-slate-400 tracking-wider">
                <span>{availablePlayers.length} Prospects Available</span>
              </div>
            </div>

            {/* Scrollable Player Card List */}
            <div className="flex-1 overflow-y-auto space-y-2 pb-6 custom-scrollbar">
              {availablePlayers.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center text-slate-500">
                  <span className="text-2xl mb-1">⚾️</span>
                  <span className="text-[10px] font-black uppercase tracking-widest">No matching players</span>
                </div>
              ) : (
                availablePlayers.map((player) => {
                  const rank = players.findIndex(p => p.id === player.id) + 1;
                  const activeConflictDay = getPlayerConflict(player);

                  return (
                    <div
                      key={player.id}
                      onClick={() => {
                        if (isAdmin && phase === 'drafting' && currentTurn) {
                          handlePick(player.id);
                        } else {
                          setSelectedPlayer(player);
                        }
                      }}
                      className={`p-3 bg-white border ${activeConflictDay ? 'border-red-500' : 'border-slate-200'} rounded-xl relative transition-all active:scale-[0.98] cursor-pointer`}
                    >
                      {activeConflictDay && (
                        <div className="absolute top-3 right-3 bg-red-650 text-white rounded-full p-0.5 shadow-lg" title={`Practice Conflict: ${activeConflictDay}`}>
                          <AlertCircle className="w-3 h-3 text-red-100" />
                        </div>
                      )}
                      
                      <div className="flex justify-between items-start mb-2">
                        <div>
                          <div className="text-[9px] font-black text-blue-400 uppercase tracking-tight flex items-center gap-1.5 mb-1">
                            <span className={`px-1.5 py-0.5 rounded ${player.availability && player.availability.toLowerCase() !== 'none' && player.availability.trim() !== '' ? 'bg-red-500/10 text-red-400 border border-red-500/20' : 'bg-emerald-500/10 text-emerald-400'}`}>
                              {player.availability && player.availability.toLowerCase() !== 'none' && player.availability.trim() !== '' 
                                ? player.availability.toUpperCase() 
                                : 'ANY DAY'}
                            </span>
                            <span>#{rank} • Projected Round {player.projectedRound}</span>
                          </div>
                          
                          <span className="text-xs font-black text-slate-900 uppercase block tracking-wide">
                            {player.name}
                            {player.newToDivision && player.newToDivision.toLowerCase().includes('new to') && (
                              <span className="ml-1 bg-orange-500/15 text-orange-400 text-[8px] px-1.5 py-0.5 rounded font-black uppercase tracking-wider">NEW</span>
                            )}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-xs font-mono font-black text-rose-400">
                            {player.overall.toFixed(2)} OVR
                          </span>
                        </div>
                      </div>

                      {/* Display player core metrics */}
                      <div className="grid grid-cols-6 pt-2 border-t border-slate-200 gap-1 text-center">
                        <div>
                          <p className="text-[6px] uppercase font-black text-slate-500">HIT</p>
                          <p className="text-[9px] font-black text-slate-900">{Math.round((player.powerH + player.contactH)/2)}</p>
                        </div>
                        <div>
                          <p className="text-[6px] uppercase font-black text-slate-500">FIELD</p>
                          <p className="text-[9px] font-black text-slate-900">{Math.round((player.infieldF + player.outfieldF)/2)}</p>
                        </div>
                        <div>
                          <p className="text-[6px] uppercase font-black text-slate-500">THROW</p>
                          <p className="text-[9px] font-black text-slate-900">{Math.round((player.accuracyT + player.powerT)/2)}</p>
                        </div>
                        <div>
                          <p className="text-[6px] uppercase font-black text-slate-500">RUN</p>
                          <p className="text-[9px] font-black text-slate-900">{Math.round((player.speedB + player.aggrB)/2)}</p>
                        </div>
                        <div>
                          <p className="text-[6px] uppercase font-black text-slate-500">PITCH</p>
                          <p className="text-[9px] font-black text-slate-900">
                            {player.speedP > 0 || player.strikesP > 0 || player.pitcherStatus.toLowerCase().includes('yes') || player.pitcherStatus.toLowerCase().includes('pitch') ? Math.round((player.speedP + player.strikesP)/2) : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-[6px] uppercase font-black text-slate-500">CATCH</p>
                          <p className={`text-[9px] font-black ${player.isCatcher === 'Yes' ? 'text-emerald-600' : 'text-slate-900'}`}>
                            {player.isCatcher === 'Yes' ? 'YES' : 'NO'}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Main Board */}
        <div className={`flex flex-col flex-1 overflow-hidden ${mobileActiveTab === 'board' ? 'flex' : 'hidden md:flex'}`}>
          <DraftBoardGrid
            t={t}
            phase={phase}
            currentTurn={currentTurn}
            teams={teams}
            isSyncing={isSyncing}
            division={division}
            setDivision={setDivision}
            rounds={rounds}
            isAdmin={isAdmin}
            isSuperAdmin={isSuperAdmin}
            isCommissioner={isCommissioner}
            isCoach={isCoach}
            activeSlot={activeSlot}
            setEditingTeamId={setEditingTeamId}
            editingTeamId={editingTeamId}
            divPath={divPath}
            deleteTeam={deleteTeam}
            updateCloudSettings={updateCloudSettings}
            pickedPlayerIds={displayedPicks}
            players={players}
            movingPick={movingPick}
            setMovingPick={setMovingPick}
            setActiveSlot={setActiveSlot}
            addManualTeam={addManualTeam}
            turnOrder={turnOrder}
            turnIndex={turnIndex}
          />
        </div>
      </div>
    </div>

        <ConfirmationModals
          showStopConfirm={showStopConfirm}
          setShowStopConfirm={setShowStopConfirm}
          confirmStopDrafting={confirmStopDrafting}
          showResetConfirm={showResetConfirm}
          setShowResetConfirm={setShowResetConfirm}
          cleanReload={cleanReload}
          confirmTotalReset={confirmTotalReset}
          showClearConfirm={showClearConfirm}
          setShowClearConfirm={setShowClearConfirm}
          confirmClearPreDraft={confirmClearPreDraft}
          showDisconnectConfirm={showDisconnectConfirm}
          setShowDisconnectConfirm={setShowDisconnectConfirm}
          confirmDisconnectSheet={confirmDisconnectSheet}
          showConflictConfirm={showConflictConfirm}
          setShowConflictConfirm={setShowConflictConfirm}
          showCoinFlipModal={showCoinFlipModal}
          setShowCoinFlipModal={setShowCoinFlipModal}
          tiedTeamIds={tiedTeamIds}
          teams={teams}
          updateCloudState={updateCloudState}
          currentTurn={currentTurn}
          pendingPick={pendingPick}
          setPendingPick={setPendingPick}
          getPlayerConflict={getPlayerConflict}
          players={players}
          assignedTeam={assignedTeam}
          handlePick={handlePick}
        />

    <AnimatePresence>
      {selectedPlayer && (
        <PlayerModal 
          selectedPlayer={selectedPlayer} 
          setSelectedPlayer={setSelectedPlayer} 
          players={players} 
          t={t} 
        />
      )}
    </AnimatePresence>
    
      <AddPlayerModal 
        showAddPlayerModal={showAddPlayerModal}
        setShowAddPlayerModal={setShowAddPlayerModal}
        addManualPlayer={addManualPlayer}
        division={division}
      />

      <LoginOverlay 
        authLoading={authLoading}
        isAdmin={isAdmin}
        isCommissioner={isCommissioner}
        isCoach={isCoach}
        phase={phase}
        loginView={loginView}
        setLoginView={setLoginView}
        isSuperAdmin={isSuperAdmin}
        division={division}
        setDivision={setDivision}
        setupYear={setupYear}
        setupType={setupType}
        getDivisionName={getDivisionName}
        handleLogin={handleLogin}
        verifyEmail={verifyEmail}
        authError={authError}
        setAuthError={setAuthError}
      />

      <MobileBottomNav activeTab={mobileActiveTab} setActiveTab={setMobileActiveTab} />

      <MobilePickOverlay
        isOpen={mobilePickOverlayOpen}
        onClose={() => setMobilePickOverlayOpen(false)}
        availablePlayers={availablePlayers}
        players={players}
        currentTurn={currentTurn}
        currentTeam={currentTeam}
        handlePick={handlePick}
        getPlayerConflict={getPlayerConflict}
      />
    </>
  );
}
