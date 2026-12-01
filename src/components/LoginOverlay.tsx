import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowLeft } from 'lucide-react';
import { BaseballLogo } from './BaseballLogo';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider, db, signOut, handleFirestoreError } from '../lib/firebase';
import { doc, getDoc } from 'firebase/firestore';
import { DraftPhase } from '../types';

interface LoginOverlayProps {
  authLoading: boolean;
  isAdmin: boolean;
  isCommissioner: boolean;
  isCoach: boolean;
  phase: DraftPhase;
  loginView: 'choice' | 'coach' | 'commissioner' | 'admin';
  setLoginView: (view: 'choice' | 'coach' | 'commissioner' | 'admin') => void;
  isSuperAdmin: boolean;
  division: string;
  setDivision: (div: string) => void;
  setupYear: number;
  setupType: string;
  getDivisionName: (div: string) => string;
  handleLogin: () => void;
  verifyEmail: (email: string, role: 'commissioner' | 'coach', phase: DraftPhase) => boolean;
  authError: string | null;
  setAuthError: (err: string | null) => void;
}

export function LoginOverlay({
  authLoading,
  isAdmin,
  isCommissioner,
  isCoach,
  phase,
  loginView,
  setLoginView,
  isSuperAdmin,
  division,
  setDivision,
  setupYear,
  setupType,
  getDivisionName,
  handleLogin,
  verifyEmail,
  authError,
  setAuthError
}: LoginOverlayProps) {
  const [emailInput, setEmailInput] = React.useState('');
  const [isLocalLoading, setIsLocalLoading] = React.useState(false);
  const [selectedDiv, setSelectedDiv] = React.useState(division);

  const handleCommissionerGoogleSignIn = async () => {
    setIsLocalLoading(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const email = result.user?.email?.toLowerCase().trim();
      
      if (!email) {
        await signOut(auth);
        setAuthError("Could not retrieve email from Google Account.");
        setIsLocalLoading(false);
        return;
      }
      
      const isSuper = email === '14thwardyouthbaseball@gmail.com';
      if (isSuper) {
        setIsLocalLoading(false);
        return;
      }
      
      const activeSeason = localStorage.getItem('active_season');
      const namespaceId = activeSeason && activeSeason !== 'INITIAL_SETUP'
        ? `${activeSeason}_${division}`.toUpperCase().replace(/\s+/g, '_')
        : null;
      
      if (!namespaceId) {
        await signOut(auth);
        setAuthError("No active season. Initialize division draft first.");
        setIsLocalLoading(false);
        return;
      }
      
      const divPath = `namespaces/${namespaceId}`;
      const docRef = doc(db, divPath, 'admins', email);
      const docSnap = await getDoc(docRef);
      
      if (docSnap.exists()) {
        setIsLocalLoading(false);
        return;
      } else {
        await signOut(auth);
        setAuthError("Your Google account email is not registered as a commissioner for this division. Contact the admin.");
        setIsLocalLoading(false);
      }
    } catch (err: any) {
      console.error("Commissioner Google login failed:", err);
      setAuthError(err?.message || "Authentication failed. Try again.");
      setIsLocalLoading(false);
    }
  };

  // setup -> Only Admin/Commissioner
  // commissioner_review+ -> Admin/Commissioner/Coach (Wait, coach_review+)
  // Actually, keeping the comment simple:
  // setup/commissioner_review -> Only Admin/Commissioner
  // coach_review+ -> Admin/Commissioner/Coach
  const isAuthorized = isAdmin || (isCoach && (
      phase === 'coach_review' || 
      phase === 'drafting' || 
      phase === 'complete'
    ));

  const params = new URLSearchParams(window.location.search);
  const roleParam = params.get('role');

  if (roleParam === 'commissioner' && !isAdmin && !isCommissioner) {
    return (
      <div className="fixed inset-0 bg-white z-[999] flex flex-col items-center justify-center p-8">
        <div className="w-full max-w-sm flex flex-col items-center gap-5 text-center">
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ duration: 6, repeat: Infinity, ease: "linear" }}
            className="text-5xl"
          >
            ⚾
          </motion.div>

          <div className="flex gap-1.5 items-center">
            <motion.div
              animate={{ opacity: [0.3, 1, 0.3] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: 0 }}
              className="w-1.5 h-1.5 rounded-full bg-red-500"
            />
            <motion.div
              animate={{ opacity: [0.3, 1, 0.3] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: 0.2 }}
              className="w-1.5 h-1.5 rounded-full bg-red-500"
            />
            <motion.div
              animate={{ opacity: [0.3, 1, 0.3] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: 0.4 }}
              className="w-1.5 h-1.5 rounded-full bg-red-500"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-[11px] text-red-500 uppercase tracking-[0.25em] font-normal animate-pulse">
              14th Ward Youth Baseball
            </p>
            <p className="text-3xl text-slate-900 font-normal">
              Draft Board
            </p>
            <p className="text-lg text-slate-900 font-normal">
              {getDivisionName(selectedDiv)} · {setupType === 'SPRING' ? 'Spring' : 'Fall'} {setupYear}
            </p>
          </div>

          <div className="w-full h-px bg-slate-100" />

          <div className="grid grid-cols-2 gap-2 w-full">
            {['aa', 'aaa', 'majors', 'pony'].map(div => (
              <button
                key={div}
                onClick={() => {
                  setSelectedDiv(div);
                  setDivision(div);
                }}
                className={`py-3 rounded-xl text-sm font-normal transition-all ${
                  selectedDiv === div 
                    ? 'bg-slate-900 text-white' 
                    : 'bg-slate-50 text-slate-500 border border-slate-200'
                }`}
              >
                {div.toUpperCase()}
              </button>
            ))}
          </div>

          <div className="w-full flex flex-col gap-2.5">
            <button
              onClick={handleLogin}
              className="w-full h-12 bg-slate-500 hover:bg-slate-600 text-white rounded-xl text-sm font-normal transition-all active:scale-95"
            >
              Commissioner sign in
            </button>
            <p className="text-[11px] text-slate-300 font-normal">
              Sign in with your registered Google account
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {(authLoading || !isAuthorized) && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-[200] flex items-center justify-center p-6"
        >
          <motion.div 
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-8 border border-white/20 text-center relative overflow-hidden"
          >
            {authLoading ? (
              <div className="py-12">
                <div className="w-16 h-16 bg-blue-600 rounded-2xl mx-auto mb-6 flex items-center justify-center shadow-lg shadow-blue-500/20 overflow-hidden p-2">
                  <BaseballLogo className="invert brightness-0" scale={1.2} />
                </div>
                <div className="flex justify-center flex-col items-center gap-3">
                  <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Securing Connection</span>
                </div>
              </div>
            ) : isCoach && (phase === 'setup' || phase === 'commissioner_review') ? (
              <div className="py-12">
                <div className="w-16 h-16 bg-amber-500 rounded-2xl mx-auto mb-6 flex items-center justify-center shadow-lg shadow-amber-500/20 overflow-hidden p-2">
                  <BaseballLogo className="invert brightness-0" scale={1.2} />
                </div>
                <h1 className="text-xl font-black text-slate-900 mb-2 tracking-tight uppercase">
                  Hold Tight, Coach!
                </h1>
                <p className="text-[10px] text-slate-500 mb-8 leading-relaxed font-bold uppercase tracking-widest">
                  The Commissioner is setting up the board. Access will open during Coach Review.
                </p>
                <div className="flex justify-center flex-col items-center gap-3">
                  <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
                  <span className="text-[10px] font-bold text-amber-500 uppercase tracking-widest">Locked for Setup</span>
                </div>
              </div>
            ) : loginView === 'choice' ? (
              <div className="py-4">
                <BaseballLogo className="mb-8" scale={2} />
                <h1 className="text-xl font-black text-slate-900 mb-2 tracking-tight uppercase">
                  {getDivisionName(division)} Draft
                </h1>
                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-8">
                  {setupType} Season {setupYear}
                </p>
                
                <div className="space-y-3 mb-8">
                  <button 
                    onClick={() => {
                      setAuthError(null);
                      setLoginView('commissioner');
                    }}
                    className="w-full py-4 bg-emerald-600 text-white rounded-xl font-black uppercase text-[11px] tracking-widest hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-600/20"
                  >
                    I am a Commissioner
                  </button>
                  <button 
                    onClick={() => {
                      setAuthError(null);
                      setLoginView('coach');
                    }}
                    className="w-full py-4 bg-blue-600 text-white rounded-xl font-black uppercase text-[11px] tracking-widest hover:bg-blue-700 transition-all shadow-lg shadow-blue-600/20"
                  >
                    I am a Coach
                  </button>
                </div>

                <button 
                  onClick={() => setLoginView('admin')}
                  className="text-[9px] font-black text-slate-300 uppercase tracking-widest hover:text-slate-500 transition-colors"
                >
                  Admin Login
                </button>
              </div>
            ) : (
              <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 py-4">
                <button 
                  onClick={() => {
                    setAuthError(null);
                    setLoginView('choice');
                  }}
                  className="absolute top-8 left-8 text-[9px] font-black uppercase text-slate-400 hover:text-slate-600 flex items-center gap-1"
                >
                  <ArrowLeft className="w-3 h-3" /> Back
                </button>

                <div className="mb-8">
                  <BaseballLogo scale={1.2} />
                </div>

                <h1 className="text-lg font-black text-slate-900 mb-2 tracking-tight uppercase leading-tight">
                  {loginView === 'commissioner' ? "Commissioner Access" : 
                   loginView === 'coach' ? "Coach Access" : "Admin HQ"}
                </h1>
                
                <p className="text-[10px] text-slate-500 mb-8 leading-relaxed font-bold uppercase tracking-widest">
                  {loginView === 'admin' 
                    ? "Authorized personnel only. Authenticate via Google."
                    : loginView === 'commissioner'
                    ? "Authenticate via Google to access Commissioner HQ."
                    : `Enter your registered email to join the ${getDivisionName(division)} board.`}
                </p>

                {loginView === 'admin' ? (
                  <button 
                    onClick={handleLogin}
                    className="flex items-center justify-center gap-2 w-full py-4 bg-slate-900 text-white rounded-xl hover:bg-black transition-all shadow-lg active:scale-95"
                  >
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/instrumentation/google.svg" className="w-4 h-4 invert brightness-0" alt="Google" />
                    <span className="text-[10px] font-black uppercase tracking-[0.2em]">Sign in with Google</span>
                  </button>
                ) : loginView === 'commissioner' ? (
                  <div className="space-y-4">
                    <button 
                      onClick={handleCommissionerGoogleSignIn}
                      disabled={isLocalLoading}
                      className="flex items-center justify-center gap-2 w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-all shadow-lg shadow-emerald-600/20 active:scale-95 disabled:opacity-50"
                    >
                      <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/instrumentation/google.svg" className="w-4 h-4 invert brightness-0" alt="Google" />
                      <span className="text-[10px] font-black uppercase tracking-[0.2em]">
                        {isLocalLoading ? 'Verifying...' : 'Sign in with Google'}
                      </span>
                    </button>

                    {authError && (
                      <div className="p-3 bg-red-50 border border-red-100 rounded-lg text-red-600 text-[10px] font-bold uppercase tracking-tight text-center">
                        {authError}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="text-left">
                      <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1 mb-1 block">Registered Email</label>
                      <input 
                        type="email"
                        style={{ fontSize: '16px' }}
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') verifyEmail(emailInput, loginView as any, phase);
                        }}
                      />
                    </div>

                    {authError && (
                      <div className="p-3 bg-red-50 border border-red-100 rounded-lg text-red-600 text-[10px] font-bold uppercase tracking-tight text-center">
                        {authError}
                      </div>
                    )}

                    <button 
                      onClick={() => verifyEmail(emailInput, loginView as any, phase)}
                      className="w-full py-4 text-white rounded-xl font-black uppercase text-[11px] tracking-widest transition-all shadow-lg active:scale-95 bg-blue-600 hover:bg-blue-700 shadow-blue-600/20"
                    >
                      Enter Field
                    </button>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
