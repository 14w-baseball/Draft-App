/**
 * Sign-in (D24): Google, or an emailed sign-in link. No passwords, and no way in
 * without a verified email. Also finds the roles a signed-in email holds.
 */
import {
  Auth,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  onAuthStateChanged,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signInWithPopup,
  signOut as fbSignOut,
  User,
} from 'firebase/auth';
import { doc, Firestore, getDoc, updateDoc } from 'firebase/firestore';
import {
  DIVISION_LABELS,
  DIVISION_ORDER,
  DivisionRole,
  divisionDocId,
  seasonLabel,
  teamDisplayName,
} from '../core';
import type { CommandResult, RoleChoice, SeasonSummary, SignedInUser } from '../core';
import { divisionFromDoc } from './convert';
import { friendlyError } from './draftRepo';

const EMAIL_KEY = 'v2.emailForSignIn';
const ok: CommandResult = { ok: true, warnings: [] };
const fail = (reason: string): CommandResult => ({ ok: false, reason, warnings: [] });

export function toSignedInUser(user: User | null): SignedInUser | null {
  if (!user?.email || !user.emailVerified) return null;
  return { email: user.email.toLowerCase(), displayName: user.displayName ?? user.email.split('@')[0] };
}

export function watchAuth(auth: Auth, onChange: (user: SignedInUser | null) => void): () => void {
  return onAuthStateChanged(auth, (u) => onChange(toSignedInUser(u)));
}

export async function signInWithGoogle(auth: Auth): Promise<CommandResult> {
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(auth, provider);
    return ok;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return fail('Sign-in was cancelled.');
    return fail(friendlyError(e));
  }
}

/** Emails a sign-in link that returns to `returnUrl`. */
export async function sendEmailLink(auth: Auth, email: string, returnUrl: string): Promise<CommandResult> {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return fail('Enter a valid email address.');
  try {
    await sendSignInLinkToEmail(auth, clean, { url: returnUrl, handleCodeInApp: true });
    try {
      window.localStorage.setItem(EMAIL_KEY, clean);
    } catch {
      /* private mode: the user is asked for the email again when they open the link */
    }
    return ok;
  } catch (e) {
    return fail(friendlyError(e));
  }
}

/** The outcome of opening a sign-in link. */
export type EmailLinkResult = CommandResult & {
  /** No email saved on this device: ask for the one the link was sent to, then retry. */
  needsEmail?: boolean;
  /** The link itself is dead (expired or already used): request a new one. */
  linkDead?: boolean;
};

export const LINK_DEAD_MESSAGE = 'That sign-in link has expired or was already used. Request a new one.';

/**
 * Finishes an email-link sign-in if the current URL is one. Uses the email saved on this
 * device; on another device pass `emailIfAsked` (the screen asks for it). Never signs in
 * without the link itself. `null` when the URL is not a sign-in link.
 */
export async function completeEmailLinkIfPresent(
  auth: Auth,
  url: string,
  emailIfAsked?: string,
): Promise<EmailLinkResult | null> {
  if (!isSignInWithEmailLink(auth, url)) return null;
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(EMAIL_KEY);
  } catch {
    saved = null;
  }
  const email = (emailIfAsked ?? saved ?? '').trim().toLowerCase();
  if (!email) return { ...fail('Enter the email address the link was sent to.'), needsEmail: true };
  try {
    await signInWithEmailLink(auth, email, url);
    try {
      window.localStorage.removeItem(EMAIL_KEY);
    } catch {
      /* ignore */
    }
    return ok;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') {
      return { ...fail(LINK_DEAD_MESSAGE), linkDead: true };
    }
    if (code === 'auth/invalid-email') {
      return { ...fail('That is not the email this link was sent to.'), needsEmail: true };
    }
    return fail(friendlyError(e));
  }
}

/** True when `url` is a Firebase sign-in link. */
export function isEmailLink(auth: Auth, url: string): boolean {
  return isSignInWithEmailLink(auth, url);
}

export async function signOut(auth: Auth): Promise<CommandResult> {
  try {
    await fbSignOut(auth);
    return ok;
  } catch (e) {
    return fail(friendlyError(e));
  }
}

export interface AppConfig {
  activeSeasonId: string | null;
  seasons: SeasonSummary[];
  superAdminEmails: string[];
}

export async function loadAppConfig(db: Firestore): Promise<AppConfig> {
  const snap = await getDoc(doc(db, 'config/app'));
  const d = snap.data() ?? {};
  return {
    activeSeasonId: typeof d.activeSeasonId === 'string' ? d.activeSeasonId : null,
    seasons: Array.isArray(d.seasons) ? d.seasons : [],
    superAdminEmails: Array.isArray(d.superAdminEmails) ? d.superAdminEmails.map((e: string) => e.toLowerCase()) : [],
  };
}

/**
 * Every place this email can go in the active season (D24): League HQ for league admins,
 * then each division role. Reads only the user's own member docs (one per division).
 */
export async function loadRoleChoices(db: Firestore, email: string, app?: AppConfig): Promise<RoleChoice[]> {
  const cfg = app ?? (await loadAppConfig(db));
  const choices: RoleChoice[] = [];
  if (cfg.superAdminEmails.includes(email)) choices.push({ role: 'super_admin' });
  const season = cfg.activeSeasonId;
  if (!season) return choices;
  const seasonInfo = cfg.seasons.find((s) => s.id === season);

  const order: DivisionRole[] = ['commissioner', 'coach', 'evaluator'];
  const perDivision = await Promise.all(
    DIVISION_ORDER.map(async (division) => {
      const divisionId = divisionDocId(season, division);
      const member = await getDoc(doc(db, `divisions/${divisionId}/members/${email}`)).catch(() => null);
      if (!member?.exists()) return [];
      const roles: DivisionRole[] = member.data().roles ?? [];
      const teamId: string | undefined = member.data().teamId;
      const label = seasonInfo ? `${DIVISION_LABELS[division]} · ${seasonInfo.label}` : DIVISION_LABELS[division];
      let teamLabel: string | undefined;
      if (roles.includes('coach') && teamId) {
        // Readable once the board is open to coaches; otherwise the card shows the division only.
        const div = await getDoc(doc(db, `divisions/${divisionId}`)).catch(() => null);
        const config = div?.exists() ? divisionFromDoc(div.id, div.data()) : null;
        const team = config?.teams.find((t) => t.id === teamId);
        if (config && team) {
          const coaches = team.coaches.map((c) => c.lastName).join('/');
          teamLabel = coaches ? `${teamDisplayName(config, team)} · ${coaches}` : teamDisplayName(config, team);
        }
      }
      return order
        .filter((r) => roles.includes(r))
        .map((role): RoleChoice => ({
          role,
          divisionId,
          divisionLabel: label,
          ...(role === 'coach' && teamId ? { teamId } : {}),
          ...(role === 'coach' && teamLabel ? { teamLabel } : {}),
        }));
    }),
  );
  return [...choices, ...perDivision.flat()];
}

/** Stamps `signedInAt` on each of the user's member docs (League HQ "✓ Signed in"). */
export async function stampSignedIn(db: Firestore, email: string, choices: RoleChoice[], now = Date.now()): Promise<void> {
  const ids = [...new Set(choices.map((c) => c.divisionId).filter((id): id is string => !!id))];
  await Promise.all(ids.map((id) => updateDoc(doc(db, `divisions/${id}/members/${email}`), { signedInAt: now }).catch(() => undefined)));
}

export { seasonLabel };
