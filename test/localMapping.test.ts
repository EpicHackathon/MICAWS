import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../api/process.js';
import { meetingSchema, type MeetingRequest } from '../src/shared/meetingSchema.js';

const root = { id: 'user-1', label: 'Launch', summary: 'Launch Friday', importance: 5, parentId: null };
const text = 'Sam will check the launch budget on Monday.';
function send(overrides: Partial<MeetingRequest> = {}, incremental = false) {
  const run = createHandler({ env: { AI_PROVIDER: 'ollama', OLLAMA_INCREMENTAL: String(incremental) } });
  return run(new Request('http://localhost/api/process', {
    method: 'POST', body: JSON.stringify({
      previousState: { nodes: [root], edges: [], actionItems: [] },
      newSegments: [{ speaker: null, time: 0, text }], ...overrides,
    }),
  }));
}

test('standard live speech uses bounded subject hints and stable source IDs, without regenerating the previous map', async t => {
  const original = { ...root, label: 'Finance', summary: 'Protected meeting notes' };
  const previousState = { nodes: [original], edges: [], actionItems: [] };
  let invalid = false;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body);
    const input = JSON.parse(body.messages[1].content);
    assert.deepEqual(input, { subjects: [[1, 'Finance']], sentences: [text] });
    assert.equal(body.options.num_predict, 96);
    assert.equal(body.think, false);
    return Response.json({ message: { content: JSON.stringify({
      topics: [{ topic: 'budget', parent: invalid ? 999 : 1 }],
    }) } });
  });
  const run = async () => meetingSchema.parse(await (await send({ previousState, liveAppend: true })).json());
  const refined = await run();
  assert.deepEqual(refined.nodes[0], original);
  assert.equal(refined.nodes[1].parentId, root.id);
  assert.equal(refined.nodes[1].summary, text);
  invalid = true;
  const fallback = await run();
  assert.equal(fallback.nodes[1].parentId, null);
  assert.equal(fallback.nodes[1].id, refined.nodes[1].id);
  assert.deepEqual(fallback.actionItems, refined.actionItems);
});

test('a long live passage retains overflow facts and a fresh commitment with a deleted keyword', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => Response.json({
    message: { content: JSON.stringify({ topics: ['budget', 'Two', 'Three', 'Four', 'Five'] }) },
  }));
  const response = await send({ liveAppend: true, previousState: { nodes: [], edges: [], actionItems: [] },
    newSegments: [{ speaker: null, time: 0, text: 'Sam will review the budget. Two. Three. Four. Five. Six. Old estimate.' }],
    deletedNodes: [{ id: 'old', label: 'Budget', summary: 'Old estimate.' }],
  }, true);
  const result = meetingSchema.parse(await response.json());
  assert.equal(network.mock.callCount(), 1);
  assert.equal(result.nodes.length, 6);
  assert.equal(result.nodes.at(-1)?.summary, 'Six.');
  assert.equal(result.actionItems[0].text, 'Sam will review the budget.');
  assert(!result.nodes.some(n => n.label === 'Budget'));
});

test('an empty first map after language detection cannot silently consume the transcript', async t => {
  const empty = { nodes: [], edges: [], actionItems: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: { content: JSON.stringify(empty) } }));
  const result = await send({ previousState: empty, nonEnglishSpeech: true }, true);
  assert.equal(result.status, 502);
  assert.equal((await result.json()).retryable, false);
});

test('local full map needs only parent links and rebuilds canonical edges and importance', async t => {
  const child = { id: 'budget', parentId: root.id, label: 'Budget', summary: text };
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.think, false);
    assert.equal(body.format.properties.edges, undefined);
    assert.equal(body.format.properties.nodes.items.properties.importance, undefined);
    return Response.json({ message: { content: JSON.stringify({
      nodes: [root, child], actionItems: [{id: 'task', text}],
    }) } });
  });
  const state = meetingSchema.parse(await (await send()).json());
  assert.deepEqual(state.nodes, [root, { ...child, importance: 3 }]);
  assert.deepEqual(state.edges, [{ id: 'user-1-budget', source: root.id, target: 'budget' }]);
});

test('invalid full-map updates recover from source once, without approximating complex requests', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => Response.json({message:{content: JSON.stringify({
    nodes: [{...root, label: 'Invented'}], actionItems: [],
  })}}));
  const state = meetingSchema.parse(await (await send()).json());
  assert.deepEqual(state.nodes[0], root);
  assert.equal(state.nodes[1].summary, text);
  assert.equal(state.actionItems[0].text, text);
  assert.equal(network.mock.callCount(), 1);
  assert.equal((await send({ outputLanguage: 'Spanish' })).status, 502);
  assert.equal((await send({ outputLanguage: 'English', nonEnglishSpeech: true }, true)).status, 502);
  assert.equal((await send({ reassessment: true })).status, 502);
});

test('a valid placeholder cannot silently consume speech or omit a task', async t => {
  const placeholder = { ...root, id: 'meeting_map', label: 'Meeting Map', summary: 'No new segments or tasks were added.' };
  t.mock.method(globalThis, 'fetch', async () => Response.json({message:{content: JSON.stringify({
    nodes: [placeholder], actionItems: [],
  })}}));
  const state = meetingSchema.parse(await (await send({previousState: {nodes: [], edges: [], actionItems: []}})).json());
  assert.equal(state.nodes[0].summary, text);
  assert.equal(state.actionItems[0].text, text);
});

test('malformed keyword JSON uses transcript titles but a provider outage remains visible', async t => {
  let offline = false;
  t.mock.method(globalThis, 'fetch', async () => {
    if (offline) throw new TypeError('offline');
    return Response.json({message: {content: '{"topics":['}});
  });
  const state = meetingSchema.parse(await (await send({}, true)).json());
  assert.equal(state.nodes[1].summary, text);
  offline = true;
  assert.equal((await send({}, true)).status, 502);
  assert.equal((await send()).status, 503);
});
