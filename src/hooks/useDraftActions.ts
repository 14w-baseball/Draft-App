import { User } from 'firebase/auth';
import React from 'react';
import { writeBatch, doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { ProcessedPlayer as Player, processRoster, fetchSheetData, RawTeamRow } from '../services/sheetsService';
import { determineRoundOrder, getNextTurn } from '../services/draftLogic';
import { Team, AppTheme } from '../types';

export interface ManualPlayerInput {
  name: string;
  rating: number;
}

export interface HistoryEntry {
  pickedPlayerIds: Record<string, string>;
  currentTurn: { round: number; teamId: string } | null;
  turnIndex: number;
  turnOrder: string[];
  phase: string;
}

interface UseDraftActionsProps {
  theme: AppTheme;
  updateCloudSettings: (v: any) => Promise<void>;
  isSuperAdmin: boolean;
  phase: string;
  turnIndex: number;
  turnOrder: string[];
  namespaceId: string;
  getDivisionName: (div: string) => string;
  setupYear: number;
  setupType: string;
  currentUser: User | null;
  isAdmin: boolean;
  division: string;
  divPath: string;
  playersSheetUrl: string;
  teamsSheetUrl: string;
  rounds: number;
  teams: Team[];
  players: Player[];
  pickedPlayerIds: Record<string, string>;
  history: HistoryEntry[];
  currentTurn: { round: number; teamId: string } | null;
  activeSlot: { round: number; teamId: string } | null;
  editingTeamId: string | null;
  commishEmail: string;
  setCommishEmail: (v: string) => void;
  
  setError: (v: string | null) => void;
  setIsSyncing: (v: boolean) => void;
  setPhase: (v: string) => void;
  setShowClearConfirm: (v: boolean) => void;
  setShowStopConfirm: (v: boolean) => void;
  setShowResetConfirm: (v: boolean) => void;
  setShowDisconnectConfirm: (v: boolean) => void;
  setShowConflictConfirm: (v: boolean) => void;
  setShowCoinFlipModal: (v: boolean) => void;
  setTiedTeamIds: (v: string[]) => void;
  setPendingPick: (v: { playerId: string; round: number; teamId: string } | null) => void;
  setActiveSlot: (v: { round: number; teamId: string } | null) => void;
  setLastSync: (v: string | null) => void;
  setPreDraftPicks: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setHistory: React.Dispatch<React.SetStateAction<HistoryEntry[]>>;
  setPlayersSheetUrl: (v: string) => void;
  setTeamsSheetUrl: (v: string) => void;
  setPlayers: (v: Player[]) => void;
  setPickedPlayerIds: (v: Record<string, string>) => void;
  setShowAddPlayerModal: (v: boolean) => void;
  setEditingTeamId: (v: string | null) => void;
  setIsInitializing: (v: boolean) => void;
  setInitLogs: React.Dispatch<React.SetStateAction<string[]>>;
}

export function useDraftActions({
  isAdmin, division, divPath, playersSheetUrl, teamsSheetUrl, rounds, teams, players, pickedPlayerIds, history, currentTurn, activeSlot, editingTeamId,
  setError, setIsSyncing, setPhase, setShowClearConfirm, setShowStopConfirm, setShowResetConfirm,
  setShowDisconnectConfirm, setShowConflictConfirm, setShowCoinFlipModal, setTiedTeamIds, setPendingPick, setActiveSlot,
  setLastSync, setPreDraftPicks, setHistory, setPlayersSheetUrl, setTeamsSheetUrl, setPlayers, setPickedPlayerIds,
  setShowAddPlayerModal, setEditingTeamId, setIsInitializing, setInitLogs,
  commishEmail, setCommishEmail,
  theme, updateCloudSettings, isSuperAdmin, phase, turnIndex, turnOrder, namespaceId, getDivisionName, setupYear, setupType, currentUser
}: UseDraftActionsProps) {

  const syncFromSheets = async (reset = true) => {
    if (!playersSheetUrl) {
      setError("Please provide at least the Players CSV URL.");
      return;
    }
    if (!isAdmin) {
      setError("You must be logged in as an administrator to sync data.");
      return;
    }
    
    setIsSyncing(true);
    setError(null);
    try {
      console.log("Starting sync with URLs:", playersSheetUrl, teamsSheetUrl);
      const fetched = await fetchSheetData(playersSheetUrl, teamsSheetUrl);
      
      const rawData = fetched.players;
      if (rawData.length === 0) {
        throw new Error("No players found in the sheet. Make sure headers like 'Player Name' exist.");
      }

      console.log(`Found ${rawData.length} players. Processing...`);
      const processed = processRoster(rawData, rounds || 1);
      
      // Atomic sync: 
      // 1. Identify what to delete (orphans)
      // 2. Identify what to update/add
      // 3. We use batches to ensure we don't have partial state as much as possible
      
      // Sync Teams if available natively from the sheet
      if (fetched.teams && fetched.teams.length > 0) {
        console.log(`Found ${fetched.teams.length} teams. Updating team records...`);
        const teamBatch = writeBatch(db);
        
        // Map new teams
        const newTeamIds = new Set(fetched.teams.map((_, i) => (i + 1).toString()));
        const orphans = teams.filter(t => !newTeamIds.has(t.id));

        for (let i = 0; i < fetched.teams.length; i++) {
            const teamId = (i + 1).toString();
            const teamData = fetched.teams[i];
            if (teamData) {
               teamBatch.set(doc(db, `${divPath}/teams`, teamId), {
                  id: teamId,
                  name: teamData.name || `Team ${i+1}`,
                  owner: teamData.coaches || 'TBD Coach',
                  practiceDay: teamData.practiceDay || 'TBD',
                  coachEmails: teamData.coachEmails || [],
               }, { merge: true });
            }
        }

        // Delete orphans
        orphans.forEach(t => {
          teamBatch.delete(doc(db, `${divPath}/teams`, t.id));
        });

        await teamBatch.commit();
      }

      // Sync Players (Safe Differential Sync)
      const newPlayerIds = new Set(processed.map(p => p.id));
      const orphans = players.filter(p => !newPlayerIds.has(p.id));
      
      console.log(`Sync Stats: ${processed.length} to update, ${orphans.length} to remove.`);

      // Step 1: Upsert new/updated players
      const CHUNK_SIZE = 450;
      for (let i = 0; i < processed.length; i += CHUNK_SIZE) {
        const chunk = processed.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach(p => {
          batch.set(doc(db, `${divPath}/players`, p.id), p);
        });
        await batch.commit();
      }

      // Step 2: Remove orphans ONLY after new ones are successfully written
      if (orphans.length > 0) {
        for (let i = 0; i < orphans.length; i += CHUNK_SIZE) {
          const chunk = orphans.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          chunk.forEach(p => {
            batch.delete(doc(db, `${divPath}/players`, p.id));
          });
          await batch.commit();
        }
      }

      if (reset) {
        await setDoc(doc(db, `${divPath}/settings`, 'current'), {
          playersSheetUrl,
          teamsSheetUrl,
          rounds,
          phase: 'commissioner_review',
          theme,
          lastSync: new Date().toLocaleTimeString()
        }, { merge: true });
      }

      setLastSync(new Date().toLocaleTimeString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
      console.error(err);
    } finally {
      setIsSyncing(false);
    }
  };

  const lockDraftBoard = async () => {
    // Phase removed
  };

  const startDraft = async () => {
    if (!isAdmin) return;
    // Snapshot the picks before drafting starts
    setPreDraftPicks({ ...pickedPlayerIds });
    
    // Round 1 order is based on total cumulative scores of the pre-draft assignments
    const firstOrder = determineRoundOrder(1, teams, pickedPlayerIds, players);
    const firstPick = getNextTurn({
      pickedPlayerIds,
      currentRound: 1,
      currentTurnIndex: 0,
      turnOrder: firstOrder
    }, teams, players, rounds);
    
    let finalPhase = 'drafting';
    let finalTurn = null;
    let finalTurnIndex = 0;
    let finalTurnOrder = firstOrder;

    if (firstPick) {
      finalTurnOrder = firstPick.turnOrder;
      finalTurn = { round: firstPick.round, teamId: firstPick.teamId };
      finalTurnIndex = firstPick.turnIndex;

      if (firstPick.isTied && firstPick.tiedTeamIds) {
        setTiedTeamIds(firstPick.tiedTeamIds);
        setShowCoinFlipModal(true);
      }
    } else {
      finalPhase = 'complete';
    }

    const batch = writeBatch(db);
    batch.update(doc(db, `${divPath}/settings`, 'current'), { phase: finalPhase });
    batch.set(doc(db, `${divPath}/state`, 'turn'), {
      currentTurn: finalTurn,
      turnIndex: finalTurnIndex,
      turnOrder: finalTurnOrder
    });
    await batch.commit();
    setActiveSlot(null);
  };

  const shareWithCoaches = async () => {
    if (!isAdmin) return;
    try {
      await updateCloudSettings({ phase: 'coach_review' });
      setPhase('coach_review');
      
      // Trigger Mailto for coaches
      const emails = teams.flatMap(t => t.coachEmails || []).join(',');
      const divName = getDivisionName(division);
      const url = window.location.origin + '?div=' + division;
      const subject = `14th Ward ${divName} Draft Board - Ready for Coach Review`;
      const body = `Hi Coaches,\n\nThe ${divName} draft board is now ready for your review. Please visit the link below and identify yourself with your registered email to access player insights.\n\nLink: ${url}\n\nGood luck!`;
      
      window.location.href = `mailto:${emails}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    } catch (err) {
      console.error(err);
    }
  };

  const autoAssignByLastName = async () => {
    if (!isAdmin) return;
    const newPicks: Record<string, string> = { ...pickedPlayerIds };
    let assignedCount = 0;
    const assignedPlayerIds = new Set(Object.values(pickedPlayerIds));

    // Batch for Firestore persistence
    const batch = writeBatch(db);

    teams.forEach(team => {
      // Check both coach name and team name
      const textToSearch = `${team.owner} / ${team.name}`;
      
      // Split by common separators for coaching pairs: /, &, +, or "and"
      const parts = textToSearch.split(/[/&+]|\band\b/i);
      
      const lastNames = new Set<string>();
      parts.forEach(part => {
        const trimmed = part.trim();
        // Skip placeholders
        if (!trimmed || /^coach [a-z]$/i.test(trimmed) || /^team \d+$/i.test(trimmed)) return;
        
        // Extract the last name from this part
        const names = trimmed.split(/\s+/);
        const lastName = names[names.length - 1]?.toLowerCase();
        if (lastName && lastName.length >= 2) {
          lastNames.add(lastName);
        }
      });

      if (lastNames.size === 0) return;

      players.forEach(player => {
        // Skip if already assigned anywhere
        if (assignedPlayerIds.has(player.id)) return;

        const playerLastName = player.name.trim().split(/\s+/).pop()?.toLowerCase();
        
        if (playerLastName && lastNames.has(playerLastName)) {
          // Find the first available round for this team starting from their projected round
          let targetRound = player.projectedRound;
          while (targetRound <= rounds) {
            const pickKey = `${targetRound}-${team.id}`;
            if (!newPicks[pickKey]) {
              newPicks[pickKey] = player.id;
              assignedPlayerIds.add(player.id);
              assignedCount++;
              
              // Add to batch for persistent sync
              batch.set(doc(db, `${divPath}/picks`, pickKey), {
                round: targetRound,
                teamId: team.id,
                playerId: player.id
              });
              break;
            }
            targetRound++;
          }
        }
      });
    });

    if (assignedCount > 0) {
      await batch.commit();
      alert(`Successfully auto-assigned ${assignedCount} family members to their teams.`);
    } else {
      alert("No matches found. Ensure Coach/Team names (e.g. 'Lebel / Oliver') match Player last names.");
    }
  };

  const clearPreDraft = () => {
    setShowClearConfirm(true);
  };

  const confirmClearPreDraft = async () => {
    if (!isAdmin) return;
    const batch = writeBatch(db);
    // Delete all current picks
    Object.keys(pickedPlayerIds).forEach(key => {
      batch.delete(doc(db, `${divPath}/picks`, key));
    });
    // Reset turn state to round 1, turn 0
    batch.set(doc(db, `${divPath}/state`, 'turn'), {
      currentTurn: null,
      turnIndex: 0,
      turnOrder: []
    });
    // Revert phase if it was mistakenly advanced
    batch.update(doc(db, `${divPath}/settings`, 'current'), {
      phase: 'commissioner_review'
    });
    
    await batch.commit();
    setShowClearConfirm(false);
  };

  const stopDrafting = () => {
    if (!isAdmin) return;
    setShowStopConfirm(true);
  };

  const confirmStopDrafting = async () => {
    if (!isAdmin) return;
    const batch = writeBatch(db);
    // Revert to commissioner review
    batch.update(doc(db, `${divPath}/settings`, 'current'), { phase: 'commissioner_review' });
    batch.update(doc(db, `${divPath}/state`, 'turn'), { currentTurn: null, turnIndex: 0 });
    await batch.commit();
    setHistory([]);
    setShowStopConfirm(false);
  };

  const totalReset = () => {
    if (!isAdmin) return;
    setShowResetConfirm(true);
  };

  const confirmTotalReset = async () => {
    if (!isAdmin) return;
    try {
      const batch = writeBatch(db);
      // Nuke settings and state
      batch.update(doc(db, `${divPath}/settings`, 'current'), { phase: 'setup', playersSheetUrl: '', teamsSheetUrl: '', rounds: 1, lastSync: null });
      batch.update(doc(db, `${divPath}/state`, 'turn'), { currentTurn: null, turnIndex: 0, turnOrder: [] });
      
      // In a real high-volume app, you'd use a cloud function or recursive delete.
      // For this app, we'll delete what we have in memory.
      players.forEach(p => batch.delete(doc(db, `${divPath}/players`, p.id)));
      teams.forEach(t => batch.delete(doc(db, `${divPath}/teams`, t.id)));
      Object.keys(pickedPlayerIds).forEach(key => batch.delete(doc(db, `${divPath}/picks`, key)));
      
      await batch.commit();
      window.location.reload();
    } catch (err) {
      setError("Failed to reset division data.");
      console.error(err);
    }
  };

  const disconnectSheet = async () => {
    if (!isSuperAdmin) return;
    setShowDisconnectConfirm(true);
  };

  const confirmDisconnectSheet = async () => {
    if (!isSuperAdmin) return;
    
    try {
      const batch = writeBatch(db);
      
      // Clear Phase and URLs
      batch.update(doc(db, `${divPath}/settings`, 'current'), { phase: 'setup', playersSheetUrl: '', teamsSheetUrl: '', lastSync: null });
      batch.update(doc(db, `${divPath}/state`, 'turn'), { currentTurn: null, turnIndex: 0, turnOrder: [] });
      
      players.forEach(p => batch.delete(doc(db, `${divPath}/players`, p.id)));
      Object.keys(pickedPlayerIds).forEach(key => batch.delete(doc(db, `${divPath}/picks`, key)));
      
      await batch.commit();
      
      setPhase('setup');
      setPlayersSheetUrl('');
      setTeamsSheetUrl('');
      setPlayers([]);
      setPickedPlayerIds({});
      setPreDraftPicks({});
      setHistory([]);
      setShowDisconnectConfirm(false);
      
    } catch (err) {
      console.error(err);
      alert('Failed to disconnect sheet.');
      setShowDisconnectConfirm(false);
    }
  };

  const cleanReload = async () => {
    setPlayers([]);
    setPickedPlayerIds({});
    setHistory([]);
    setPreDraftPicks({});
    setLastSync(null);
    setPhase('setup');
    setShowResetConfirm(false);
    // Directly trigger a fresh sync if playersSheetUrl exists
    if (playersSheetUrl) {
      await syncFromSheets(true);
    }
  };

  const addManualTeam = async () => {
    if (!isAdmin || !divPath) return;
    const nextId = (teams.length + 1).toString();
    try {
      await setDoc(doc(db, `${divPath}/teams`, nextId), {
        id: nextId,
        name: `Team ${nextId}`,
        owner: 'TBD Coach',
        practiceDay: 'TBD',
        coachEmails: []
      });
    } catch (e) { console.error(e); }
  };

  
  const deleteTeam = async (teamId: string, teamName: string) => {
    if (!isAdmin || !divPath) return;
    
    try {
      const batch = writeBatch(db);
      
      // Delete team document
      // Path: namespaces/{namespaceId}/teams/{teamId}
      const teamRef = doc(db, `${divPath}/teams`, teamId);
      batch.delete(teamRef);
      
      // Delete associated picks
      Object.keys(pickedPlayerIds).forEach(key => {
        const parts = key.split('-');
        if (parts.length === 2 && parts[1] === teamId) {
          const pickRef = doc(db, `${divPath}/picks`, key);
          batch.delete(pickRef);
        }
      });
      
      await batch.commit();
      if (editingTeamId === teamId) setEditingTeamId(null);
    } catch (err) {
      console.error("Delete team failed:", err);
      const msg = err instanceof Error ? err.message : "Unknown error";
      alert(`Delete failed: ${msg}`);
    }
  };

  const addManualPlayer = async (data: ManualPlayerInput) => {
    if (!isAdmin || !divPath) return;
    const pId = `manual-${Date.now()}`;
    const newPlayer: Player = {
      id: pId,
      name: data.name,
      overall: data.rating,
      normalizedScore: 0.5,
      projectedRound: 1,
      availability: 'Full-Time',
      powerH: data.rating,
      contactH: data.rating,
      infieldF: data.rating,
      outfieldF: data.rating,
      accuracyT: data.rating,
      powerT: data.rating,
      speedB: data.rating,
      aggrB: data.rating,
      pitcherStatus: 'No',
      speedP: data.rating,
      strikesP: data.rating,
      isCatcher: 'No',
      awareness: 'Med',
      maturity: 'Med',
      newToDivision: 'No',
      potentialFieldPosition: '—',
      potentialDraftPick: '—',
      notes: `Added Manually`,
      specialNeeds: ''
    };
    try {
      await setDoc(doc(db, `${divPath}/players`, pId), newPlayer);
      setShowAddPlayerModal(false);
    } catch (e) {
      console.error(e);
    }
  };

  const handlePick = (playerId: string) => {
    let targetTeamId = '';
    let targetRound = 0;
    
    if (phase === 'drafting' && currentTurn) {
      targetTeamId = currentTurn.teamId;
      targetRound = currentTurn.round;
    } else if ((phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review') && activeSlot) {
      targetTeamId = activeSlot.teamId;
      targetRound = activeSlot.round;
    }

    // Practice Day Conflict Check
    if (targetTeamId) {
      const team = teams.find(t => t.id === targetTeamId);
      const player = players.find(p => p.id === playerId);
      
      if (team?.practiceDay && player?.availability) {
        const pDay = team.practiceDay.toLowerCase();
        const pAvail = player.availability.toLowerCase();
        
        // Conflict check: if practice day is in the player's UNAVAILABLE list
        if (pAvail.includes(pDay)) {
          setPendingPick({ playerId, round: targetRound, teamId: targetTeamId });
          setShowConflictConfirm(true);
          return;
        }
      }
    }

    executePick(playerId);
  };

  const executePick = async (playerId: string) => {
    if (!isAdmin) return;
    
    if (phase === 'drafting' && currentTurn) {
      // Capture history for undo
      const snapshot = {
        pickedPlayerIds: { ...pickedPlayerIds },
        currentTurn: { ...currentTurn },
        turnIndex,
        turnOrder: [...turnOrder],
        phase
      };
      setHistory(prev => [...prev, snapshot]);

      const pickKey = `${currentTurn.round}-${currentTurn.teamId}`;
      const newPicks = { ...pickedPlayerIds, [pickKey]: playerId };
      
      const next = getNextTurn({
        pickedPlayerIds: newPicks,
        currentRound: currentTurn.round,
        currentTurnIndex: turnIndex + 1,
        turnOrder
      }, teams, players, rounds);

      const batch = writeBatch(db);
      batch.set(doc(db, `${divPath}/picks`, pickKey), {
        round: currentTurn.round,
        teamId: currentTurn.teamId,
        playerId
      });

      if (next) {
        const actualTurnOrder = next.turnOrder;

        batch.update(doc(db, `${divPath}/state`, 'turn'), {
          currentTurn: { round: next.round, teamId: next.teamId },
          turnIndex: next.turnIndex,
          turnOrder: actualTurnOrder
        });

        if (next.isTied && next.tiedTeamIds) {
          setTiedTeamIds(next.tiedTeamIds);
          setShowCoinFlipModal(true);
        }
      } else {
        batch.update(doc(db, `${divPath}/settings`, 'current'), { phase: 'complete' });
        batch.update(doc(db, `${divPath}/state`, 'turn'), { currentTurn: null });
        setPhase('complete');
      }
      await batch.commit();
    } else if (phase === 'setup' || phase === 'commissioner_review' || phase === 'coach_review') {
      if (activeSlot) {
        await assignToSlot(playerId, activeSlot.round, activeSlot.teamId);
      }
    }
    
    setPendingPick(null);
    setShowConflictConfirm(false);
  };

  const deployDivision = async (teamCount: number, playersPerTeam: number, pURL: string, tURL: string, commishName: string, commishEmail: string) => {
    if (!namespaceId || !divPath) {
      alert("No namespace context detected.");
      return;
    }
    
    setIsInitializing(true);
    setInitLogs([]);
    setError(null);

    const addLog = (msg: string) => {
      console.log(`[Namespace Architect] ${msg}`);
      setInitLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
    };

    try {
      addLog(`Initializing ${getDivisionName(division)} Draft Board structure...`);
      
      let players: Player[] = [];
      let sheetTeams: RawTeamRow[] = [];
      
      if (pURL && pURL.trim() !== '') {
        addLog('Connecting to Google Roster Source...');
        const fetched = await fetchSheetData(pURL, tURL);
        addLog(`Success: Retrieved ${fetched.players.length} player records. Retrieved ${fetched.teams.length} team records.`);
        players = processRoster(fetched.players, teamCount);
        sheetTeams = fetched.teams;
        addLog(`Analytics: Processed ${players.length} draft-ready profiles.`);
      }

      const batch = writeBatch(db);

      // 1. Division Identity & Settings
      addLog('Hardening Core Division Parameters...');
      batch.set(doc(db, divPath, 'settings', 'current'), {
        id: namespaceId,
        phase: 'commissioner_review',
        rounds: playersPerTeam,
        playersSheetUrl: pURL || '',
        teamsSheetUrl: tURL || '',
        commishName: commishName,
        targetPlayersPerTeam: playersPerTeam,
        lastSync: new Date().toLocaleTimeString(),
        theme: 'classic',
        updatedAt: new Date().toISOString(),
        setupYear,
        setupType,
        teamsCount: teamCount,
        playersPerTeam: playersPerTeam
      });

      // 2. Teams
      addLog(`Generating ${teamCount} Isolated Team Identities...`);
      for (let i = 1; i <= teamCount; i++) {
        const teamData = sheetTeams[i - 1]; // Use sheet data if available
        batch.set(doc(db, `${divPath}/teams`, `${i}`), {
          id: `${i}`,
          name: teamData?.name || `Team ${i}`,
          owner: teamData?.coaches || 'TBD Coach',
          practiceDay: teamData?.practiceDay || 'TBD',
          coachEmails: teamData?.coachEmails || []
        });
      }

      // 3. Admin / Commissioner
      if (commishEmail && commishEmail.includes('@')) {
        const email = commishEmail.toLowerCase().trim();
        addLog(`Granting Namespace Privileges to: ${email}`);
        batch.set(doc(db, `${divPath}/admins`, email), { email, name: commishName });
      }
      if (currentUser?.email) {
        batch.set(doc(db, `${divPath}/admins`, currentUser.email), {
          name: 'Super Admin',
          email: currentUser.email
        });
      }

      // 4. Initial State
      batch.set(doc(db, `${divPath}/state`, 'turn'), {
        currentTurn: null,
        turnIndex: 0,
        turnOrder: []
      });

      await batch.commit();

      // 5. Populate Players (Chunked)
      if (players.length > 0) {
        addLog(`Injecting ${players.length} Players in batches...`);
        const CHUNK_SIZE = 450;
        for (let i = 0; i < players.length; i += CHUNK_SIZE) {
          const chunk = players.slice(i, i + CHUNK_SIZE);
          const pBatch = writeBatch(db);
          chunk.forEach(p => {
            pBatch.set(doc(db, `${divPath}/players`, p.id), p);
          });
          await pBatch.commit();
          addLog(`Synced Players: ${Math.min(i + CHUNK_SIZE, players.length)}/${players.length}`);
        }
      }
      
      addLog('Namespace Provisioned Successfully.');
      setPhase('commissioner_review');
      setIsInitializing(false);
    } catch (err) {
      console.error(err);
      const msg = err instanceof Error ? err.message : 'Unknown error';
      setError(`Deployment failed: ${msg}`);
      addLog(`CRITICAL ERROR: ${msg}`);
      setIsInitializing(false);
    }
  };

  const undoLastPick = async () => {
    if (!isAdmin || history.length === 0) return;
    
    const lastState = history[history.length - 1];
    
    try {
      const batch = writeBatch(db);
      
      // 1. Restore state
      batch.set(doc(db, `${divPath}/state`, 'turn'), {
        currentTurn: lastState.currentTurn,
        turnIndex: lastState.turnIndex,
        turnOrder: lastState.turnOrder
      });
      
      // 2. Delete the pick
      const pickKey = `${lastState.currentTurn.round}-${lastState.currentTurn.teamId}`;
      batch.delete(doc(db, `${divPath}/picks`, pickKey));
      
      // 3. Revert phase if complete
      if (phase === 'complete') {
        batch.update(doc(db, `${divPath}/settings`, 'current'), { phase: 'drafting' });
      }
      
      await batch.commit();
      setHistory(prev => prev.slice(0, -1));
    } catch (e) {
      console.error("Undo failed:", e);
    }
  };

  // Pre-draft Assignment (Coach's kids etc)
  const assignToSlot = async (playerId: string, round: number, teamId: string) => {
    if (!isAdmin || (phase === 'drafting' || phase === 'complete')) return;
    const pickKey = `${round}-${teamId}`;
    await setDoc(doc(db, `${divPath}/picks`, pickKey), {
      round,
      teamId,
      playerId
    });
    setActiveSlot(null);
  };

  return {
    syncFromSheets, startDraft, shareWithCoaches, autoAssignByLastName, clearPreDraft, confirmClearPreDraft,
    stopDrafting, confirmStopDrafting, totalReset, confirmTotalReset, disconnectSheet, confirmDisconnectSheet,
    cleanReload, addManualTeam, deleteTeam, addManualPlayer, handlePick, executePick, deployDivision,
    undoLastPick, assignToSlot
  };
}
