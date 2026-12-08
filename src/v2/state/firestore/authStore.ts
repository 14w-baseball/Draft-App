/**
 * Sign-in state (D24) as a framework-free store. Talks to Firebase only through an
 * `AuthGateway`, so the routing rules are unit-tested without the network.
 */
import type { CommandResult, RoleChoice, SignedInUser } from '../../core';
import type { AppConfig } from '../../data/authRepo';
import { AuthSnapshot, resolveAuth } from '../views';

export interface AuthGateway {
  /** Calls back with the verified user (or null) now and on every change. */
  watch(onChange: (user: SignedInUser | null) => void): () => void;
  /**
   * Finishes a sign-in link in the current URL. `null` when the URL is not a link;
   * `{ ok: false }` when the email is needed (`emailIfAsked` missing on another device).
   */
  completeEmailLink(emailIfAsked?: string): Promise<CommandResult | null>;
  /** True when the current URL is a sign-in link. */
  hasEmailLink(): boolean;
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
  let loadToken = 0;
  const stamped = new Set<string>();

  let snapshot: AuthSnapshot = build();

  function build(): AuthSnapshot {
    const seasonLabel = app?.seasons.find((s) => s.id === app?.activeSeasonId)?.label ?? '';
    if (!authKnown || !linkChecked || rolesLoading || awaitingLinkUser) {
      return { status: 'loading', user, choices: [], active: null, emailLinkSentTo, seasonLabel };
    }
    const { status, active } = resolveAuth({ signedIn: !!user, emailLinkSentTo, needsEmailConfirm, choices, activeChoice });
    return { status, user, choices, active, emailLinkSentTo, seasonLabel };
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

  if (!linkChecked) {
    void gateway.completeEmailLink().then((result) => {
      linkChecked = true;
      needsEmailConfirm = !!result && !result.ok && !user;
      awaitingLinkUser = !!result?.ok && !user;
      changed();
    });
  }

  // Public app config (season label on the sign-in panel) before anyone signs in.
  void gateway
    .loadApp()
    .then((cfg) => {
      if (!app) {
        app = cfg;
        changed();
      }
    })
    .catch(() => undefined);

  const actions: AuthActions = {
    signInWithGoogle: () => gateway.signInWithGoogle(),
    sendEmailLink: async (email) => {
      const result = await gateway.sendEmailLink(email);
      if (result.ok) {
        emailLinkSentTo = email.trim().toLowerCase();
        changed();
      }
      return result;
    },
    confirmEmailLink: async (email) => {
      if (!needsEmailConfirm) return fail('Open the sign-in link from your email first.');
      const result = await gateway.completeEmailLink(email);
      if (!result) return fail('Open the sign-in link from your email first.');
      if (result.ok) {
        needsEmailConfirm = false;
        awaitingLinkUser = !user;
        changed();
      }
      return result;
    },
    cancelEmailLink: () => {
      emailLinkSentTo = null;
      needsEmailConfirm = false;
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
