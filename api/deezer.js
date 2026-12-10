/**
 * Vercel serverless function: read-only proxy to Deezer's public API.
 * api.deezer.com sends no CORS headers, so the web build can't call it directly.
 * Only public, key-less GET endpoints used for playlist import are allowed.
 *
 *   /api/deezer?path=/playlist/123/tracks?index=100   → https://api.deezer.com/playlist/123/tracks?index=100
 *   /api/deezer?resolve=https://link.deezer.com/s/xyz → {"url": "<final deezer.com url>"}
 */
const ALLOWED_PATH = /^\/(playlist|user|album|track|artist|search)(\/|\?|$)/;
const SHORT_LINK = /^https:\/\/(link\.deezer\.com|deezer\.page\.link)\//;

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }
  const { path, resolve } = req.query || {};
  try {
    if (typeof resolve === 'string') {
      if (!SHORT_LINK.test(resolve)) {
        res.status(400).json({ error: 'not_a_deezer_short_link' });
        return;
      }
      const r = await fetch(resolve, { redirect: 'follow' });
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.status(200).json({ url: r.url });
      return;
    }
    if (typeof path !== 'string' || !ALLOWED_PATH.test(path) || path.includes('..')) {
      res.status(400).json({ error: 'path_not_allowed' });
      return;
    }
    const upstream = await fetch(`https://api.deezer.com${path}`, { headers: { Accept: 'application/json' } });
    const text = await upstream.text();
    res.setHeader('Cache-Control', 'public, s-maxage=300');
    res.status(upstream.status).setHeader('Content-Type', 'application/json').send(text);
  } catch (e) {
    res.status(502).json({ error: 'upstream_failed' });
  }
};
