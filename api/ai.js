/**
 * Vercel serverless function: the AI companion's proxy to Claude.
 * The Anthropic API key stays here, on the server (Vercel env var ANTHROPIC_API_KEY):
 * it is never shipped in the app. Without the key the route answers 503 and the app
 * keeps working with its built-in (offline) brain.
 *
 * Optional env vars:
 *   AI_ALLOWED_ORIGINS   comma-separated web origins allowed to call it (default: any)
 */
const Anthropic = require('@anthropic-ai/sdk');
const { createHandler } = require('./_ai-core.js');

let client = null;

module.exports = createHandler({
  getClient() {
    if (!process.env.ANTHROPIC_API_KEY) return null;
    if (!client) client = new (Anthropic.default || Anthropic)({ maxRetries: 1, timeout: 30000 });
    return client;
  },
});
