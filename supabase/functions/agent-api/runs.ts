import type { Op } from './handler.ts';
import { ApiError, optionalText, rpc, text } from './context.ts';

type StartedRun = { busy: boolean; run_id: string; started_at?: string; heartbeat_at?: string };

export const runOps: Record<string, Op> = {
  start_run: {
    heartbeat: false,
    async run(ctx, body) {
      const started = await rpc<StartedRun>(ctx, 'start_agent_run', {
        p_id:
          optionalText(body, 'run_id', { max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }) ??
          ctx.deps.newId(),
        p_token_id: ctx.token_id,
        p_trigger: optionalText(body, 'trigger', { max: 200 }),
      });
      if (started.busy) {
        return {
          ...started,
          next: 'Another run is working. Stop now and change nothing: it picks up new work itself.',
        };
      }
      return { ...started, work: await rpc(ctx, 'agent_work_summary') };
    },
  },

  // Every authenticated call is a sign of life already; this one is for long reading.
  heartbeat: {
    run(ctx) {
      if (!ctx.run_id) {
        throw new ApiError(409, 'no_run', 'There is no unfinished run', 'Start one: start_run.');
      }
      return Promise.resolve({ run_id: ctx.run_id });
    },
  },

  work: {
    async run(ctx) {
      return { run_id: ctx.run_id, work: await rpc(ctx, 'agent_work_summary') };
    },
  },

  finish_run: {
    async run(ctx, body) {
      const summary = text(body, 'summary', {
        max: 4000,
        hint: 'One short paragraph in Ukrainian: what was done, what is left for the owner.',
      });
      // A repeated call after a lost reply finds nothing to finish, which is fine.
      if (!ctx.run_id) return { status: 'already_finished' };
      await rpc(ctx, 'finish_agent_run', { p_run_id: ctx.run_id, p_summary: summary });
      return { run_id: ctx.run_id, status: 'finished' };
    },
  },
};
