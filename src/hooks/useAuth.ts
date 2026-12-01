import { useState, useEffect } from 'react';
import { User } from 'firebase/auth';
import { 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged,
  googleProvider,
  auth
} from '../lib/firebase';
import { Team, DivisionAdmin, DraftPhase } from '../types';

export function useAuth(divisionAdmins: DivisionAdmin[], teams: Team[]) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loginView, setLoginView] = useState<'choice' | 'coach' | 'commissioner' | 'admin'>('choice');
  
  const getStoredEmail = () => {
    try {
      return sessionStorage.getItem('verified_email');
    } catch {
      return localStorage.getItem('verified_email');
    }
  };

  const setStoredEmail = (email: string | null) => {
    try {
      if (email) sessionStorage.setItem('verified_email', email);
      else sessionStorage.removeItem('verified_email');
    } catch {
      if (email) localStorage.setItem('verified_email', email);
      else localStorage.removeItem('verified_email');
    }
  };

  // sessionEmail allows coaches/commissioners to "login" without a full firebase account
  const [sessionEmail, setSessionEmail] = useState<string | null>(getStoredEmail());
  const [authError, setAuthError] = useState<string | null>(null);

  // Auth Listener
  useEffect(() => {
    console.log('[AUTH] Restoring session from:', getStoredEmail());
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Determine Roles
  // Priority 1: Firebase Auth (Super Admin)
  // Priority 2: Session Email (Commissioner/Coach)
  const activeEmail = currentUser?.email?.toLowerCase() || sessionEmail?.toLowerCase();

  const isSuperAdmin = activeEmail === '14thwardyouthbaseball@gmail.com';
  
  const isCommissioner = !!activeEmail && (
    isSuperAdmin || 
    divisionAdmins.some(a => a.email.toLowerCase() === activeEmail)
  );

  const assignedTeam = !!activeEmail ? teams.find(t => t.coachEmails?.some(e => e.toLowerCase() === activeEmail)) : null;
  const isCoach = isSuperAdmin || !!assignedTeam;

  // isAdmin is used for setup/admin screens. 
  // ONLY Super Admin can disconnect sheets/reset divisions.
  const isAdmin = isSuperAdmin || isCommissioner;

  const handleLogin = () => signInWithPopup(auth, googleProvider);
  
  const handleLogout = async () => {
    console.log('[LOGOUT] Starting logout');
    try {
      await signOut(auth);
    } catch (err) {
      console.error(err);
    }
    try { sessionStorage.clear(); } catch {}
    localStorage.removeItem('verified_email');
    console.log('[LOGOUT] Session cleared:', sessionStorage.length, 'items remaining');
    localStorage.removeItem('verified_email');
    localStorage.removeItem('active_season');
    localStorage.removeItem('draft_view_mode');
    setSessionEmail(null);
    console.log('[LOGOUT] Session email cleared');
    setLoginView('choice');
    window.location.href = window.location.pathname + window.location.search;
  };

  const verifyEmail = (email: string, role: 'commissioner' | 'coach', phase: DraftPhase) => {
    const cleanEmail = email.toLowerCase().trim();
    if (!cleanEmail) return false;
    
    setAuthError(null);
    const isSuper = cleanEmail === '14thwardyouthbaseball@gmail.com';

    // Phase Gates - Bypassed for Super Admin
    if (!isSuper) {
      if (role === 'coach' && (phase === 'setup' || phase === 'commissioner_review')) {
        setAuthError("Coach access is currently locked for division setup.");
        return false;
      }

      if (role === 'commissioner' && (phase === 'setup')) {
        setAuthError("Commissioner access is locked during initial admin setup.");
        return false;
      }
    }

    if (role === 'commissioner') {
      const isComsh = divisionAdmins.some(a => a.email.toLowerCase() === cleanEmail);
      if (isComsh || isSuper) {
        setSessionEmail(cleanEmail);
        setStoredEmail(cleanEmail);
        return true;
      }
    } else {
      const teamMatch = teams.find(t => t.coachEmails?.some(e => e.toLowerCase() === cleanEmail));
      if (teamMatch || isSuper) {
        setSessionEmail(cleanEmail);
        setStoredEmail(cleanEmail);
        return true;
      }
    }

    setAuthError(`Email not recognized as a registered ${role}.`);
    return false;
  };

  return {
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
  };
}
