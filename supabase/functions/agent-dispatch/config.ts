// Deno-runtime glue: env loading + Supabase client construction. Everything
// else in this folder is runtime-portable and receives these as DispatchDeps.

import { createClient } from '@supabase/supabase-js';
import { createClaudeTrigger, isClaudeFireUrl } from './claude.ts';
import type { DispatchDeps } from './handler.ts';
import { createTelegramClient } from './telegram.ts';

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Required env var ${name} is not set`);
  return value;
}

function optionalEnv(name: string): string | null {
  const value = Deno.env.get(name)?.trim();
  return value ? value : null;
}

export function loadDispatchDeps(): DispatchDeps {
  const db = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const portableFetch: typeof fetch = (input, init) => fetch(input, init);

  // A missing secret switches one half off; the settings page then says so.
  const botToken = optionalEnv('TELEGRAM_BOT_TOKEN');
  const fireUrl = optionalEnv('CLAUDE_FIRE_URL');
  const fireToken = optionalEnv('CLAUDE_FIRE_TOKEN');
  const fireUrlValid = fireUrl !== null && isClaudeFireUrl(fireUrl);
  if (fireUrl && !fireUrlValid) console.warn('CLAUDE_FIRE_URL is not a Claude trigger URL');

  return {
    db,
    cronToken: requiredEnv('RECEIPT_IMPORT_CRON_TOKEN'),
    telegram: botToken ? createTelegramClient({ token: botToken, fetch: portableFetch }) : null,
    claude:
      fireUrlValid && fireToken
        ? createClaudeTrigger({ url: fireUrl, token: fireToken, fetch: portableFetch })
        : null,
    now: () => Date.now(),
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    log: console,
  };
}
