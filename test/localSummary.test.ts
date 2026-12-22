import assert from 'node:assert/strict';
import test from 'node:test';
import { createSummaryHandler } from '../api/summary.js';
import type { SummaryRequest } from '../src/shared/summarySchema.js';

const launch = 'We agreed to launch on Friday.';
const proposal = 'Could we launch on Wednesday instead?';
const fixture: SummaryRequest = {
  segments: [
    { time: 0, speaker: null, text: 'The budget is $500. ' + launch },
    { time: 10, speaker: 'Alex', text: proposal },
  ],
  state: {
    nodes: [{ id: 'launch', parentId: null, importance: 5, label: 'Launch', summary: 'Sophia tested her microphone.' }],
    edges: [], actionItems: [],
  },
};

async function recap(input: SummaryRequest) {
  const handler = createSummaryHandler({ env: { AI_PROVIDER: 'ollama' } });
  const response = await handler(new Request('http://localhost/api/summary', { method: 'POST', body: JSON.stringify(input) }));
  assert.equal(response.status, 200);
  return response.json();
}

test('Ollama recap quotes decisions, keeps proposals as questions and skips invented map details without inference', async t => {
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network'); });
  for (const outputLanguage of [undefined, 'English']) {
    assert.deepEqual(await recap({ ...fixture, outputLanguage }), {
      overview: launch, keyPoints: ['The budget is $500.'], nextTime: ['Alex: ' + proposal],
    });
  }
  assert.equal(network.mock.callCount(), 0);
});

test('local recap respects edits and does not restore deleted material from the transcript', async () => {
  const input = structuredClone(fixture);
  input.state.nodes[0].summary = 'We agreed to launch on Monday.';
  input.lockedIds = ['launch'];
  input.deletedNodes = [{ id: 'budget', label: 'Budget', summary: 'The budget is $500.' }];
  assert.deepEqual(await recap(input), {
    overview: 'Launch: We agreed to launch on Monday.', keyPoints: [], nextTime: [],
  });
});

test('local recap uses the translated map for other output languages', async () => {
  const input = structuredClone(fixture);
  input.outputLanguage = 'English';
  input.nonEnglishSpeech = true;
  input.segments = [{time:0, speaker:null, text:'Acordamos lanzar el viernes.'}];
  input.state.nodes[0].summary = launch;
  assert.equal((await recap(input)).overview, launch);
  input.outputLanguage = 'Spanish';
  input.state.nodes[0].summary = 'Acordamos lanzar el viernes.';
  assert.deepEqual(await recap(input), { overview: 'Acordamos lanzar el viernes.', keyPoints: [], nextTime: [] });
});
