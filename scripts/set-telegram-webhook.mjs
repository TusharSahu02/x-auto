/* global process, console, fetch */
const token = process.env.TELEGRAM_BOT_TOKEN;
const workerUrl = process.env.SERVERLESS_API_URL;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!token || !workerUrl || !secret) {
  console.error('Set TELEGRAM_BOT_TOKEN, SERVERLESS_API_URL and TELEGRAM_WEBHOOK_SECRET.');
  process.exit(1);
}
const url = `${workerUrl.replace(/\/$/, '')}/telegram/webhook/${secret}`;
const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ url, secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false }),
});
const result = await response.json();
if (!response.ok || !result.ok) throw new Error(result.description || `setWebhook failed (${response.status})`);
console.log('Telegram webhook configured successfully.');