// The secret Telegram repeats in X-Telegram-Bot-Api-Secret-Token.
//
// Derived from the bot token instead of being one more secret to create, store
// and rotate: whoever has the bot token controls the bot anyway, and HMAC does
// not reveal it. register-webhook.mjs computes the same value on the owner's PC.

const PURPOSE = 'finance-tracker/telegram-webhook/v1';

export async function webhookSecret(botToken: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(botToken),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(PURPOSE));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
