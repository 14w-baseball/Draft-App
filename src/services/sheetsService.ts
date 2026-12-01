import { Player } from '../types';
import Papa from 'papaparse';

export interface RawPlayerRow {
  name: string;
  availability: string;
  powerH: number;
  contactH: number;
  infieldF: number;
  outfieldF: number;
  accuracyT: number;
  powerT: number;
  speedB: number;
  aggrB: number;
  pitcherStatus: string; 
  speedP: number;
  strikesP: number;
  isCatcher: string; 
  awareness: string; 
  maturity: string;
  position: string;
  notes: string;
  specialNeeds: string;
  newToDivision: string;
  potentialFieldPosition: string;
  potentialDraftPick: string;
  providedScore?: number;
}

export interface RawTeamRow {
  name: string;
  coaches: string;
  practiceDay: string;
  coachEmails: string[];
}


export async function fetchSheetData(
  playersSheetUrl: string,
  teamsSheetUrl: string
): Promise<{ players: RawPlayerRow[], teams: RawTeamRow[] }> {
  try {
    const fetchCsv = async (url: string, label: string) => {
      const response = await fetch(new URL(url).toString());
      if (!response.ok) throw new Error(`Failed to fetch ${label}`);
      const csvText = await response.text();
      if (csvText.trim().startsWith('<!DOCTYPE') || 
          csvText.trim().startsWith('<html')) {
        throw new Error(`${label} returned HTML. Make sure the tab is published to web as CSV.`);
      }
      console.log(`[FETCH] ${label} first 80 chars:`, csvText.substring(0, 80));
      return await new Promise<string[][]>((resolve) => {
        Papa.parse(csvText, {
          complete: (r) => resolve(r.data as string[][]),
          skipEmptyLines: true
        });
      });
    };

    const playerRows = await fetchCsv(playersSheetUrl, 'Players');
    const teamRows = teamsSheetUrl 
      ? await fetchCsv(teamsSheetUrl, 'Teams')
      : [];

    console.log('[DEBUG] playerRows:', playerRows.length);
    console.log('[DEBUG] teamRows:', teamRows.length);

    return {
      players: parsePlayers(playerRows),
      teams: parseTeams(teamRows)
    };
  } catch (error: any) {
    throw new Error(`Sync Failed: ${error.message}`);
  }
}


function parseTeams(rows: string[][]): RawTeamRow[] {
  if (!rows || rows.length < 2) return [];
  
  // Find header row
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const rowStr = rows[i].join('|').toLowerCase();
    if (rowStr.includes('team') || rowStr.includes('coach') || rowStr.includes('mgr') || rowStr.includes('manager')) {
      headerIdx = i;
      break;
    }
  }
  
  if (headerIdx === -1) {
    console.warn('[PARSE] No team header found in first 10 rows. Headers:', rows[0]?.slice(0, 5));
    return [];
  }
  
  const headers = rows[headerIdx].map(h => typeof h === 'string' ? h.toLowerCase().trim() : '');
  
  const findCol = (choices: string[], fallback: number) => {
    const idx = headers.findIndex(h => choices.some(c => h.includes(c.toLowerCase())));
    return idx; // return -1 if not found
  };

  const colMap = {
    name: findCol(['team name', 'team'], 0),
    coaches: findCol(['coach', 'coaches', 'manager', 'mgr'], 1),
    practiceDay: findCol(['practice day', 'practice', 'day', 'time'], 2),
    emails: findCol(['email', 'emails', 'contact'], 3),
  };

  console.log('[DEBUG] Teams Column Map:', colMap, 'Headers:', headers);

  const dataRows = rows.slice(headerIdx + 1).filter(row => {
    const teamNameIdx = colMap.name !== -1 ? colMap.name : 0;
    return row && row.length > 0 && String(row[teamNameIdx] || '').trim() !== '';
  });

  return dataRows.map(row => {
    const getVal = (idx: number, def: string) => idx !== -1 && row[idx] ? String(row[idx]).trim() : def;
    const emailsRaw = getVal(colMap.emails, '').toLowerCase();
    const emails = emailsRaw.split(/[\/,;\n]+/).map(e => e.trim()).filter(e => e.includes('@'));

    return {
      name: getVal(colMap.name, 'Unnamed Team'),
      coaches: getVal(colMap.coaches, 'TBD Coach'),
      practiceDay: getVal(colMap.practiceDay, 'TBD'),
      coachEmails: emails
    }
  });
}

