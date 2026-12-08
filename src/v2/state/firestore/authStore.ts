/**
 * Sign-in state (D24) as a framework-free store. Talks to Firebase only through an
 * `AuthGateway`, so the routing rules are unit-tested without the network.
 */
import type { CommandResult, RoleChoice, SignedInUser } from '../../core';
import type { AppConfig, EmailLinkResult } from '../../data/authRepo';
import { AuthSnapshot, resolveAuth } from '../views';

export interface AuthGateway {
  /** Calls back with the verified user (or null) now and on every change. */
  watch(onChange: (user: SignedInUser | null) => void): () => void;
  /**
   * Finishes a sign-in link in the current URL. `null` when the URL is not a link;
   * `needsEmail` when the email must be asked for; `linkDead` when the link is expired/used.
   */
  completeEmailLink(emailIfAsked?: string): Promise<EmailLinkResult | null>;
  /** True when the current URL is a sign-in link. */
  hasEmailLink(): boolean;
  /** Removes the (used or dead) link from the address bar so a refresh doesn't replay it. */
  clearEmailLink(): void;
  signInWithGoogle(): Promise<CommandResult>;
  sendEmailLink(email: string): Promise<CommandResult>;
  signOut(): Promise<CommandResult>;
  loadApp(): Promise<AppConfig>;
  loadChoices(email: string, app: AppConfig): Promise<RoleChoice[]>;
  stampSignedIn(email: string, choices: RoleChoice[]): Promise<void>;
}

export interface AuthActions {
  signInWithGoogle(): Promise<CommandResult>;
  sendEmailLink(email: string): Promise<CommandResult>;
  confirmEmailLink(email: string): Promise<CommandResult>;
  cancelEmailLink(): void;
  chooseRole(choice: RoleChoice): void;
  switchRole(): void;
  signOut(): Promise<CommandResult>;
}

export interface AuthStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): AuthSnapshot;
  actions: AuthActions;
  dispose(): void;
}

const ok: CommandResult = { ok: true, warnings: [] };
const fail = (reason: string): CommandResult => ({ ok: false, reason, warnings: [] });

export function createAuthStore(gateway: AuthGateway): AuthStore {
  const listeners = new Set<() => void>();
  let user: SignedInUser | null = null;
  let authKnown = false;
  let rolesLoading = false;
  let choices: RoleChoice[] = [];
  let app: AppConfig | null = null;
  let activeChoice: RoleChoice | null = null;
  let emailLinkSentTo: string | null = null;
  let needsEmailConfirm = false;
  let linkChecked = !gateway.hasEmailLink();
  /** A link sign-in succeeded and Firebase has not reported the user yet. */
  let awaitingLinkUser = false;
  let notice: string | null = null;
  let loadToken = 0;
  const stamped = new Set<string>();

  let snapshot: AuthSnapshot = build();

  function build(): AuthSnapshot {
    const seasonLabel = app?.seasons.find((s) => s.id === app?.activeSeasonId)?.label ?? '';
    if (!authKnown || !linkChecked || rolesLoading || awaitingLinkUser) {
      return { status: 'loading', user, choices: [], active: null, emailLinkSentTo, seasonLabel, notice };
    }
    const { status, active } = resolveAuth({ signedIn: !!user, emailLinkSentTo, needsEmailConfirm, choices, activeChoice });
    return { status, user, choices, active, emailLinkSentTo, seasonLabel, notice };
  }
  function changed() {
    snapshot = build();
    for (const l of [...listeners]) l();
  }

  /** Loads roles for the signed-in user; a newer sign-in or reload wins. */
  async function loadRoles(forUser: SignedInUser) {
    const token = ++loadToken;
    rolesLoading = true;
    changed();
    try {
      const cfg = await gateway.loadApp();
      const found = await gateway.loadChoices(forUser.email, cfg);
      if (token !== loadToken) return;
      app = cfg;
      choices = found;
      if (!stamped.has(forUser.email)) {
        stamped.add(forUser.email);
        void gateway.stampSignedIn(forUser.email, found).catch(() => undefined);
      }
    } catch {
      if (token !== loadToken) return;
      choices = [];
    }
    rolesLoading = false;
    changed();
  }

  const stopWatching = gateway.watch((u) => {
    const sameUser = u?.email === user?.email;
    user = u;
    authKnown = true;
    if (u) {
      emailLinkSentTo = null;
      needsEmailConfirm = false;
      awaitingLinkUser = false;
    }
    if (!sameUser) {
      activeChoice = null;
      choices = [];
      if (u) {
        void loadRoles(u);
        return;
      }
      loadToken++;
      rolesLoading = false;
    }
    changed();
  });

  /** Applies the outcome of opening a link (on load, or after the email was confirmed). */
  function applyLinkResult(result: EmailLinkResult | null) {
    if (!result) return;
    if (result.ok) {
      needsEmailConfirm = false;
      awaitingLinkUser = !user;
      notice = null;
      gateway.clearEmailLink();
    } else if (result.needsEmail && !user) {
      needsEmailConfirm = true;
    } else {
      // Dead link or any other failure: back to the sign-in panel with the reason shown.
      needsEmailConfirm = false;
      notice = result.reason ?? 'That sign-in link did not work. Request a new one.';
      gateway.clearEmailLink();
    }
  }

  if (!linkChecked) {
    gateway
      .completeEmailLink()
      .catch((e: unknown): EmailLinkResult => ({ ok: false, reason: e instanceof Error ? e.message : String(e), warnings: [] }))
      .then((result) => {
        linkChecked = true;
        applyLinkResult(result);
        changed();
      });
  }

  const actions: AuthActions = {
    signInWithGoogle: () => {
      if (notice) {
        notice = null;
        changed();
      }
      return gateway.signInWithGoogle();
    },
    sendEmailLink: async (email) => {
      notice = null;
      const result = await gateway.sendEmailLink(email);
      if (result.ok) {
        emailLinkSentTo = email.trim().toLowerCase();
        changed();
      }
      return result;
    },
    confirmEmailLink: async (email) => {
      if (!needsEmailConfirm) return fail('Open the sign-in link from your email first.');
      let result: EmailLinkResult | null;
      try {
        result = await gateway.completeEmailLink(email);
      } catch (e) {
        result = { ok: false, reason: e instanceof Error ? e.message : String(e), warnings: [] };
      }
      if (!result) return fail('Open the sign-in link from your email first.');
      applyLinkResult(result);
      changed();
      return result.ok ? ok : fail(result.reason ?? 'That sign-in link did not work.');
    },
    cancelEmailLink: () => {
      if (needsEmailConfirm) gateway.clearEmailLink();
      emailLinkSentTo = null;
      needsEmailConfirm = false;
      notice = null;
      changed();
    },
    chooseRole: (choice) => {
      activeChoice = choice;
      changed();
    },
    switchRole: () => {
      activeChoice = null;
      // Roles may have changed since sign-in (a commissioner added this user, say).
      if (user) void loadRoles(user);
      else changed();
    },
    signOut: async () => {
      const result = await gateway.signOut();
      return result.ok ? ok : result;
    },
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    actions,
    dispose: () => {
      stopWatching();
      listeners.clear();
    },
  };
}
