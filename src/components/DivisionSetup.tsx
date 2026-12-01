import { motion } from 'motion/react';
import { CircleDot as Baseball, RefreshCcw, Mail } from 'lucide-react';
import { User } from 'firebase/auth';
import { DivisionAdmin, DraftPhase } from '../types';

import { db, doc, setDoc } from '../lib/firebase';

interface DivisionSetupProps {
  division: string;
  setupYear: number;
  setSetupYear: (val: number) => void;
  setupType: string;
  setSetupType: (val: string) => void;
  playersSheetUrl: string;
  setPlayersSheetUrl: (val: string) => void;
  teamsSheetUrl: string;
  setTeamsSheetUrl: (val: string) => void;
  teamsCount: number;
  setTeamsCount: (val: number) => void;
  playersPerTeam: number;
  setPlayersPerTeam: (val: number) => void;
  commishName: string;
  setCommishName: (val: string) => void;
  commishEmail: string;
  setCommishEmail: (val: string) => void;
  divisionAdmins: DivisionAdmin[];
  updateCloudSettings: (settings: Partial<{ setupYear: number; setupType: string; playersSheetUrl: string; teamsSheetUrl: string; teamsCount: number; playersPerTeam: number; commishName: string }>) => void;
  deployDivision: (teams: number, players: number, pURL: string, tURL: string, commish: string, email: string) => void;
  currentUser: User | null;
  isInitializing: boolean;
  initLogs: string[];
  error: string | null;
  phase: DraftPhase;
  isSuperAdmin: boolean;
  divPath: string | null;
}

const getDivisionName = (div: string) => {
  const names: Record<string, string> = {
    'aa': 'AA',
    'aaa': 'AAA',
    'majors': 'Majors',
    'pony': 'Pony'
  };
  return names[div] || div.toUpperCase();
};