function parsePlayers(rows: string[][]): RawPlayerRow[] {
    let header1Idx = -1;
    let header2Idx = -1;
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const rowStr = rows[i].map(c => String(c)).join('|').toLowerCase();
      // Look for the first row that contains the major categories
      if (
        rowStr.includes('hitting') || 
        rowStr.includes('fielding') || 
        rowStr.includes('baserunning') || 
        rowStr.includes('pitching')
      ) {
        header1Idx = i;
        header2Idx = i + 1;
        break;
      }
      // Fallback for single-row legacy sheets
      if (
        header1Idx === -1 &&
        (rowStr.includes('player') || rowStr.includes('name') || rowStr.includes('hit') || rowStr.includes('avail'))
      ) {
        const numbersCount = rows[i].filter(cell => !isNaN(parseFloat(String(cell))) && String(cell).trim() !== '').length;
        if (numbersCount < rows[i].length / 2) {
          header1Idx = i;
          header2Idx = i; // Same row if no two-tier
        }
      }
    }

    let headers: string[] = [];
    let startDataIdx = header1Idx + 1;

    console.log(`[Sheets] Header Detection: header1Idx=${header1Idx}, header2Idx=${header2Idx}`);

    if (header1Idx !== -1) {
      if (header1Idx !== header2Idx && header2Idx < rows.length) {
        // Two-tier header mode
        startDataIdx = header2Idx + 1;
        const row1 = [...rows[header1Idx]].map(c => String(c));
        // Propagate merged cells horizontally
        for (let j = 1; j < row1.length; j++) {
          if (!row1[j] || row1[j].trim() === '') {
            row1[j] = row1[j - 1];
          }
        }
        const row2 = rows[header2Idx].map(c => String(c));
        headers = row2.map((col, j) => {
          const cat = (row1[j] || '').toLowerCase().trim();
          const sub = (col || '').toLowerCase().trim();
          return `${cat} ${sub}`.trim();
        });
      } else {
        // Single-tier legacy mode
        headers = rows[header1Idx].map(h => String(h).toLowerCase().trim());
      }
    }

    console.log(`[Sheets] Data starts at index: ${startDataIdx}`);

    const findCol = (choices: string[], fallback: number) => {
      const idx = headers.findIndex(h => choices.some(c => h.includes(c.toLowerCase())));
      return idx !== -1 ? idx : fallback;
    };

    const colMap = {
      name: findCol(['player name', 'name'], 0),
      avail: findCol(['unavailable', 'avail'], 1),
      powerH: findCol(['hitting power', 'hit power', 'power h'], 2),
      contactH: findCol(['hitting contact', 'hit contact', 'contact h', 'hitting'], 3),
      infieldF: findCol(['fielding infield', 'field infield', 'infield'], 4),
      outfieldF: findCol(['fielding outfield', 'field outfield', 'outfield', 'fielding'], 5),
      accuracyT: findCol(['throwing accuracy', 'throw accuracy', 'accuracy'], 6),
      powerT: findCol(['throwing power', 'throw power', 'arm', 'throwing'], 7),
      speedB: findCol(['baserunning speed', 'base speed', 'speed b', 'baserunning'], 8),
      aggrB: findCol(['baserunning aggressiveness', 'base aggr', 'aggress', 'aggr'], 9),
      pitcher: findCol(['pitching pitcher', 'pitcher status', 'pitcher'], 10),
      speedP: findCol(['pitching speed', 'pitch speed', 'pitcher speed', 'speed p', 'pitching power'], 11),
      strikesP: findCol(['pitching strikes', 'pitch strikes', 'pitcher strikes', 'strikes', 'strike'], 12),
      catcher: findCol(['catching catcher', 'catching', 'catcher'], 13),
      iq: findCol(['game iq', 'intangibles', 'awareness', 'coachability'], 14),
      maturity: findCol(['maturity'], 15),
      potentialFieldPosition: findCol(['potential field position', 'field position', 'position'], -1),
      potentialDraftPick: findCol(['potential draft pick', 'draft pick'], -1),
      rating: findCol(['ratings', 'rating'], 16),
      newToDivision: findCol(['new to capitals', 'new to majors', 'new to aaa', 'new to aa', 'new to pony', 'new to'], -1),
      notes: findCol(['notes'], 17),
      specialNeeds: findCol(['special needs'], 18)
    };

    const dataRows = rows.slice(startDataIdx).filter(row => {
      if (!row || row.length < 2) return false;
      const nameVal = row[colMap.name] ? String(row[colMap.name]).toLowerCase().trim() : '';
      return nameVal && nameVal !== 'player name' && !nameVal.includes('hitting') && !nameVal.includes('---');
    });
    
    const players = dataRows.map((row) => {
      const getVal = (idx: number) => (idx !== -1 && row[idx] ? String(row[idx]).trim() : '');
      const getInt = (idx: number) => parseInt(getVal(idx)) || 0;
      
      return {
        name: getVal(colMap.name) || 'Unnamed Player',
        availability: getVal(colMap.avail) || 'None',
        powerH: getInt(colMap.powerH),
        contactH: getInt(colMap.contactH),
        infieldF: getInt(colMap.infieldF),
        outfieldF: getInt(colMap.outfieldF),
        accuracyT: getInt(colMap.accuracyT),
        powerT: getInt(colMap.powerT),
        speedB: getInt(colMap.speedB),
        aggrB: getInt(colMap.aggrB),
        pitcherStatus: getVal(colMap.pitcher) || 'No',
        speedP: getInt(colMap.speedP),
        strikesP: getInt(colMap.strikesP),
        isCatcher: getVal(colMap.catcher) || 'No',
        awareness: getVal(colMap.iq) || 'Low',
        maturity: getVal(colMap.maturity) || 'Low',
        position: '', 
        notes: getVal(colMap.notes),
        specialNeeds: getVal(colMap.specialNeeds),
        newToDivision: getVal(colMap.newToDivision),
        potentialFieldPosition: getVal(colMap.potentialFieldPosition),
        potentialDraftPick: getVal(colMap.potentialDraftPick),
        providedScore: parseFloat(getVal(colMap.rating)) || 0
      };
    });

    console.log("[Sheets] First 3 Player names:", players.slice(0, 3).map(p => p.name));
    console.log("[Sheets] Total players parsed:", players.length);
    
    return players;
}

