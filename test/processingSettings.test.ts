import test from 'node:test';
import assert from 'node:assert/strict';
import { createProcessingHandler } from '../api/ai.js';
import { emptyMeetingState } from '../src/shared/meetingSchema.js';
import { mockMeeting } from '../src/shared/mockMeeting.js';

const choice = { provider: 'ollama', model: 'small', incremental: true };
const env = { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'never-serialize' };
const segments = [{ time: 0, speaker: null, text: 'Confidential text.' }];
function send(handler: ReturnType<typeof createProcessingHandler>, action: string, selection?: unknown, input?: unknown) {
  return handler(new Request('http://localhost/api/ai', {
    method: 'POST', body: JSON.stringify({ action, choice: selection, input }),
  }));
}

test('only installed models are offered, and local tests ignore meeting input and keep the host default', async t => {
  const handler = createProcessingHandler(env);
  const messages: string[] = [];
  const replies = [
    { topics: ['Launch', 'Budget'] }, { topics: ['Planning'] },
    { translations: ['Hola'] }, { heard: '', replacement: '' },
  ];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    const base = 'http://127.0.0.1:11434/api/';
    if (url === base + 'tags') return Response.json({ models: [
      { name: 'small' }, { name: 'other:cloud' }, { name: 'alias', remote_host: 'external' },
    ] });
    if (url === base + 'show') return Response.json({ capabilities: ['completion'] });
    assert.equal(url, base + 'chat');
    const body = JSON.parse(String(init.body));
    assert.equal(body.model, 'small');
    assert.equal(body.think, messages.length < 2 ? false : undefined);
    messages.push(body.messages[1].content);
    return Response.json({ message: { content: JSON.stringify(replies.shift()) } });
  });
  const info = await (await send(handler, 'status')).json();
  assert.deepEqual(info.models, ['small']);
  assert.equal(info.provider, 'gemini');
  assert.ok(!JSON.stringify(info).includes(env.GEMINI_API_KEY));
  const result = await send(handler, 'test', choice, { segments });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).capturedTask, true);
  assert.doesNotMatch(messages[0], /Confidential/);
  assert.match(messages[0], /Friday/);
  for (const [action, input] of Object.entries({
    process: { newSegments: segments, previousState: emptyMeetingState },
    summary: { segments, state: mockMeeting },
    translate: { texts: ['Hello'], targetLanguage: 'Spanish' },
    correction: { before: [], after: [], target: 'Hello' },
  })) {
    const response = await send(handler, action, choice, input);
    assert.equal(response.status, 200, action + ' ' + await response.text());
  }
  // The local recap uses source excerpts without requesting another completion.
  assert.equal(messages.length, 4);
  assert.equal(env.AI_PROVIDER, 'gemini');
});

test('cloud selection requires consent and host permission, and performance tests cannot run Gemini', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network'); });
  const cloud = { provider: 'gemini', cloudConfirmed: true };
  const handler = createProcessingHandler(env);
  assert.equal((await send(handler, 'process', { provider: 'gemini' })).status, 403);
  assert.equal((await send(handler, 'test', cloud)).status, 403);
  for (const policy of [{ MEETING_MOCK: 'true' }, { ALLOW_EXTERNAL_AI: 'false' }, { AI_PROVIDER: 'ollama' }]) {
    assert.equal((await send(createProcessingHandler({ ...env, ...policy }), 'process', cloud)).status, 403);
  }
  const remote = createProcessingHandler({ AI_PROVIDER: 'ollama', OLLAMA_URL: 'https://other.invalid' });
  assert.equal((await send(remote, 'process', choice)).status, 403);
  assert.equal(network.mock.callCount(), 0);
});

test('stale models, cloud aliases and an offline Ollama never forward meeting text or fall back', async t => {
  const handler = createProcessingHandler(env);
  let offline = false;
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(url);
    if (offline) throw Error('Offline');
    return Response.json(url.endsWith('/show') ? { remote_model: 'cloud' } : { models: [{ name: 'small' }] });
  });
  assert.equal((await send(handler, 'process', { ...choice, model: 'missing' })).status, 409);
  assert.equal((await send(handler, 'process', choice)).status, 403);
  offline = true;
  assert.equal((await send(handler, 'process', choice)).status, 503);
  assert.equal((await (await send(handler, 'status')).json()).ollama, 'offline');
  assert.ok(urls.every(url => /^http:\/\/127\.0\.0\.1:11434\/api\/(tags|show)$/.test(url)));
});