export function DivisionSetup({
  division,
  setupYear, setSetupYear,
  setupType, setSetupType,
  playersSheetUrl, setPlayersSheetUrl,
  teamsSheetUrl, setTeamsSheetUrl,
  teamsCount, setTeamsCount,
  playersPerTeam, setPlayersPerTeam,
  commishName, setCommishName,
  commishEmail, setCommishEmail,
  divisionAdmins,
  updateCloudSettings,
  deployDivision,
  currentUser,
  isInitializing,
  initLogs,
  error,
  phase,
  isSuperAdmin,
  divPath
}: DivisionSetupProps) {
  const handleEmailCommissioner = () => {
    if (!divisionAdmins || divisionAdmins.length === 0) return;
    
    const commish = divisionAdmins[0];
    const devUrl = window.location.origin + window.location.pathname + '?div=' + division;
    const prodUrl = "https://14thwarddraft.app/?div=" + division; // Assuming a clean prod URL
    
    const subject = `14th Ward ${getDivisionName(division)} Draft Board - Ready for Review`;
    const body = `Hi ${commish.name},\n\nThe ${getDivisionName(division)} division draft board has been initialized and is ready for your review.\n\nDevelopment Preview: ${devUrl}\nProduction App: ${prodUrl}\n\nBest,\nLeague HQ`;
    
    window.location.href = `mailto:${commish.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const handleCommishEmailChange = async (email: string) => {
    setCommishEmail(email);
    if (email.includes('@') && divPath) {
      try {
        await setDoc(doc(db, `${divPath}/admins`, email.toLowerCase().trim()), {
          email: email.toLowerCase().trim(),
          name: commishName || 'Commissioner'
        }, { merge: true });
        
        // Also save to settings for persistence in the architect view
        updateCloudSettings({ commishEmail: email.toLowerCase().trim() } as any);
      } catch (e) {
        console.error("Save admin failed:", e);
      }
    }
  };

  const showEmailButton = isSuperAdmin && phase !== 'setup';

  if (!isSuperAdmin) {
    return (
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="absolute inset-0 z-40 bg-slate-100/80 backdrop-blur-md flex items-center justify-center p-6"
      >
        <div className="max-w-sm w-full bg-white rounded-3xl shadow-2xl p-10 text-center border border-slate-200">
          <Baseball className="w-16 h-16 text-slate-200 mx-auto mb-6" />
          <h2 className="text-xl font-black uppercase tracking-tight text-slate-900 mb-2">Restricted Access</h2>
          <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest leading-relaxed">
            The Division Architect is locked. Only League Super Admins can modify the foundation.
          </p>
        </div>
      </motion.div>
    );
  }

  return (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-40 bg-slate-100/80 backdrop-blur-md flex items-center justify-center p-6"
    >
      <div className="max-w-xl w-full bg-white rounded-[40px] shadow-2xl border border-slate-200 overflow-y-auto max-h-[95vh] flex flex-col items-center">
        <div className="w-full bg-slate-900 p-6 text-white text-center relative overflow-hidden">
          <div className="absolute top-0 right-0 p-6 opacity-10">
             <Baseball className="w-24 h-24 rotate-12" />
          </div>
          <div className="relative z-10">
            <h2 className="text-2xl font-black uppercase tracking-tighter mb-1">{getDivisionName(division)} Draft Setup</h2>
            <p className="text-slate-200/50 text-[8px] font-black uppercase tracking-[0.4em]">Configuration Board</p>
          </div>
        </div>

        <div className="p-6 w-full space-y-6 text-left">
          {(!isInitializing && !error && initLogs.length === 0) ? (
            <>
              <div className="space-y-5">
                 <div>
                    <h3 className="text-[10px] font-black text-blue-600 uppercase tracking-widest mb-3">League-Wide Context</h3>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5 text-left">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Season Year</label>
                        <select 
                          value={setupYear}
                          onChange={(e) => {
                            const val = parseInt(e.target.value);
                            setSetupYear(val);
                            updateCloudSettings({ setupYear: val });
                          }}
                          className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-black focus:ring-4 focus:ring-blue-100 outline-none cursor-pointer"
                        >
                          {[2024, 2025, 2026, 2027].map(y => <option key={y} value={y}>{y}</option>)}
                        </select>
                      </div>
                      <div className="space-y-1.5 text-left">
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Season Type</label>
                        <div className="flex bg-slate-100 p-1 rounded-xl">
                          {(['SPRING', 'FALL'] as const).map(st => (
                            <button
                              key={st}
                            onClick={() => {
                              setSetupType(st);
                              updateCloudSettings({ setupType: st });
                            }}
                              className={`flex-1 py-1.5 text-[10px] font-black rounded-lg transition-all uppercase tracking-widest ${
                                setupType === st ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                              }`}
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                 </div>

                 <div className="h-px bg-slate-100" />

                 <div>
                    <h3 className="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-3">{division.toUpperCase()} Division Foundation</h3>
                    <div className="space-y-3">
                        <div className="space-y-3 text-left">
                           <div className="space-y-1.5">
                              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Player Details CSV URL</label>
                              <input 
                                type="text" 
                                placeholder="Publish to Web CSV URL"
                                value={playersSheetUrl}
                                onChange={(e) => {
                                  setPlayersSheetUrl(e.target.value);
                                  updateCloudSettings({ playersSheetUrl: e.target.value });
                                }}
                                className="w-full px-5 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:ring-4 focus:ring-blue-100 outline-none transition-all placeholder:text-slate-300"
                              />
                           </div>
                           <div className="space-y-1.5 text-left">
                              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Teams CSV URL</label>
                              <input 
                                type="text" 
                                placeholder="Publish to Web CSV URL"
                                value={teamsSheetUrl}
                                onChange={(e) => {
                                  setTeamsSheetUrl(e.target.value);
                                  updateCloudSettings({ teamsSheetUrl: e.target.value });
                                }}
                                className="w-full px-5 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:ring-4 focus:ring-blue-100 outline-none transition-all placeholder:text-slate-300"
                              />
                           </div>
                        </div>
                       <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-1.5 text-left">
                             <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Team Count</label>
                             <input 
                               type="number" 
                               value={teamsCount || 6}
                               onChange={(e) => {
                                 const val = parseInt(e.target.value) || 1;
                                 setTeamsCount(val);
                                 updateCloudSettings({ teamsCount: val });
                               }}
                               className="w-full px-5 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:ring-4 focus:ring-blue-100 outline-none transition-all"
                             />
                          </div>
                          <div className="space-y-1.5 text-left">
                             <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Players Per Team</label>
                             <input 
                               type="number" 
                               value={playersPerTeam}
                               onChange={(e) => {
                                 const val = parseInt(e.target.value) || 1;
                                 setPlayersPerTeam(val);
                                 updateCloudSettings({ playersPerTeam: val });
                               }}
                               className="w-full px-5 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:ring-4 focus:ring-blue-100 outline-none transition-all"
                             />
                          </div>
                       </div>
                       <div className="space-y-1.5 text-left">
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Commissioner Name</label>
                          <input 
                            type="text"
                            placeholder="e.g. John Smith"
                            value={commishName}
                            onChange={(e) => {
                              setCommishName(e.target.value);
                              updateCloudSettings({ commishName: e.target.value });
                            }}
                            className="w-full px-5 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:ring-4 focus:ring-blue-100 outline-none transition-all placeholder:text-slate-300"
                          />
                       </div>
                       <div className="space-y-1.5 text-left">
                          <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Commissioner Email</label>
                          <input 
                            type="email"
                            placeholder="e.g. commish@example.com"
                            value={commishEmail}
                            onChange={(e) => handleCommishEmailChange(e.target.value)}
                            className="w-full px-5 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold focus:ring-4 focus:ring-blue-100 outline-none transition-all placeholder:text-slate-300"
                          />
                       </div>
                    </div>
                 </div>
              </div>

              <div className="pt-2">
                 <button 
                   onClick={() => deployDivision(teamsCount || 6, playersPerTeam, playersSheetUrl, teamsSheetUrl, commishName, commishEmail || currentUser?.email || '')}
                   disabled={!playersSheetUrl || !commishName || !commishEmail || !setupYear}
                   className="w-full py-4 bg-slate-900 hover:bg-black text-white rounded-2xl font-black text-xs uppercase tracking-[0.2em] transition-all shadow-xl shadow-slate-200 active:scale-95 disabled:bg-slate-300"
                 >
                   Initialize {getDivisionName(division)} Draft Board
                 </button>

                 {showEmailButton && (
                    <button 
                      onClick={handleEmailCommissioner}
                      disabled={divisionAdmins.length === 0}
                      className="w-full mt-4 py-4 border-2 border-emerald-500 text-emerald-600 hover:bg-emerald-50 rounded-2xl font-black text-xs uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:grayscale disabled:border-slate-300 disabled:text-slate-400"
                      title={divisionAdmins.length === 0 ? "No commissioner email found. Check your Google Sheet." : ""}
                    >
                      <Mail className="w-5 h-5" />
                      Email Commissioner
                    </button>
                  )}

                 {error && (
                   <p className="mt-4 text-center text-xs font-bold text-red-500 uppercase tracking-tight">{error}</p>
                 )}
              </div>
            </>
          ) : (
            <div className="py-10 space-y-6">
               <div className="flex flex-col items-center gap-4 text-center">
                  <div className="w-12 h-12 bg-blue-50 rounded-2xl flex items-center justify-center border border-blue-100">
                     <RefreshCcw className="w-6 h-6 text-blue-600 animate-spin" />
                  </div>
                  <div>
                     <p className="text-sm font-black text-slate-900 uppercase tracking-tighter">{getDivisionName(division)} Draft Set up</p>
                     <p className="text-[10px] text-slate-400 font-bold uppercase tracking-[0.2em] mt-1">Deploying {getDivisionName(division)} Structure...</p>
                  </div>
               </div>
               <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100 max-h-40 overflow-y-auto space-y-1">
                  {initLogs.map((log, idx) => (
                     <p key={idx} className="text-[9px] font-mono text-slate-500 whitespace-pre-wrap">{log}</p>
                  ))}
               </div>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