export function calculateOverall(player: RawPlayerRow): number {
  let score = 0;
  if (player.providedScore !== undefined && player.providedScore > 0) {
    score = player.providedScore;
  } else {
    const hAvg = (player.powerH + player.contactH) / 2;
    const fAvg = (player.infieldF + player.outfieldF) / 2;
    const tAvg = (player.accuracyT + player.powerT) / 2;
    const bAvg = (player.speedB + player.aggrB) / 2;
    const isPitcher = player.pitcherStatus.toLowerCase().includes('pitch') || player.speedP > 0 || player.strikesP > 0;
    
    const speedP = isPitcher && player.speedP > 0 ? player.speedP : 1;
    const strikesP = isPitcher && player.strikesP > 0 ? player.strikesP : 1;
    const pAvg = (speedP + strikesP) / 2;
    
    score = (hAvg * 0.3) + (fAvg * 0.2) + (tAvg * 0.1) + (bAvg * 0.1) + (pAvg * 0.3);
  }
  
  if (player.newToDivision && player.newToDivision.toLowerCase().includes('new to')) {
    score -= 1;
  }
  return Math.round(score * 100) / 100; 
}

export interface ProcessedPlayer extends Player {}

export function processRoster(players: RawPlayerRow[], roundSize: number): ProcessedPlayer[] {
  if (players.length === 0) return [];
  const withOverall = players.map((p) => {
    const nameId = p.name.toLowerCase().replace(/[^a-z0-9]/g, '-').substring(0, 32);
    const hash = p.name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    return { ...p, id: `${nameId}-${hash}`, overall: calculateOverall(p) };
  });
  const scores = withOverall.map(p => p.overall);
  const max = Math.max(...scores);
  const min = Math.min(...scores);
  const range = max - min || 1;
  const normalized = withOverall.map(p => ({ ...p, normalizedScore: (p.overall - min) / range }))
    .sort((a, b) => b.normalizedScore - a.normalizedScore);
  return normalized.map((p, idx) => ({ ...p, projectedRound: Math.floor(idx / roundSize) + 1 }));
}
