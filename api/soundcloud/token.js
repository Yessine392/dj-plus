/**
 * Vercel serverless function: SoundCloud OAuth token proxy.
 * The app sends {grant_type, code, code_verifier, redirect_uri} or {grant_type, refresh_token};
 * this adds the client secret (kept server-side) and forwards to SoundCloud.
 *
 * Vercel env vars: SOUNDCLOUD_CLIENT_ID, SOUNDCLOUD_CLIENT_SECRET
 */
const ALLOWED = new Set(['grant_type', 'code', 'code_verifier', 'redirect_uri', 'refresh_token']);

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  const clientId = process.env.SOUNDCLOUD_CLIENT_ID;
  const secret = process.env.SOUNDCLOUD_CLIENT_SECRET;
  if (!clientId || !secret) {
    res.status(500).json({ error: 'soundcloud_not_configured' });
    return;
  }
  const input = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  if (input.grant_type !== 'authorization_code' && input.grant_type !== 'refresh_token') {
    res.status(400).json({ error: 'unsupported_grant_type' });
    return;
  }
  const form = new URLSearchParams({ client_id: clientId, client_secret: secret });
  for (const [k, v] of Object.entries(input)) if (ALLOWED.has(k) && typeof v === 'string') form.set(k, v);

  const upstream = await fetch('https://secure.soundcloud.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json; charset=utf-8' },
    body: form.toString(),
  });
  const text = await upstream.text();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.status(upstream.status).setHeader('Content-Type', 'application/json').send(text);
};
