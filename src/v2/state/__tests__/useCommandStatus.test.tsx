// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CommandResult } from '../contracts';
import { useCommandStatus } from '../useCommandStatus';

/** A command whose calls resolve only when the test says so. */
function deferredCommand() {
  const pending: ((r: CommandResult) => void)[] = [];
  const run = () => new Promise<CommandResult>((resolve) => pending.push(resolve));
  return { run, resolve: (i: number, r: CommandResult) => pending[i](r) };
}
const OK: CommandResult = { ok: true, warnings: [] };
const FAIL = (reason: string): CommandResult => ({ ok: false, reason, warnings: [] });

describe('useCommandStatus', () => {
  it('only the newest overlapping call updates status', async () => {
    const d = deferredCommand();
    const commands = { save: d.run };
    const { result } = renderHook(() => useCommandStatus(commands));

    let first!: Promise<CommandResult>;
    let second!: Promise<CommandResult>;
    act(() => {
      first = result.current.commands.save();
      second = result.current.commands.save();
    });
    await act(async () => {
      d.resolve(0, FAIL('old')); // older call finishes first
      await first;
    });
    expect(result.current.status.save).toEqual({ pending: true, error: null });
    await act(async () => {
      d.resolve(1, OK);
      await second;
    });
    expect(result.current.status.save).toEqual({ pending: false, error: null });
  });

  it('starts from idle when the commands change, ignoring calls from the old set', async () => {
    const a = deferredCommand();
    const b = { save: async () => OK };
    const { result, rerender } = renderHook(({ c }) => useCommandStatus(c), {
      initialProps: { c: { save: a.run } as { save: () => Promise<CommandResult> } },
    });
    let call!: Promise<CommandResult>;
    act(() => {
      call = result.current.commands.save();
    });
    expect(result.current.status.save.pending).toBe(true);

    rerender({ c: b });
    expect(result.current.status.save).toEqual({ pending: false, error: null });
    await act(async () => {
      a.resolve(0, FAIL('from the old division'));
      await call;
    });
    expect(result.current.status.save).toEqual({ pending: false, error: null });
  });

  it('latest follows the most recent command and reset clears it', async () => {
    const commands = { a: async () => FAIL('bad email'), b: async () => OK };
    const { result } = renderHook(() => useCommandStatus(commands));
    await act(async () => {
      await result.current.commands.a();
    });
    expect(result.current.latest.error).toBe('bad email');
    await act(async () => {
      await result.current.commands.b();
    });
    expect(result.current.latest).toEqual({ pending: false, error: null });
    expect(result.current.status.a.error).toBe('bad email');
    act(() => result.current.reset());
    expect(result.current.status.a.error).toBeNull();
  });

  it('turns a thrown error into a failed result and never updates after unmount', async () => {
    const d = deferredCommand();
    const commands = { boom: async (): Promise<CommandResult> => { throw new Error('network down'); }, slow: d.run };
    const { result, unmount } = renderHook(() => useCommandStatus(commands));
    let res!: CommandResult;
    await act(async () => {
      res = await result.current.commands.boom();
    });
    expect(res).toEqual({ ok: false, reason: 'network down', warnings: [] });
    expect(result.current.status.boom.error).toBe('network down');

    let slow!: Promise<CommandResult>;
    act(() => {
      slow = result.current.commands.slow();
    });
    unmount();
    d.resolve(0, OK);
    await expect(slow).resolves.toEqual(OK); // no "update on unmounted component" crash
  });
});
