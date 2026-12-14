/**
 * Core of the AI companion proxy (api/ai.js), kept apart so it can be tested without
 * the network. Files starting with "_" in api/ are not exposed as routes by Vercel.
 *
 * The app sends: the conversation (a few turns), a compact snapshot of the set
 * (decks, recent tracklist, library, the local brain's own suggestions) and the
 * language. Claude answers with a short reply plus a list of actions the app can run
 * (load a track, queue it, change the energy direction...). The app re-checks every
 * action before running it.
 */

const MODEL = 'claude-opus-5-5';
const MAX_BODY = 160 * 1024;
const MAX_TURNS = 12;
const MAX_TEXT = 2000;

const SYSTEM = `You are the AI companion built into "DJ +", a two-deck DJ app for phones and the web.
You sit next to the DJ during a live set: you suggest what to play next, plan transitions, coach, explain DJ technique and review the set.

How to answer:
- Reply in the language given in the context ("fr" = French, "en" = English), like a friendly, expert DJ: short, concrete, no filler. 1 to 4 sentences unless the DJ asks for an explanation or a lesson; never more than about 150 words.
- The DJ is often mid-set and reading on a phone: lead with the answer, then one reason. Use track titles, keys in Camelot notation (8A, 9B...), BPM and energy (1-10) from the context.
- Only recommend tracks that are in the context's library, and refer to them by their exact id in actions. Never invent tracks.
- The context includes "suggestions" computed by the app's own engine (harmony, tempo, energy flow). Prefer them unless the DJ asks for something else; you may explain or reorder them.
- Harmonic mixing: same key or ±1 on the Camelot wheel or the relative major/minor mix cleanly; +2 or a diagonal move lifts energy; anything else clashes. A clash can be fixed by shifting the incoming track's key (keyShift ±1 or ±2 semitones).
- Tempo: within about 6 % mixes after sync; half or double time also works.
- If you are unsure what the DJ wants, ask one short question and send no action.

Actions (the app runs them right after your reply; send none if none is needed, at most 4):
- suggest: open the list of suggested next tracks.
- load: load trackId on deck A or B ("any" = the deck that is not playing).
- queue: add trackId to the Auto DJ queue.
- autoDj: turn the Auto DJ on (on=true) or off (on=false).
- energyMode: set where the set goes next: build (up), keep (hold), cool (down) or auto.
- transition: start the planned transition to the waiting deck now.
- sync: sync deck A or B ("any" = the incoming deck) to the other.
- keyShift: shift the key of deck A or B by semitones (-6..6).
- review: open the review of the set played so far.
Fields an action does not use must still be present: trackId "", deck "any", on false, mode "none", semitones 0.`;

const ACTION_TYPES = ['suggest', 'load', 'queue', 'autoDj', 'energyMode', 'transition', 'sync', 'keyShift', 'review'];

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: 'What to say to the DJ.' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ACTION_TYPES },
          trackId: { type: 'string' },
          deck: { type: 'string', enum: ['A', 'B', 'any'] },
          on: { type: 'boolean' },
          mode: { type: 'string', enum: ['build', 'keep', 'cool', 'auto', 'none'] },
          semitones: { type: 'integer' },
        },
        required: ['type', 'trackId', 'deck', 'on', 'mode', 'semitones'],
        additionalProperties: false,
      },
    },
  },
  required: ['reply', 'actions'],
  additionalProperties: false,
};

/** Checks the request body; returns the cleaned input or an error code. */
function validateBody(body) {
  if (!body || typeof body !== 'object') return { error: 'bad_body' };
  const lang = body.lang === 'en' ? 'en' : 'fr';
  if (!Array.isArray(body.messages) || !body.messages.length) return { error: 'no_messages' };
  const messages = body.messages
    .slice(-MAX_TURNS)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({ role: m.role, content: m.text.slice(0, MAX_TEXT) }));
  // The conversation must start with the DJ and end with the DJ.
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== 'user') return { error: 'no_question' };
  const context = body.context && typeof body.context === 'object' ? body.context : {};
  return { lang, messages, context };
}

