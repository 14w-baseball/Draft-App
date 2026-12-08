import { describe, expect, it, vi } from 'vitest';
import type { CommandResult, RoleChoice, SignedInUser } from '../../core';
import type { AppConfig } from '../../data/authRepo';
import { AuthGateway, createAuthStore } from '../firestore/authStore';

const OK: CommandResult = { ok: true, warnings: [] };
const APP: AppConfig = {
  activeSeasonId: '2027_SPRING',
  seasons: [{ id: '2027_SPRING', year: 2027, type: 'SPRING', label: 'Spring 2027' }],
  superAdminEmails: ['admin@example.com'],
};
const COMMISH: RoleChoice = { role: 'commissioner', divisionId: '2027_SPRING_aaa', divisionLabel: 'AAA · Spring 2027' };
const COACH: RoleChoice = { role: 'coach', divisionId: '2027_SPRING_aaa', divisionLabel: 'AAA · Spring 2027', teamId: 'team-1' };

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A gateway driven by the test: `emit(user)` plays Firebase's auth callback. */
function fakeGateway(opts: { roles?: Record<string, RoleChoice[]>; link?: 'none' | 'here' | 'elsewhere' } = {}) {
  let listener: ((u: SignedInUser | null) => void) | null = null;
  const roles = opts.roles ?? {};
  let link = opts.link ?? 'none';
  const gw = {
    watch: (cb: (u: SignedInUser | null) => void) => {
      listener = cb;
      return () => (listener = null);
    },
    hasEmailLink: () => link !== 'none',
    completeEmailLink: vi.fn(async (emailIfAsked?: string): Promise<CommandResult | null> => {
      if (link === 'none') return null;
      if (link === 'elsewhere' && !emailIfAsked) return { ok: false, reason: 'Enter the email address the link was sent to.', warnings: [] };
      link = 'none';
      // Firebase reports the new user only after the link call has resolved.
      setTimeout(() => listener?.({ email: emailIfAsked ?? 'coach@example.com', displayName: 'Linked' }), 0);
      return OK;
    }),
    signInWithGoogle: vi.fn(async () => OK),
    sendEmailLink: vi.fn(async (email: string) =>
      /@/.test(email) ? OK : ({ ok: false, reason: 'Enter a valid email address.', warnings: [] } as CommandResult),
    ),
    signOut: vi.fn(async () => {
      listener?.(null);
      return OK;
    }),
    loadApp: vi.fn(async () => APP),
    loadChoices: vi.fn(async (email: string) => roles[email] ?? []),
    stampSignedIn: vi.fn(async () => undefined),
  } satisfies AuthGateway;
  return { gw, emit: (u: SignedInUser | null) => listener?.(u) };
}

const user = (email: string): SignedInUser => ({ email, displayName: email });

describe('auth store (D24 routing)', () => {
  it('is loading until Firebase reports, then signed out with the season label', async () => {
    const { gw, emit } = fakeGateway();
    const store = createAuthStore(gw);
    expect(store.getSnapshot().status).toBe('loading');
    emit(null);
    await tick();
    expect(store.getSnapshot()).toMatchObject({ status: 'signed_out', seasonLabel: 'Spring 2027' });
  });

  it('one role goes straight in; the sign-in is stamped once', async () => {
    const { gw, emit } = fakeGateway({ roles: { 'c@example.com': [COACH] } });
    const store = createAuthStore(gw);
    emit(user('c@example.com'));
    expect(store.getSnapshot().status).toBe('loading');
    await tick();
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', active: COACH });
    emit(user('c@example.com')); // token refresh: same user, no reload
    await tick();
    expect(gw.loadChoices).toHaveBeenCalledTimes(1);
    expect(gw.stampSignedIn).toHaveBeenCalledTimes(1);
  });

  it('more than one role asks every time; switchRole returns to the chooser', async () => {
    const { gw, emit } = fakeGateway({ roles: { 'p@example.com': [{ role: 'super_admin' }, COMMISH, COACH] } });
    const store = createAuthStore(gw);
    emit(user('p@example.com'));
    await tick();
    expect(store.getSnapshot()).toMatchObject({ status: 'choose_role', active: null });
    store.actions.chooseRole(COMMISH);
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', active: COMMISH });
    store.actions.switchRole();
    await tick();
    expect(store.getSnapshot()).toMatchObject({ status: 'choose_role', active: null });
    expect(gw.loadChoices).toHaveBeenCalledTimes(2); // roles re-read on switch
  });

  it('no roles: "You\'re not set up yet"', async () => {
    const { gw, emit } = fakeGateway();
    const store = createAuthStore(gw);
    emit(user('nobody@example.com'));
    await tick();
    expect(store.getSnapshot().status).toBe('not_set_up');
  });

  it('email link: sent → cancel; bad email keeps signed_out', async () => {
    const { gw, emit } = fakeGateway();
    const store = createAuthStore(gw);
    emit(null);
    await tick();
    expect((await store.actions.sendEmailLink('nope')).ok).toBe(false);
    expect(store.getSnapshot().status).toBe('signed_out');
    expect((await store.actions.sendEmailLink(' Sam@Example.com ')).ok).toBe(true);
    expect(store.getSnapshot()).toMatchObject({ status: 'email_link_sent', emailLinkSentTo: 'sam@example.com' });
    store.actions.cancelEmailLink();
    expect(store.getSnapshot().status).toBe('signed_out');
  });

  it('a link opened on the requesting device signs straight in', async () => {
    const { gw, emit } = fakeGateway({ link: 'here', roles: { 'coach@example.com': [COACH] } });
    const store = createAuthStore(gw);
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().status));
    emit(null);
    for (let i = 0; i < 4; i++) await tick();
    // Finishing the link never flashes the sign-in panel.
    expect(seen).not.toContain('signed_out');
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', user: { email: 'coach@example.com' } });
  });

  it('a link opened on another device asks for the email, then signs in', async () => {
    const { gw, emit } = fakeGateway({ link: 'elsewhere', roles: { 'sam@example.com': [COACH] } });
    const store = createAuthStore(gw);
    emit(null);
    await tick();
    expect(store.getSnapshot().status).toBe('confirm_email');
    expect((await store.actions.confirmEmailLink('sam@example.com')).ok).toBe(true);
    await tick();
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', user: { email: 'sam@example.com' } });
    expect(gw.completeEmailLink).toHaveBeenLastCalledWith('sam@example.com');
  });

  it('signing out clears the chosen role; a slow role load for an old user is ignored', async () => {
    let release: (v: RoleChoice[]) => void = () => undefined;
    const { gw, emit } = fakeGateway({ roles: { 'b@example.com': [COACH] } });
    gw.loadChoices.mockImplementationOnce(() => new Promise<RoleChoice[]>((r) => (release = r)));
    const store = createAuthStore(gw);
    emit(user('a@example.com')); // slow
    emit(user('b@example.com')); // fast
    await tick();
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', user: { email: 'b@example.com' } });
    release([COMMISH, COACH]);
    await tick();
    expect(store.getSnapshot().choices).toEqual([COACH]);
    await store.actions.signOut();
    expect(store.getSnapshot()).toMatchObject({ status: 'signed_out', active: null, choices: [] });
  });
});
