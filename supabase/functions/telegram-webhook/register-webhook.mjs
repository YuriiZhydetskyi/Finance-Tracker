// Points the Telegram bot at the telegram-webhook function. Run once on the
// owner's PC after the function is deployed, and again after a new bot token.
//
//   $env:TELEGRAM_BOT_TOKEN = ...   (see docs/notifications.md, never as an argument)
//   node --env-file=web/.env.local supabase/functions/telegram-webhook/register-webhook.mjs
//
// The token is read from the environment only and is never printed. fetch
// errors quote the request URL, which contains it, so they are not printed either.

import process from 'node:process';
import { webhookSecret } from './webhook-secret.ts';

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const projectUrl = (process.argv[2] ?? process.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '');

// Telegram's answers are printed too: keep each on one line of the terminal.
function oneLine(text) {
  return String(text).replace(/[\n\r]/g, ' ');
}

function fail(message) {
  console.error(oneLine(message));
  process.exit(1);
}

async function call(method, payload) {
  let answer;
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    answer = await response.json();
  } catch {
    fail(`${method}: no answer from Telegram. Check the internet connection and try again.`);
  }
  if (answer.ok !== true) {
    fail(`${method}: Telegram refused (${answer.error_code}: ${answer.description}).`);
  }
  return answer.result;
}

if (!token) fail('TELEGRAM_BOT_TOKEN is not set in this terminal.');
if (!/^\d+:[\w-]+$/.test(token)) fail('TELEGRAM_BOT_TOKEN does not look like a bot token.');
if (!/^https:\/\/[a-z0-9.-]+$/.test(projectUrl)) {
  fail('Pass the Supabase project URL (https://<ref>.supabase.co) or set VITE_SUPABASE_URL.');
}

const bot = await call('getMe', {});
await call('setWebhook', {
  url: `${projectUrl}/functions/v1/telegram-webhook`,
  secret_token: await webhookSecret(token),
  allowed_updates: ['message'],
  max_connections: 5,
  drop_pending_updates: true,
});
const info = await call('getWebhookInfo', {});
console.log(oneLine(`Webhook of @${bot.username} is set: ${info.url}`));
if (info.last_error_message) {
  console.log(oneLine(`Last delivery error: ${info.last_error_message}`));
}
