import { useEffect } from 'react';
import { db, collection, doc, onSnapshot } from '../lib/firebase';
import { Player, Team, DivisionAdmin, DraftPhase } from '../types';

interface UseFirebaseSyncProps {
  activeSeason: string | null;
  setActiveSeason: (v: string | null) => void;
  namespaceId: string;
  divPath: string;
  division: string;
  setPlayers: (v: any[]) => void;
  setTeams: (v: any[]) => void;
  setPickedPlayerIds: (v: Record<string, string>) => void;
  setPlayersSheetUrl: (v: string) => void;
  setTeamsSheetUrl: (v: string) => void;
  setRounds: (v: number) => void;
  setPhase: (v: DraftPhase) => void;
  setLastSync: (v: string | null) => void;
  setError: (v: string | null) => void;
  setIsInitializing: (v: boolean) => void;
  setInitLogs: (v: string[]) => void;
  setDivisionAdmins: (v: DivisionAdmin[]) => void;
  setHistory: (v: any[]) => void;
  setTheme: (v: any) => void;
  setupYear: number;
  setupType: 'SPRING' | 'FALL';
  setSetupYear: (v: number) => void;
  setSetupType: (v: 'SPRING' | 'FALL') => void;
  setTeamsCount: (v: number) => void;
  setPlayersPerTeam: (v: number) => void;
  setCommishName: (v: string) => void;
  setCommishEmail: (v: string) => void;
  setCurrentTurn: (v: any) => void;
  setTurnIndex: (v: number) => void;
  setTurnOrder: (v: string[]) => void;
  setCoachReviewSnapshot: (v: Record<string, string> | null) => void;
  setIsAppReady: (v: boolean) => void;
}

