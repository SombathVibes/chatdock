#!/usr/bin/env node
// Choose where Telegram sends the bot's messages.
//
//   node scripts/telegram-webhook.mjs on https://your-api.vercel.app
//   node scripts/telegram-webhook.mjs off       # back to this computer (long polling)
//   node scripts/telegram-webhook.mjs status

import { createHmac } from 'node:crypto';

try {
  process.loadEnvFile('.env');
} catch {}

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is not set in .env');
  process.exit(1);
}
const root = process.env.TELEGRAM_API_URL?.trim() || 'https://api.telegram.org';
const call = async (method, body = {}) => {
  const res = await fetch(`${root}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description);
  return data.result;
};

const [action, address] = process.argv.slice(2);
if (action === 'on' && address?.startsWith('https://')) {
  await call('setWebhook', {
    url: `${new URL(address).origin}/api/webhooks/telegram`,
    // Same recipe as webhookSecret() in telegram.service.ts.
    secret_token: createHmac('sha256', token).update('dl-chat telegram webhook').digest('hex'),
    allowed_updates: ['message', 'business_connection', 'business_message'],
  });
} else if (action === 'off') {
  await call('deleteWebhook');
} else if (action !== 'status') {
  console.error('Usage: node scripts/telegram-webhook.mjs on https://your-api.vercel.app | off | status');
  process.exit(1);
}
const info = await call('getWebhookInfo');
console.log(info.url ? `Messages go to: ${info.url}` : 'Messages go to the computer running DL Chat (no webhook).');
console.log(`Waiting: ${info.pending_update_count}${info.last_error_message ? `, last error: ${info.last_error_message}` : ''}`);
