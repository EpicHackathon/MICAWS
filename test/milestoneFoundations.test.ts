import { generateGemini, createLiveFallback } from '../server/gemini.js';
import { createProvider } from '../server/provider.js';
import { randomUUID } from 'node:crypto';
import { newMeeting, applyCommand } from '../src/shared/savedMeeting.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMinuteBudget, GeminiCapacityError } from '../server/geminiBudget.js';
import { preservesPrevious } from '../api/process.js';

test('rolling budget spans minute boundaries and releases only expired slots', () => {
  let now = 59_999;
  const take = createMinuteBudget(() => now);
  take(2);
  now++;
  take(2);
  now = 119_998;
  assert.throws(() => take(2), GeminiCapacityError);
  now++;
  take(2);
  assert.throws(() => take(2), GeminiCapacityError);
});

test('permission for a description preserves the manually chosen topic title', () => {
  const topic = {id:'user-root', parentId:null, importance:5, label:'Schedule', summary:'Friday'};
  const state = {nodes:[topic], edges:[], actionItems:[]};
  const next = {...state, nodes:[{...topic, summary:'Review the schedule Friday'}]};
  const options = {editableSummaryIds:[topic.id], reassessment:true};
  assert.equal(preservesPrevious(next, state), false);
  assert.equal(preservesPrevious(next, state, [], options), true);
  next.nodes[0].label = 'Changed';
  assert.equal(preservesPrevious(next, state, [], options), false);
});

test('saved meeting protects a description again after a manual edit', () => {
  const meeting = newMeeting({id: randomUUID(), title: 'Planning'});
  const node = {id:'user-1', parentId:null, importance:5, label:'Plan', summary:'Original'};
  const edit = (summary: string) => ({type:'edit', state:{nodes:[{...node, summary}], actionItems:[], edges:[]}});
  const initial = applyCommand(meeting, edit('Original')).meeting;
  const permission = applyCommand(initial, {type:'descriptionPermission', id:node.id, allow:true});
  assert.equal(permission.reprocess, true);
  assert.deepEqual(permission.meeting.editableSummaryIds, [node.id]);
  const revised = applyCommand(permission.meeting, edit('My wording')).meeting;
  assert.deepEqual(revised.editableSummaryIds, []);
  assert.ok(revised.lockedIds.includes(node.id));
});

test('live and saved Gemini paths share dispatch slots including failed attempts', async t => {
  const env = { AI_PROVIDER:'gemini', ALLOW_EXTERNAL_AI:'true', GEMINI_API_KEY:'test-only',
    GEMINI_MODEL:'first', GEMINI_MODELS:'second', GEMINI_REQUESTS_PER_MINUTE:'1' };
  let transports = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    transports++;
    return Response.json({error:{code:503, message:'Test outage', status:'UNAVAILABLE'}}, {status:503});
  });
  await assert.rejects(generateGemini({}, env, 'first', 'test', {type:'object'}), {status:503});
  const meeting = newMeeting({id:randomUUID(), title:'Budget'});
  await assert.rejects(createProvider(env).ask('test', meeting, 'What changed?'), GeminiCapacityError);
  let attempts = 0;
  await assert.rejects(createLiveFallback(env)(model => {
    attempts++;
    return generateGemini({}, env, model, 'test', {type:'object'});
  }), GeminiCapacityError);
  assert.equal(attempts, 1);
  assert.equal(transports, 1);
});
