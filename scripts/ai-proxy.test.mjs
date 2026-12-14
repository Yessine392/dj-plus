import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../api/_ai-core.js');

function fakeRes() {
  const r = { statusCode: 0, headers: {}, body: undefined };
  r.setHeader = (k, v) => (r.headers[k.toLowerCase()] = v);
  r.status = (c) => ((r.statusCode = c), r);
  r.json = (b) => ((r.body = b), r);
  r.end = () => r;
  return r;
}
const req = (body, extra = {}) => ({ method: 'POST', headers: { 'x-forwarded-for': '1.2.3.4' }, body, ...extra });
const body = { lang: 'fr', messages: [{ role: 'user', text: 'Que jouer ensuite ?' }], context: { library: [{ id: 't1', t: 'Song' }] } };

test('request: Claude Opus 5.5, structured output, cached system prompt, context with the question', () => {
  const p = core.buildRequest(core.validateBody(body));
  assert.equal(p.model, 'claude-opus-5-5');
  assert.equal(p.output_config.format.type, 'json_schema');
  assert.equal(p.system[0].cache_control.type, 'ephemeral');
  assert.equal(p.fallbacks, 'default');
  const last = p.messages.at(-1);
  assert.equal(last.role, 'user');
  assert.match(last.content[0].text, /"library"/);
  assert.equal(last.content[1].text, 'Que jouer ensuite ?');
  assert.equal(p.thinking, undefined);
});

test('validation: needs a final question from the DJ, trims history', () => {
  assert.equal(core.validateBody(null).error, 'bad_body');
  assert.equal(core.validateBody({ messages: [] }).error, 'no_messages');
  assert.equal(core.validateBody({ messages: [{ role: 'assistant', text: 'hi' }] }).error, 'no_question');
  const many = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` })).concat({ role: 'user', text: 'last' });
  const v = core.validateBody({ messages: many });
  assert.ok(v.messages.length <= 12);
  assert.equal(v.messages[0].role, 'user');
});

test('parses the JSON reply and refusals', () => {
  const ok = core.parseResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ reply: 'Joue Song', actions: [{ type: 'load', trackId: 't1', deck: 'any', on: false, mode: 'none', semitones: 0 }] }) }] });
  assert.equal(ok.reply, 'Joue Song');
  assert.deepEqual(ok.actions[0], { type: 'load', trackId: 't1', deck: null, on: false, mode: null, semitones: 0 });
  assert.equal(core.parseResponse({ stop_reason: 'refusal', content: [] }).error, 'refused');
  assert.equal(core.parseResponse({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"reply": "tr' }] }).error, 'too_long');
});

test('handler: 503 without a key, answers with one, limits rate', async () => {
  let res = fakeRes();
  await core.createHandler({ getClient: () => null })(req(body), res);
  assert.equal(res.statusCode, 503);

  let sent;
  const client = { beta: { messages: { create: async (p) => ((sent = p), { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"reply":"OK","actions":[]}' }] }) } } };
  const handler = core.createHandler({ getClient: () => client, limiter: core.createLimiter(2, 100) });
  res = fakeRes();
  await handler(req(JSON.stringify(body)), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { reply: 'OK', actions: [] });
  assert.equal(sent.model, 'claude-opus-5-5');
  res = fakeRes();
  await handler(req(body), res);
  res = fakeRes();
  await handler(req(body), res);
  assert.equal(res.statusCode, 429);
});

test('handler: method, size and origin checks; upstream errors do not leak', async () => {
  const client = { beta: { messages: { create: async () => { throw Object.assign(new Error('boom'), { status: 500 }); } } } };
  const h = core.createHandler({ getClient: () => client, allowedOrigins: 'https://dj-plus.vercel.app' });
  let res = fakeRes();
  await h({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  res = fakeRes();
  await h(req(body, { headers: { origin: 'https://evil.example' } }), res);
  assert.equal(res.statusCode, 403);
  res = fakeRes();
  await h(req('x'.repeat(200 * 1024)), res);
  assert.equal(res.statusCode, 413);
  res = fakeRes();
  await h(req(body, { headers: { origin: 'https://dj-plus.vercel.app' } }), res);
  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.body, { error: 'upstream_failed' });
});