export function useFirebaseSync({
  activeSeason, setActiveSeason,
  namespaceId, divPath, division,
  setPlayers, setTeams, setPickedPlayerIds, setPlayersSheetUrl, setTeamsSheetUrl,
  setRounds, setPhase, setLastSync, setError, setIsInitializing,
  setInitLogs, setDivisionAdmins, setHistory,
  setTheme, setupYear, setupType, setSetupYear, setSetupType, setTeamsCount,
  setPlayersPerTeam, setCommishName, setCommishEmail, setCurrentTurn,
  setTurnIndex, setTurnOrder, setCoachReviewSnapshot,
  setIsAppReady
}: UseFirebaseSyncProps) {
  // 1. Sync GLOBAL Active Season Config
  useEffect(() => {
    // A. Listen for Firestore Config Changes (Global)
    const unsubSystem = onSnapshot(doc(db, 'config', 'system'), (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        const id = data.activeSeasonId;
        if (id && id !== activeSeason) {
          console.log("[HQ] Global Season Change Detected:", id);
          setActiveSeason(id);
          localStorage.setItem('active_season', id);
        }
        
        // Sync global setup info if present, but only if they differ from current state
        if (data.setupYear && data.setupYear !== setupYear) {
          setSetupYear(data.setupYear);
        }
        if (data.setupType && data.setupType !== setupType) {
          setSetupType(data.setupType);
        }
        
        // If there's no active season at all, the app can be marked ready immediately
        if (!id) {
          setIsAppReady(true);
        }
      } else {
        setIsAppReady(true);
      }
    }, (err) => {
      console.warn("Global config listener permission issue (ignoring):", err);
      setIsAppReady(true);
    });

    // B. Listen for Cross-Tab localStorage changes
    const syncTabs = (e: StorageEvent) => {
      if (e.key === 'active_season' && e.newValue && e.newValue !== activeSeason) {
        console.log("[Local] Cross-tab Season Sync:", e.newValue);
        setActiveSeason(e.newValue);
      }
    };
    window.addEventListener('storage', syncTabs);

    return () => {
      unsubSystem();
      window.removeEventListener('storage', syncTabs);
    };
  }, [activeSeason, setActiveSeason, setupYear, setupType, setSetupYear, setSetupType, setIsAppReady]);

  // Firebase Real-time Sync (Namespaced Isolation)
  useEffect(() => {
    if (!namespaceId || !divPath) return;

    console.log(`[Namespace] Mounting: ${namespaceId}`);
    setIsAppReady(false); // Set to loading while we load the new division's data

    // Clean Slate state reset
    setPlayers([]);
    setTeams([]);
    setPickedPlayerIds({});
    setPlayersSheetUrl('');
    setTeamsSheetUrl('');
    setRounds(1);
    setPhase('setup');
    setLastSync(null);
    setError(null);
    setIsInitializing(false);
    setInitLogs([]);
    setDivisionAdmins([]);
    setHistory([]);
    setTeamsCount(6);
    setPlayersPerTeam(12);
    setCommishName('');
    setCommishEmail('');
    setSetupYear(new Date().getFullYear());
    setSetupType('SPRING');

    const url = new URL(window.location.href);
    url.searchParams.set('div', division);
    window.history.replaceState({}, '', url.toString());

    // 1. Division Admins
    const unsubAdmins = onSnapshot(collection(db, divPath, 'admins'), (snapshot) => {
      const admins: DivisionAdmin[] = [];
      snapshot.forEach(doc => {
        admins.push({
          name: doc.data().name || doc.id,
          email: doc.id
        });
      });
      setDivisionAdmins(admins);
    }, (err) => {
      console.warn("Permission issue (likely unprovisioned namespace):", err);
    });

    // 2. Settings & Phase
    const unsubSettings = onSnapshot(doc(db, divPath, 'settings', 'current'), (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        setPlayersSheetUrl(data.playersSheetUrl || '');
        setTeamsSheetUrl(data.teamsSheetUrl || '');
        setRounds(data.rounds || 1);
        setPhase(data.phase || 'setup');
        setTheme(data.theme || 'classic');
        setLastSync(data.lastSync || null);

        // Load setup persistence
        if (data.setupYear) setSetupYear(data.setupYear);
        if (data.setupType) setSetupType(data.setupType);
        if (data.teamsCount) setTeamsCount(data.teamsCount);
        if (data.playersPerTeam) setPlayersPerTeam(data.playersPerTeam);
        if (data.commishName) setCommishName(data.commishName);
        if (data.commishEmail) setCommishEmail(data.commishEmail);
        if (data.coachReviewSnapshot) setCoachReviewSnapshot(data.coachReviewSnapshot);
        else setCoachReviewSnapshot(null);

      } else {
        setPhase('setup');
      }
      setIsAppReady(true);
    }, (err) => {
      console.warn("Settings error:", err);
      setIsAppReady(true);
    });

    // 3. Teams
    const unsubTeams = onSnapshot(collection(db, divPath, 'teams'), (snapshot) => {
      const list: Team[] = [];
      snapshot.forEach(doc => list.push(doc.data() as Team));
      setTeams(list.sort((a, b) => parseInt(a.id) - parseInt(b.id)));
    }, (err) => console.warn("Teams error:", err));

    // 4. Players
    const unsubPlayers = onSnapshot(collection(db, divPath, 'players'), (snapshot) => {
      const list: Player[] = [];
      snapshot.forEach(doc => list.push(doc.data() as Player));
      setPlayers(list.sort((a, b) => b.overall - a.overall));
    }, (err) => console.warn("Players error:", err));

    // 5. Picks
    const unsubPicks = onSnapshot(collection(db, divPath, 'picks'), (snapshot) => {
      const map: Record<string, string> = {};
      snapshot.forEach(doc => {
        const data = doc.data();
        map[`${data.round}-${data.teamId}`] = data.playerId;
      });
      setPickedPlayerIds(map);
    }, (err) => console.warn("Picks error:", err));

    // 6. State (Turn)
    const unsubState = onSnapshot(doc(db, divPath, 'state', 'turn'), (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        setCurrentTurn(data.currentTurn || null);
        setTurnIndex(data.turnIndex || 0);
        setTurnOrder(data.turnOrder || []);
      }
    }, (err) => console.warn("State error:", err));

    // 7. History
    const unsubHistory = onSnapshot(collection(db, divPath, 'history'), (snapshot) => {
      const h: any[] = [];
      snapshot.forEach(doc => h.push(doc.data()));
      setHistory(h.sort((a, b) => a.timestamp - b.timestamp));
    }, (err) => console.warn("History error:", err));

    return () => {
      console.log(`[Namespace] Unmounting: ${namespaceId}`);
      unsubAdmins();
      unsubSettings();
      unsubTeams();
      unsubPlayers();
      unsubPicks();
      unsubState();
      unsubHistory();
    };
  }, [
    namespaceId, divPath, division, setPlayers, setTeams, setPickedPlayerIds,
    setPlayersSheetUrl, setTeamsSheetUrl, setRounds, setPhase, setLastSync, setError, setIsInitializing,
    setInitLogs, setDivisionAdmins, setHistory, setTheme, setSetupYear,
    setSetupType, setTeamsCount, setPlayersPerTeam, setCommishName, setCommishEmail,
    setCurrentTurn, setTurnIndex, setTurnOrder, setIsAppReady
  ]);
}
