import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { useMeetingProcessor } from '../src/hooks/useMeetingProcessor.js';
import { saveChoice } from '../src/services/liveAI.js';
import { deleteNode, editNode } from '../src/shared/mapEdits.js';
import { emptyMeetingState, meetingSchema } from '../src/shared/meetingSchema.js';

const launch = { time: 0, speaker: null, text: 'The launch date is Friday.' };
const budget = { time: 10, speaker: null, text: 'The budget is four thousand dollars.' };

// Resolve requests explicitly, including aborted requests that finish late.
// The normal recording cadence stays enabled while speech keeps arriving.
async function setup(t, incremental = true) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const originals = new Map();
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'IS_REACT_ACT_ENVIRONMENT']) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value = key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom.window[key];
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, old] of originals) {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    }
  });

  const choice = { provider: 'ollama', model: 'qwen3:0.6b', incremental };
  saveChoice(choice);
  const calls = [];
  t.mock.method(globalThis, 'fetch', (url, options) => new Promise(resolve => {
    const { action, input, choice: selected } = JSON.parse(options.body);
    calls.push({
      url, action, input, selected,
      finish: state => act(async () => resolve(Response.json(state))),
      offline: () => act(async () => resolve(Response.json({ error: 'Model unavailable', retryable: false }, { status: 409 }))),
    });
  }));
  const seen = {};
  function Probe({ segments, recording, paused }) {
    Object.assign(seen, useMeetingProcessor(segments, recording, 1_000_000, { paused }));
    return null;
  }
  const render = (segments, recording = false, paused = false) => act(async () => {
    root.render(React.createElement(Probe, { segments, recording, paused }));
  });
  return { calls, choice, render, seen };
}

function evidence(seen) {
  return meetingSchema.parse(seen.state).nodes.map(node => node.summary).sort();
}

// Browser and Node Web Crypto resolve source IDs on a separate task.
async function until(predicate) {
  const end = Date.now() + 3000;
  while (!predicate() && Date.now() < end) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  assert.ok(predicate(), 'Expected draft state while inference is still pending');
}

for (const incremental of [true, false]) {
  test(`Ollama ${incremental ? 'lightweight' : 'standard'} shows new speech while refining earlier speech`, async t => {
    const { calls, choice, render, seen } = await setup(t, incremental);
    await render([launch], true);
    await until(() => seen.provisional);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/ai');
    assert.equal(calls[0].action, 'process');
    assert.deepEqual(calls[0].selected, choice);
    assert.deepEqual(evidence(seen), [launch.text]);
    assert.ok(seen.pendingCount > 0);
    const first = { ...seen.state.nodes[0], label: 'Launch date' };

    await render([launch, budget], true);
    await until(() => seen.state.nodes.length === 2);
    assert.equal(calls.length, 1, 'show the next draft without a parallel generation');
    const both = [launch.text, budget.text].sort();
    assert.deepEqual(evidence(seen), both);
    const second = { ...seen.state.nodes.find(n => n.summary === budget.text), label: 'Budget' };
    await calls[0].finish({ ...emptyMeetingState, nodes: [first] });
    await until(() => seen.state.nodes.some(n => n.label === first.label));
    assert.deepEqual(evidence(seen), both, 'the first result must not hide later speech');
    assert.equal(seen.state.nodes.find(n => n.id === first.id)?.label, first.label);
    assert.ok(seen.pendingCount > 0, 'drafts must not unlock the summary');

    await render([launch, budget]); // stop recording and drain the tail
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].input.newSegments, [budget]);
    await calls[1].finish({ ...emptyMeetingState, nodes: [first, second] });
    assert.deepEqual(evidence(seen), both);
    assert.equal(seen.pendingCount, 0);
    assert.equal(seen.isProcessing, false);
    assert.equal(seen.error, null);
  });
}

for (const remove of [false, true]) {
  test(`late Ollama results cannot undo a draft ${remove ? 'deletion' : 'rename'}`, async t => {
    const { calls, render, seen } = await setup(t);
    await render([launch]);
    await until(() => seen.provisional);
    const draft = seen.state.nodes[0];
    assert.equal(draft.summary, launch.text);
    await render([launch], false, true);
    await act(async () => seen.applyEdit(state => remove
      ? deleteNode(state, draft.id)
      : editNode(state, draft.id, { label: 'My launch plan' })));
    await calls[0].finish({ ...emptyMeetingState, nodes: [{ ...draft, label: 'Stale result' }] });
    const expected = remove ? [] : [{ ...draft, label: 'My launch plan' }];
    assert.deepEqual(seen.state.nodes, expected);
    await render([launch]);
    assert.deepEqual(seen.state.nodes, expected);
    const request = calls[1].input;
    if (remove) assert.ok(request.deletedNodes.some(n => n.id === draft.id));
    else assert.ok(request.lockedIds.includes(draft.id));
    await calls[1].finish({ ...emptyMeetingState, nodes: expected });
    assert.deepEqual(seen.state.nodes, expected);
    assert.equal(seen.pendingCount, 0);
  });
}

test('unavailable Ollama leaves visible evidence pending and retries without duplicating nodes', async t => {
  const { calls, render, seen } = await setup(t);
  await render([launch], true);
  await until(() => seen.provisional);
  await calls[0].offline();
  await render([launch, budget], true);
  await until(() => seen.state.nodes.length === 2);
  assert.equal(seen.retryPaused, true);
  assert.equal(seen.pendingCount, 2);
  assert.equal(calls.length, 1);
  await act(async () => seen.retryMap());
  assert.deepEqual(calls[1].input.newSegments, [launch, budget]);
  assert.equal(calls[1].input.previousState.nodes.length, 0);
  await calls[1].finish(seen.state);
  assert.equal(seen.provisional, false);
  assert.equal(seen.pendingCount, 0);
  assert.equal(seen.state.nodes.length, 2);
});

test('an in-flight refinement cannot replace a card while the editor is open', async t => {
  const { calls, render, seen } = await setup(t);
  await render([launch]);
  await until(() => seen.provisional);
  const draft = seen.state;
  await render([launch], false, true);
  const refined = { ...draft, nodes: [{ ...draft.nodes[0], label: 'Launch' }] };
  await calls[0].finish(refined);
  assert.deepEqual(seen.state, draft);
  assert.equal(seen.pendingCount, 1);
  await render([launch]);
  await calls[1].finish(refined);
  assert.deepEqual(seen.state, refined);
  assert.equal(seen.pendingCount, 0);
});

test('corrected pending speech rejects stale Ollama evidence and reset discards later responses', async t => {
  const { calls, render, seen } = await setup(t);
  await render([launch]);
  await until(() => seen.provisional);
  const stale = seen.state;
  assert.deepEqual(evidence(seen), [launch.text]);
  const revised = { ...launch, text: 'The launch date is Monday.' };
  await render([revised]);
  await calls[0].finish(stale);
  assert.ok(!evidence(seen).includes(launch.text));
  assert.ok(seen.pendingCount > 0);
  assert.deepEqual(calls[1].input.newSegments, [revised]);
  const corrected = { ...emptyMeetingState, nodes: [
    { id: 'monday', parentId: null, importance: 5, label: 'Launch', summary: revised.text },
  ] };
  await act(async () => seen.reset());
  await render([]);
  await calls[1].finish(corrected);
  assert.deepEqual(seen.state, emptyMeetingState);
  assert.equal(seen.pendingCount, 0);
  assert.equal(seen.isProcessing, false);
});
