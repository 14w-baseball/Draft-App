import { useMemo, useRef, useState } from 'react';
import type { CommandResult, CommandState } from './contracts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AsyncCommands<C> = { [K in keyof C]: (...args: any[]) => Promise<CommandResult> };

const IDLE: CommandState = { pending: false, error: null };

/**
 * Wraps a set of commands so each one tracks `pending` and the last `error`. Commands
 * still resolve to their `CommandResult`; a thrown error becomes `{ ok: false }`.
 * Shared by the mock and real hooks. Pass a memoised `commands` object.
 */
export function useCommandStatus<C extends AsyncCommands<C>>(
  commands: C,
): { commands: C; status: Record<keyof C, CommandState> } {
  const [status, setStatus] = useState<Partial<Record<keyof C, CommandState>>>({});
  const mounted = useRef(true);

  const wrapped = useMemo(() => {
    mounted.current = true;
    const out = {} as C;
    for (const name of Object.keys(commands) as (keyof C)[]) {
      const set = (state: CommandState) => {
        if (mounted.current) setStatus((prev) => ({ ...prev, [name]: state }));
      };
      out[name] = (async (...args: unknown[]) => {
        set({ pending: true, error: null });
        let result: CommandResult;
        try {
          result = await (commands[name] as (...a: unknown[]) => Promise<CommandResult>)(...args);
        } catch (e) {
          result = { ok: false, reason: e instanceof Error ? e.message : String(e), warnings: [] };
        }
        set({ pending: false, error: result.ok ? null : result.reason ?? 'Something went wrong.' });
        return result;
      }) as C[keyof C];
    }
    return out;
  }, [commands]);

  const full = useMemo(() => {
    const out = {} as Record<keyof C, CommandState>;
    for (const name of Object.keys(commands) as (keyof C)[]) out[name] = status[name] ?? IDLE;
    return out;
  }, [commands, status]);

  return { commands: wrapped, status: full };
}
