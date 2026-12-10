// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CommandResult, DraftCommands, LeagueCommands, RoleChoice } from '../../core';
import type { AuthStore } from '../firestore/authStore';
import type { DivisionStore } from '../firestore/divisionStore';
import type { LeagueStore } from '../firestore/leagueStore';
import { createStoreHooks } from '../firestore/storeHooks';
import { buildAaaFixture, MOCK_AAA_ID, MOCK_COMMISSIONER } from '../mock/fixtures';
import { AuthSnapshot, buildDraftView, LeagueSnapshot } from '../views';

const OK: CommandResult = { ok: true, warnings: [] };
const COMMISH: RoleChoice = { role: 'commissioner', divisionId: MOCK_AAA_ID, divisionLabel: 'AAA · Spring 2027' };

function fakeAuth(initial: Partial<AuthSnapshot>) {
  const listeners = new Set<() => void>();
  let snap: AuthSnapshot = { status: 'signed_out', user: null, choices: [], active: null, emailLinkSentTo: null, seasonLabel: '', notice: null, ...initial };
  const store: AuthStore = {
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSnapshot: () => snap,
    actions: {
      signInWithGoogle: vi.fn(async () => OK),
      sendEmailLink: vi.fn(async () => OK),
      confirmEmailLink: vi.fn(async () => ({ ok: false, reason: 'Wrong email.', warnings: [] })),
      cancelEmailLink: vi.fn(),
      chooseRole: vi.fn(),
      switchRole: vi.fn(),
      signOut: vi.fn(async () => OK),
    },
    dispose: () => undefined,
  };
  return {
    store,
    set(next: Partial<AuthSnapshot>) {
      snap = { ...snap, ...next };
      listeners.forEach((l) => l());
    },
  };
}

function setup(auth: Partial<AuthSnapshot>) {
  const a = fakeAuth(auth);
  const f = buildAaaFixture();
  const makePick = vi.fn(async () => OK);
  const openDivision = vi.fn((_id: string, viewer): DivisionStore => {
    const snap = buildDraftView(f, viewer, Date.now(), { offline: true, hasPendingWrites: true });
    return {
      subscribe: () => () => undefined,
      getSnapshot: () => snap,
      commands: { makePick } as unknown as DraftCommands,
    };
  });
  const league: LeagueSnapshot = { loading: false, error: null, seasons: [], activeSeasonId: '2027_SPRING', divisions: [], leagueAdmins: ['a@example.com'] };
  const openLeague = vi.fn(
    (): LeagueStore => ({ subscribe: () => () => undefined, getSnapshot: () => league, commands: {} as LeagueCommands }),
  );
  const hooks = createStoreHooks({ auth: a.store, openDivision, openLeague });
  return { a, hooks, openDivision, openLeague, makePick };
}

describe('store-backed hooks', () => {
  it('signed out: useDraft shows why, every command exists and refuses, nothing is opened', async () => {
    const { hooks, openDivision } = setup({});
    const { result } = renderHook(() => hooks.useDraft(MOCK_AAA_ID));
    expect(result.current.error).toBe('Sign in to see this division.');
    expect(result.current.status.makePick).toEqual({ pending: false, error: null });
    expect(Object.keys(result.current.status)).toHaveLength(23);
    let r: CommandResult | undefined;
    await act(async () => {
      r = await result.current.commands.undoLastPick();
    });
    expect(r?.ok).toBe(false);
    expect(openDivision).not.toHaveBeenCalled();
  });

  it('no role in this division: access error without opening a listener', () => {
    const { hooks, openDivision } = setup({ status: 'ready', user: { email: 'x@example.com', displayName: 'X' }, choices: [] });
    const { result } = renderHook(() => hooks.useDraft(MOCK_AAA_ID));
    expect(result.current.error).toBe('You do not have access to this division.');
    expect(openDivision).not.toHaveBeenCalled();
  });

  it('commissioner: one store per division + viewer, shared by every component', async () => {
    const { hooks, openDivision, makePick } = setup({
      status: 'ready',
      user: { email: MOCK_COMMISSIONER, displayName: 'Pat' },
      choices: [COMMISH],
      active: COMMISH,
    });
    const one = renderHook(() => hooks.useDraft(MOCK_AAA_ID));
    const two = renderHook(() => hooks.useDraft(MOCK_AAA_ID));
    expect(openDivision).toHaveBeenCalledTimes(1);
    expect(openDivision.mock.calls[0][1]).toMatchObject({ email: MOCK_COMMISSIONER, isCommissioner: true, canManage: true });
    expect(one.result.current).toMatchObject({ offline: true, hasPendingWrites: true });
    expect(one.result.current.columns).toHaveLength(12);
    expect(two.result.current.derived?.pool.length).toBe(120);
    await act(async () => {
      await one.result.current.commands.makePick('p-001');
    });
    expect(makePick).toHaveBeenCalledWith('p-001');
  });

  it('League HQ only for league admins', () => {
    const s = setup({ status: 'ready', user: { email: 'a@example.com', displayName: 'A' }, choices: [COMMISH], active: COMMISH });
    const { result, rerender } = renderHook(() => s.hooks.useLeagueHQ());
    expect(result.current.error).toBe('League HQ is for league admins.');
    expect(s.openLeague).not.toHaveBeenCalled();
    act(() => s.a.set({ choices: [{ role: 'super_admin' }, COMMISH] }));
    rerender();
    expect(result.current.error).toBeNull();
    expect(result.current.leagueAdmins).toEqual(['a@example.com']);
    expect(s.openLeague).toHaveBeenCalledWith('a@example.com');
  });

  it('useAuth: snapshot plus actions; the latest action failure shows in `command`', async () => {
    const { a, hooks } = setup({ status: 'confirm_email' });
    const { result } = renderHook(() => hooks.useAuth());
    expect(result.current.status).toBe('confirm_email');
    await act(async () => {
      await result.current.confirmEmailLink('wrong@example.com');
    });
    expect(result.current.command).toEqual({ pending: false, error: 'Wrong email.' });
    act(() => result.current.cancelEmailLink());
    expect(result.current.command).toEqual({ pending: false, error: null });
    expect(a.store.actions.cancelEmailLink).toHaveBeenCalled();
  });
});
