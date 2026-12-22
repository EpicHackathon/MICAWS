import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHandler } from '../api/process.js';
import { emptyMeetingState, meetingSchema, type MeetingRequest } from '../src/shared/meetingSchema.js';

const env = { AI_PROVIDER: 'ollama', OLLAMA_INCREMENTAL: 'true', OLLAMA_MODEL: 'qwen3:0.6b' };
for (const mode of ['auto','en']) test('replay synthetic WhisperX and Qwen outputs offline: ' + mode, async t => {
  const rows = readFileSync('docs/benchmarks/qwen-' + mode + '.jsonl','utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  const segments = rows.flatMap(row => row.parts ?? []).map(p => segment(p.text, p.start));
  const tags = rows.filter(row => row.tags);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: { content: tags.shift().tags } }));
  let state = meetingSchema.parse(emptyMeetingState);
  for (const batch of rows.filter(row => row.mapMs)) {
    const response = await send({ newSegments: segments.slice(batch.from,batch.end), previousState: state });
    assert.equal(response.status, 200);
    state = meetingSchema.parse(await response.json());
  }
  assert.equal(tags.length, 0);
  assert.equal(state.nodes.length, 15);
  assert.deepEqual(state.actionItems.map(t => t.text.split(' ')[0]), ['Alex','Sam','Lisa','David']);
  assert.match(state.nodes.map(n => n.summary).join(' '), /\$500/);
  for (const node of state.nodes) assert.ok(state.nodes.filter(n => n.parentId === node.id).length <= 4);
});
const segment = (text: string, time = 0) => ({ text, time, speaker: null });
function send(input: Partial<MeetingRequest>, settings = env) {
  return createHandler({ env: settings })(new Request('http://localhost/api/process', {
    method: 'POST', body: JSON.stringify({ previousState: emptyMeetingState, newSegments: [], ...input }),
  }));
}

test('compact extraction retains source facts, rejects invented labels and preserves edits and deletions', async t => {
  const text = 'The launch budget is $500. Sam will check invoices on Monday. Could we order pizza?';
  const newSegments = [segment(text)];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(init.body);
    assert.equal(body.think, false);
    assert.equal(body.model, env.OLLAMA_MODEL);
    assert.equal(body.messages[1].content.includes('previousState'), false);
    assert.equal(body.messages[1].content.includes('PRIVATE NOTES'), false);
    const topics = ['Budget', 'Invoices', 'Approved catering'];
    return Response.json({ message: { content: JSON.stringify({ topics }) } });
  });
  const first = meetingSchema.parse(await (await send({ newSegments })).json());
  assert.deepEqual(first.nodes.map(n => n.summary), ['The launch budget is $500.', 'Sam will check invoices on Monday.', 'Could we order pizza?']);
  assert.equal(first.actionItems.length, 1);
  assert.equal(first.actionItems[0].text, first.nodes[1].summary);
  assert.ok(!JSON.stringify(first).includes('Approved catering'));
  const locked = { ...first.nodes[0], summary: 'PRIVATE NOTES' };
  const previousState = { nodes: [locked,first.nodes[2]], edges: [first.edges[1]], actionItems: [] };
  const { id, label, summary } = first.nodes[1];
  const replay = await send({ newSegments, previousState, lockedIds: [locked.id], deletedNodes: [{ id, label, summary }], deletedTaskIds: [first.actionItems[0].id] });
  assert.deepEqual(await replay.json(), previousState);
});

test('repeated topics attach canonical children and incomplete labels recover the whole batch from speech', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    const topics = JSON.parse(body.messages[1].content).sentences.map(() => 'Launch');
    if (calls === 3) topics.pop();
    return Response.json({ message: { content: JSON.stringify({ topics }) } });
  });
  const previousState = meetingSchema.parse(await (await send({ newSegments: [segment('Launch on Friday. Launch at noon.')] })).json());
  assert.equal(previousState.nodes[1].parentId, previousState.nodes[0].id);
  const before = structuredClone(previousState);
  const response = await send({ previousState, newSegments: Array.from({length:6}, (_,i) => segment('Launch update ' + i, i)) });
  assert.equal(response.status, 200);
  const recovered = meetingSchema.parse(await response.json());
  assert.deepEqual(recovered.nodes.slice(0, 2), before.nodes);
  assert.deepEqual(recovered.nodes.slice(2).map(n => n.summary), Array.from({length:6}, (_,i) => 'Launch update ' + i));
  assert.equal(recovered.nodes.at(-1)?.label, 'Launch update 5');
  assert.equal(calls, 3);
  assert.deepEqual(previousState, before);
  const idle = await send({ previousState, reassessment: true, periodicReview: true });
  assert.deepEqual(await idle.json(), previousState);
  assert.equal(calls, 3);
});

test('full local processing remains available for explicit reviews, documents, translation, corrections and opt-out', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls++;
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.ok(JSON.parse(JSON.parse(init.body).messages[1].content).previousState);
    return Response.json({ message: { content: JSON.stringify(emptyMeetingState) } });
  });
  const newSegments = [segment('Hello.')];
  for (const extra of [
    { reassessment: true }, { materials: [{ id: 'doc', name: 'brief', pages: [{ page:1, text:'Notes' }] }] },
    { outputLanguage: 'Spanish' }, { corrections: [{ ...segment('Hi.'), previousText: 'Hello.' }] },
  ]) assert.equal((await send({newSegments,...extra})).status,200);
  assert.equal((await send({newSegments},{...env, OLLAMA_INCREMENTAL:'false'})).status,200);
  assert.equal(calls,5);
});
