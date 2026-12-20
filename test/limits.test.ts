import assert from 'node:assert/strict';
import test from 'node:test';
import { useMeetingSummary } from '../src/hooks/useMeetingSummary.js';
import { useTranslations } from '../src/hooks/useTranslations.js';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createHandler } from '../api/process.js';
import { useMeetingProcessor, processorTiming } from '../src/hooks/useMeetingProcessor.js';

// Gemini has a usage limit. These check the map waits it out instead of hammering it,
// spaces calls while recording, and never loses what was said.
const sleep = ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const line = (time, text) => ({ time, speaker: null, text });

async function setup(t, probe = props => useMeetingProcessor(props.segments, props.isRecording, 1_000_000, props.options)) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const originals = [];
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Node']) {
    originals.push([key, Object.getOwnPropertyDescriptor(globalThis, key)]);
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const saved = structuredClone(processorTiming);
  t.after(() => Object.assign(processorTiming, saved));
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  const seen = {};
  function Probe(props) {
    Object.assign(seen, probe(props));
    return null;
  }
  const render = props => act(async () => root.render(React.createElement(Probe, props)));
  // cleanup order matters: close the page first (stops its timers), THEN put the globals back
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, old] of originals) old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key];
  });
  return { render, seen };
}

test('Gemini limit (429): waits longer, says so, then catches up with nothing lost', async t => {
  const { render, seen } = await setup(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const advance = ms => act(async () => t.mock.timers.tick(ms));
  Object.assign(processorTiming, { retryDelays: [5], limitDelays: [500] });
  const mock = createHandler({ env: { MEETING_MOCK: 'true' } });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(Date.now());
    if (calls.length === 1) return Response.json({ error: 'Gemini rate limit or quota reached.' }, { status: 429 });
    return mock(new Request('http://localhost' + url, options));
  });
  await render({ segments: [line(0, 'We decided to launch next week')], isRecording: false });
  await advance(20);
  assert.equal(calls.length, 1);
  assert.match(seen.error, /usage limit/);
  assert.equal(seen.state.nodes.length, 0);
  await advance(30);
  assert.equal(calls.length, 1, 'does not retry early (a normal retry would have run after 5ms)');
  // a new line arriving doesn't jump the queue either
  await render({ segments: [line(0, 'We decided to launch next week'), line(3, 'Budget is fine')], isRecording: false });
  await advance(10);
  assert.equal(calls.length, 1);
  await advance(500);
  assert.equal(calls.length, 2);
  assert.equal(seen.error, null);
  assert.ok(seen.state.nodes.length > 0);
  assert.equal(seen.pendingCount, 0, 'both lines made it onto the map');
});

test('while recording, AI calls are spaced out; lines wait and go together', async t => {
  const { render, seen } = await setup(t);
  // A controlled clock keeps scheduler load from turning a 10ms wait into >120ms.
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const advance = ms => act(async () => t.mock.timers.tick(ms));
  Object.assign(processorTiming, { minGapWhileRecording: 120 });
  const mock = createHandler({ env: { MEETING_MOCK: 'true' } });
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return mock(new Request('http://localhost' + url, options));
  });
  const lines = [line(0, 'First point'), line(10, 'Second point'), line(20, 'Third point')];
  await render({ segments: lines.slice(0, 1), isRecording: true });
  await advance(20);
  assert.equal(bodies.length, 1);                 // first call right away
  await render({ segments: lines.slice(0, 2), isRecording: true });
  await advance(10);
  await render({ segments: lines, isRecording: true });
  await advance(10);
  assert.equal(bodies.length, 1, 'too soon: waits for the gap');
  await advance(150);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].newSegments.length, 2, 'the two waiting lines went in ONE call');
  assert.equal(seen.pendingCount, 0);
});

