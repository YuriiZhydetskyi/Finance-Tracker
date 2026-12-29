#!/usr/bin/env node
// Command line over the agent-api Edge Function, for an unattended Claude run in a
// fresh checkout: no npm install, no Supabase keys. It needs FT_AGENT_URL. The token is
// added by the proxy of the cloud environment, or comes from FT_AGENT_TOKEN elsewhere.
//   node tools/agent/ft.mjs help
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { relaunchPlan } from './lib/runtime.mjs';

const plan = relaunchPlan(
  process.env,
  process.versions.node,
  process.features.typescript,
  existsSync,
);
if (plan) {
  const child = spawnSync(
    process.execPath,
    [...plan.flags, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, ...plan.env } },
  );
  process.exit(child.status ?? 1);
}

const { main } = await import('./lib/cli.mjs');
process.exitCode = await main(process.argv.slice(2));
