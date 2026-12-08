import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommandResult, CommandState } from './contracts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AsyncCommands<C> = { [K in keyof C]: (...args: any[]) => Promise<CommandResult> };

const IDLE: CommandState = { pending: false, error: null };

interface StatusState<C> {
  /** The commands object this status belongs to; a new one starts from idle. */
  owner: C;
  byName: Partial<Record<keyof C, CommandState>>;
  /** The command started most recently. */
  last: keyof C | null;
}

export interface CommandStatusResult<C> {
  commands: C;
  status: Record<keyof C, CommandState>;
  /** Status of the most recently started command (idle before any). */
  latest: CommandState;
  /** Back to idle for every command (e.g. leaving a screen state). */
  reset(): void;
}

/**
 * Wraps a set of commands so each one tracks `pending` and the last `error`. Commands
 * still resolve to their `CommandResult`; a thrown error becomes `{ ok: false }`.
 *
 * - Overlapping calls to one command: only the newest call updates its status.
 * - A new `commands` object (e.g. another division) starts from idle.
 * - Nothing updates after unmount.
 *
 * Shared by the mock and real hooks. Pass a memoised `commands` object.
 */
export function useCommandStatus<C extends AsyncCommands<C>>(commands: C): CommandStatusResult<C> {
  const [state, setState] = useState<StatusState<C>>({ owner: commands, byName: {}, last: null });
  const mounted = useRef(false);
  /** The commands currently in use; calls from an older set never write status. */
  const owner = useRef(commands);
  /** Latest call number per command, for the current `commands` only. */
  const callIds = useRef(new Map<keyof C, number>());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (owner.current !== commands) {
      owner.current = commands;
      callIds.current = new Map();
    }
  }, [commands]);

  const wrapped = useMemo(() => {
    const out = {} as C;
    for (const name of Object.keys(commands) as (keyof C)[]) {
      const set = (callId: number, next: CommandState, started: boolean) => {
        if (!mounted.current || owner.current !== commands || callIds.current.get(name) !== callId) return;
        setState((prev) => {
          const base: StatusState<C> = prev.owner === commands ? prev : { owner: commands, byName: {}, last: null };
          return { owner: commands, byName: { ...base.byName, [name]: next }, last: started ? name : base.last };
        });
      };
      out[name] = (async (...args: unknown[]) => {
        const callId = (callIds.current.get(name) ?? 0) + 1;
        callIds.current.set(name, callId);
        set(callId, { pending: true, error: null }, true);
        let result: CommandResult;
        try {
          result = await (commands[name] as (...a: unknown[]) => Promise<CommandResult>)(...args);
        } catch (e) {
          result = { ok: false, reason: e instanceof Error ? e.message : String(e), warnings: [] };
        }
        set(callId, { pending: false, error: result.ok ? null : result.reason ?? 'Something went wrong.' }, false);
        return result;
      }) as C[keyof C];
    }
    return out;
  }, [commands]);

  const current: StatusState<C> = state.owner === commands ? state : { owner: commands, byName: {}, last: null };

  const status = useMemo(() => {
    const out = {} as Record<keyof C, CommandState>;
    for (const name of Object.keys(commands) as (keyof C)[]) out[name] = current.byName[name] ?? IDLE;
    return out;
  }, [commands, current.byName]);

  const reset = useCallback(() => {
    callIds.current = new Map();
    if (mounted.current) setState({ owner: commands, byName: {}, last: null });
  }, [commands]);

  const latest = current.last !== null ? status[current.last] : IDLE;
  return { commands: wrapped, status, latest, reset };
}
