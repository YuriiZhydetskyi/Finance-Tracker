// Deno-runtime glue: env loading + Supabase client construction. Everything
// else in this folder is runtime-portable and receives these as WebhookDeps.

import { createClient } from '@supabase/supabase-js';
import type { WebhookDeps } from './handler.ts';

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Required env var ${name} is not set`);
  return value;
}

export function loadWebhookDeps(): WebhookDeps {
  const db = createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { db, botToken: Deno.env.get('TELEGRAM_BOT_TOKEN')?.trim() || null, log: console };
}