test('document removal and edits invalidate in-flight answers and reassess without new speech', async t => {
  const { render, seen } = await setup(t);
  const bodies = [];
  let finishOld;
  const state = { nodes: [{ id: 'user-root', parentId: null, importance: 5, label: 'Manual topic', summary: 'Keep this edit.' }], edges: [], actionItems: [] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const input = JSON.parse(options.body); bodies.push(input);
    if (bodies.length === 1) return new Promise(resolve => { finishOld = resolve; });
    return Response.json(input.previousState);
  });
  const segments = [line(0, 'Original speech')];
  await render({ segments, isRecording: false });
  await act(async () => seen.applyEdit(() => state));
  await sleep(10);
  assert.equal(bodies[1].reassessment, true);
  assert.deepEqual(bodies[1].lockedIds, ['user-root']);
  await act(async () => finishOld(Response.json({nodes:[], edges:[], actionItems:[]})));
  assert.equal(seen.state.nodes[0].label, 'Manual topic');
  await act(async () => seen.setSummaryEditable('user-root', true));
  assert.deepEqual(bodies.at(-1).editableSummaryIds, ['user-root']);
  assert.equal(seen.editRevision, seen.processedRevision);
  await act(async () => seen.applyEdit(s => ({...s, nodes: s.nodes.map(n => ({...n, summary:'Manual wording'}))})));
  assert.deepEqual(bodies.at(-1).editableSummaryIds, []);
  const materials = [{id:'doc',name:'reference.txt',pages:[{page:1,text:'Background'}]}];
  await render({segments,isRecording:false,options:{materials}});
  await sleep(10);
  assert.equal(bodies.at(-1).materials.length,1);
  await render({segments,isRecording:false,options:{materials:[]}});
  await sleep(10);
  assert.equal(bodies.at(-1).materials.length,0);
  assert.equal(bodies.at(-1).newSegments.length,0);
  assert.equal(bodies.at(-1).reassessment,true);
});
test('corrections replace processed evidence without duplicating a concurrent append or accepting stale results', async t => {
  const {render,seen} = await setup(t);
  const calls = [];
  const completions = [];
  t.mock.method(globalThis,'fetch', async (_url,opts) => {
    calls.push(JSON.parse(opts.body));
    return new Promise(resolve => completions.push(() => resolve(Response.json({nodes:[],edges:[],actionItems:[]}))));
  });
  const old = line(1,'Launch on Friday');
  const revised = line(1,'Do not launch Friday');
  const tail = line(2,'Next topic');
  await render({segments:[old],isRecording:false});
  await act(async () => completions[0]());
  await render({segments:[revised],isRecording:false});
  assert.deepEqual(calls[1].corrections,[{...revised,previousText:old.text,previousStillSpoken:false}]);
  assert.deepEqual(calls[1].newSegments,[]);
  const again = line(1,'Launch next month');
  await render({segments:[again,tail],isRecording:false});
  await act(async () => completions[1]());
  assert.equal(seen.isProcessing,true);
  assert.deepEqual(calls[2].corrections,[{...again,previousText:old.text,previousStillSpoken:false}]);
  assert.deepEqual(calls[2].newSegments,[tail]);
  await act(async () => completions[2]());
  assert.equal(seen.pendingCount,0);
});
test('translation appends wait behind active work and a corrected passage replaces only obsolete translations', async t => {
  const {render, seen} = await setup(t, p => useTranslations(p.segments,'French'));
  const calls = [];
  t.mock.method(globalThis,'fetch', async (_url,o) => new Promise(resolve => {
    calls.push({texts:JSON.parse(o.body).texts, signal:o.signal, finish: s => resolve(Response.json({translations:s}))});
  }));
  const lines = [line(1,'old'), line(2,'same')];
  await render({segments:lines});
  await render({segments:[...lines,line(3,'tail')]});
  assert.equal(calls.length,1);
  assert.equal(calls[0].signal.aborted,false);
  await act(async () => calls[0].finish(['old FR','same FR']));
  await act(async () => calls[1].finish(['tail FR']));
  await render({segments:[line(1,'new'),lines[1],line(3,'tail')]});
  assert.deepEqual(seen.texts,['','same FR','tail FR']);
  assert.deepEqual(calls[2].texts,['new']);
  await act(async () => calls[2].finish(['new FR']));
  assert.deepEqual(seen.texts,['new FR','same FR','tail FR']);
});
test('end-of-meeting summary uses the accepted corrected transcript and reassessed map together', async t => {
  const {render,seen} = await setup(t, p => {
    const processor = useMeetingProcessor(p.segments,false);
    return useMeetingSummary(p.segments,processor.state,!processor.isProcessing && !processor.pendingCount,processor.context);
  });
  const summaries = [];
  const root = {id:'main',parentId:null,label:'Launch',importance:5};
  t.mock.method(globalThis,'fetch',async (url, options) => {
    const body=JSON.parse(options.body);
    if (url==='/api/process') {
      const text=body.corrections?.[0]?.text ?? body.newSegments[0].text;
      return Response.json({nodes:[{...root,summary:text}],edges:[],actionItems:[]});
    }
    summaries.push([body.segments[0].text,body.state.nodes[0].summary]);
    return Response.json({overview:body.state.nodes[0].summary,keyPoints:[],nextTime:[]});
  });
  await render({segments:[line(1,'Launch Friday')]});
  await render({segments:[line(1,'Postpone the launch')]});
  assert.deepEqual(summaries,[['Launch Friday','Launch Friday'],['Postpone the launch','Postpone the launch']]);
  assert.equal(seen.summary.data.overview,'Postpone the launch');
});

test('map processing pauses on invalid requests and missing configuration until an explicit retry', async t => {
  const { render, seen } = await setup(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const calls = [];
  const unconfigured = createHandler({ env: {} });
  const denied = createHandler({ env: { GEMINI_API_KEY: 'test' }, generateText: async () => {
    throw Object.assign(new Error('Denied'), { status: 403 });
  } });
  const mock = createHandler({ env: { MEETING_MOCK: 'true' } });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(JSON.parse(options.body).newSegments);
    if (calls.length === 1) return Response.json({ error: 'Invalid request' }, { status: 400 });
    const handler = calls.length === 2 ? unconfigured : calls.length === 3 ? denied : mock;
    return handler(new Request('http://localhost' + url, options));
  });
  const segments = [line(0, 'Launch Monday')];
  await render({ segments, isRecording: false });
  await render({ segments: [...segments, line(1, 'Confirm the budget')], isRecording: false });
  await act(async () => t.mock.timers.tick(120_000));
  assert.equal(calls.length, 1);
  assert.equal(seen.retryPaused, true);
  await act(async () => seen.retryMap());
  await act(async () => t.mock.timers.tick(120_000));
  assert.equal(calls.length, 2);
  assert.match(seen.error, /GEMINI_API_KEY/);
  await act(async () => seen.retryMap());
  await act(async () => t.mock.timers.tick(120_000));
  assert.equal(calls.length, 3);
  assert.match(seen.error, /credentials/);
  await act(async () => seen.retryMap());
  assert.deepEqual(calls[3], calls[1]);
  assert.equal(calls[2].length, 2);
  assert.equal(seen.pendingCount, 0);
  assert.equal(seen.error, null);
});

test('persistent provider errors exhaust the retry budget without losing input', async t => {
  const { render, seen } = await setup(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  processorTiming.retryDelays = [50, 100];
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'offline' }, { status: 502 }));
  await render({ segments: [line(0, 'Pending')], isRecording: false });
  for (const ms of [50, 100, 120_000]) await act(async () => t.mock.timers.tick(ms));
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(seen.retryPaused, true);
  assert.equal(seen.pendingCount, 1);
});