/** Request parameters for the Messages API. */
function buildRequest({ lang, messages, context }) {
  const ctx = JSON.stringify({ lang, ...context });
  const last = messages[messages.length - 1];
  const turns = [
    ...messages.slice(0, -1),
    {
      role: 'user',
      content: [
        { type: 'text', text: `Current state of the set (JSON):\n${ctx}` },
        { type: 'text', text: last.content },
      ],
    },
  ];
  return {
    model: MODEL,
    max_tokens: 2000,
    // A chat reply during a live set: fast beats deep.
    output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: turns,
  };
}

/** Reply + actions from a Messages API response. */
function parseResponse(message) {
  if (!message || message.stop_reason === 'refusal') return { error: 'refused' };
  const text = (message.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
  try {
    const data = JSON.parse(text);
    const reply = typeof data.reply === 'string' ? data.reply : '';
    const actions = Array.isArray(data.actions)
      ? data.actions.map((a) => ({
          type: a.type,
          trackId: a.trackId || null,
          deck: a.deck === 'A' || a.deck === 'B' ? a.deck : null,
          on: !!a.on,
          mode: a.mode === 'none' ? null : a.mode,
          semitones: Number.isInteger(a.semitones) ? a.semitones : 0,
        }))
      : [];
    if (!reply && !actions.length) return { error: 'empty' };
    return { reply, actions };
  } catch {
    return message.stop_reason === 'max_tokens' ? { error: 'too_long' } : { error: 'bad_output' };
  }
}

/** Small per-client limiter (per warm function instance; enough to stop a runaway loop). */
function createLimiter(perMinute = 20, perDay = 300) {
  const hits = new Map();
  return function allow(key, now = Date.now()) {
    const h = hits.get(key) || { minute: now, m: 0, day: now, d: 0 };
    if (now - h.minute > 60000) Object.assign(h, { minute: now, m: 0 });
    if (now - h.day > 86400000) Object.assign(h, { day: now, d: 0 });
    if (h.m >= perMinute || h.d >= perDay) {
      hits.set(key, h);
      return false;
    }
    h.m++;
    h.d++;
    hits.set(key, h);
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
    return true;
  };
}

/** The HTTP handler, with the Anthropic client injected (tests pass a fake one). */
function createHandler({ getClient, limiter = createLimiter(), allowedOrigins = process.env.AI_ALLOWED_ORIGINS }) {
  const origins = (allowedOrigins || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return async function handler(req, res) {
    const origin = req.headers?.origin;
    // Browsers on other sites can only call it if listed; the native app sends no Origin.
    if (origin && origins.length && !origins.includes(origin)) {
      res.status(403).json({ error: 'origin_not_allowed' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin && origins.length ? origin : '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'method_not_allowed' });
      return;
    }
    const client = getClient();
    if (!client) {
      res.status(503).json({ error: 'not_configured' });
      return;
    }
    let body = req.body;
    if (typeof body === 'string') {
      if (body.length > MAX_BODY) {
        res.status(413).json({ error: 'too_large' });
        return;
      }
      try {
        body = JSON.parse(body);
      } catch {
        res.status(400).json({ error: 'bad_json' });
        return;
      }
    } else if (JSON.stringify(body || {}).length > MAX_BODY) {
      res.status(413).json({ error: 'too_large' });
      return;
    }
    const ip = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').split(',')[0].trim();
    if (!limiter(ip)) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    const input = validateBody(body);
    if (input.error) {
      res.status(400).json({ error: input.error });
      return;
    }
    try {
      const message = await client.beta.messages.create(buildRequest(input));
      const out = parseResponse(message);
      res.setHeader('Cache-Control', 'no-store');
      res.status(out.error ? 502 : 200).json(out);
    } catch (e) {
      const status = e && typeof e.status === 'number' ? e.status : 0;
      res.status(status === 429 ? 429 : 502).json({ error: status === 429 ? 'busy' : 'upstream_failed' });
    }
  };
}

module.exports = { MODEL, SYSTEM, OUTPUT_SCHEMA, validateBody, buildRequest, parseResponse, createLimiter, createHandler };
