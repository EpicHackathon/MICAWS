import assert from 'node:assert/strict';
import test from 'node:test';
import { addNode, moveNode, deleteNode } from '../src/shared/mapEdits.js';
import { emptyMeetingState, meetingSchema } from '../src/shared/meetingSchema.js';
import { clearOffset, corners, crossesBox, orbitOffset, routeEdge, sectorLayout, segmentsCross } from '../src/shared/mapGeometry.js';
import { arrangeForest } from '../src/shared/forestLayout.js';
import { createHandler, preservesPrevious, mapCheck, restoreKeptTasks } from '../api/process.js';
import { getDemoState } from '../src/shared/demo.js';

const node = (id, parentId = null) => ({ id, parentId, label: id, summary: id, importance: parentId === null ? 5 : 3 });
const forest = { nodes: [node('launch'), node('hiring'), node('budget', 'launch')], edges: [{id: 'launch-budget', source: 'launch', target: 'budget'}], actionItems: [] };
test('forest schema accepts separate trees and rejects edges between roots or cycles', () => {
  assert.equal(meetingSchema.safeParse(forest).success, true);
  assert.equal(mapCheck(forest).treeCount, 2);
  assert.equal(meetingSchema.safeParse({ ...forest, edges: [...forest.edges, { id: 'launch-hiring', source: 'launch', target: 'hiring' }] }).success, false);
  const merged = moveNode(forest, 'hiring', 'budget');
  assert.equal(meetingSchema.safeParse(merged).success, true);
  assert.equal(merged.nodes.find(n => n.id === 'hiring').importance, 4);
  assert.throws(() => moveNode(merged, 'launch', 'hiring'), /own branch/);
});
test('users can create, split, merge and delete trees without changing retained IDs', () => {
  const first = addNode(emptyMeetingState, null, { label: 'Plan' });
  const second = addNode(first, null, { label: 'Hiring' });
  const ids = second.nodes.map(n => n.id);
  const merged = moveNode(second, ids[1], ids[0]);
  const split = moveNode(merged, ids[1], null);
  assert.deepEqual(split.nodes.map(n => n.id), ids);
  assert.equal(meetingSchema.safeParse(split).success, true);
  assert.equal(deleteNode(split, ids[0]).nodes.length, 1);
});
test('large translated rectangles and independent trees do not overlap', () => {
  const size = new Map(['a','b','c'].map(id => [id, { width: 300, height: 400 }]));
  const result = arrangeForest([new Map([['a', { x: 0, y: 0 }], ['b', { x: 0, y: 30 }]]), new Map([['c', { x: -100, y: 0 }]])], size);
  assert.ok(result.get('b').y >= result.get('a').y + 400);
  assert.ok(result.get('c').x >= result.get('a').x + 300);
});
test('reassessment can remove obsolete AI tasks, but preserves locked tasks and deletion intent', () => {
  const previous = { ...forest, actionItems: [{ id: 'task', text: 'Old task' }] };
  assert.equal(preservesPrevious(forest, previous, [], { reassessment: true }), true);
  assert.equal(preservesPrevious(forest, previous, [], { reassessment: true, lockedTaskIds: ['task'] }), false);
  assert.equal(preservesPrevious(forest, emptyMeetingState, [], { deletedNodes: [{id: 'launch', label: 'launch'}] }), false);
  assert.equal(preservesPrevious({ ...forest, nodes: [...forest.nodes, node('new-id')] }, forest, [], {deletedNodes: [{id: 'old-id', label: 'new-id'}]}), false);
});
test('document removal updates mocked forest and does not invent tasks', () => {
  const materials = [{id: 'doc', name: 'Background', pages: [{page: 1, text: 'Possible launch ideas.'}]}];
  const state = getDemoState([], emptyMeetingState, { materials });
  assert.equal(state.nodes.length, 1);
  assert.deepEqual(state.actionItems, []);
  assert.deepEqual(getDemoState([], state, { materials: [] }), emptyMeetingState);
});
test('provider receives document, language and manual deletion context during reassessment', async () => {
  let received;
  const handler = createHandler({ env: { GEMINI_API_KEY: 'test' }, generateText: async input => {
    received = input; return JSON.stringify(forest);
  }});
  const response = await handler(new Request('http://localhost/api/process', { method: 'POST', body: JSON.stringify({
    previousState: forest, newSegments: [], reassessment: true, outputLanguage: 'Spanish',
    deletedNodes: [{ id: 'gone', label: 'Gone', summary: 'Removed' }], materials: [],
  }) }));
  assert.equal(response.status, 200);
  assert.equal(received.outputLanguage, 'Spanish');
  assert.equal(received.deletedNodes[0].id, 'gone');
});

test('a reworded or dropped task is put back instead of failing the whole update', () => {
  const previous = [{ id: 'a', text: 'Read chapter 1' }, { id: 'b', text: 'Study for quiz' }];
  const next = [{ id: 'a', text: 'Read chapter one and annotate' }, { id: 'c', text: 'Bring books' }];
  assert.deepEqual(restoreKeptTasks(next, previous), [...previous, { id: 'c', text: 'Bring books' }]);
  assert.deepEqual(restoreKeptTasks(next, previous, { deletedTaskIds: ['b'] }), [previous[0], { id: 'c', text: 'Bring books' }]);
  // On reassessment only locked tasks are forced back; the AI may update the rest.
  assert.deepEqual(restoreKeptTasks(next, previous, { reassessment: true, lockedTaskIds: ['b'] }), [previous[1], ...next]);
});

test('nearest free tree placement considers both axes and the whole forest', () => {
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const fixed = [{ ...box, x: 10, y: 10 }, { ...box, x: 20, y: 10 }];
  assert.deepEqual(clearOffset(corners(box), { x: 18, y: 12 }, fixed.map(b => corners(b))), { x: 18, y: 20 });
  assert.deepEqual(clearOffset(corners(box), { x: 18, y: 23 }, fixed.map(b => corners(b))), { x: 18, y: 23 });
});

test('an obstructed orbit stays on its ring and stops at the closest clear angle', () => {
  const p = { x: 0, y: 0 }, child = { x: 100, y: 0 };
  const offset = orbitOffset(p, child, Math.PI / 2,
    [{ x: 90, y: -10, width: 20, height: 20 }], [{ x: -10, y: 90, width: 20, height: 20 }]);
  assert.ok(Math.abs(Math.hypot(child.x + offset.x, offset.y) - 100) < 1e-6);
  assert.ok(Math.abs(Math.abs(child.x + offset.x) - 32) < 1e-6);
});

test('manual tasks survive deleting the final topic and an empty demo reassessment', () => {
  const actionItems = [{ id: 'user-task-manual', text: 'Send minutes' }];
  const empty = deleteNode({ ...forest, nodes: [node('launch')], edges: [], actionItems }, 'launch');
  assert.equal(meetingSchema.safeParse(empty).success, true);
  assert.deepEqual(empty.actionItems, actionItems);
  assert.deepEqual(getDemoState([], empty).actionItems, actionItems);
});

test('edge detours keep center endpoints and clear both cards and other lines', () => {
  const a = { x: -120, y: 0 }, b = { x: 160, y: 0 };
  const wall = { x: -30, y: -20, width: 50, height: 65 };
  const line = [{ x: 70, y: -60 }, { x: 70, y: 80 }];
  const path = routeEdge([a, b], [wall], [line]);
  assert.deepEqual(path[0], a);
  assert.deepEqual(path.at(-1), b);
  for (let i = 1; i < path.length; i++) {
    assert.equal(crossesBox(path[i-1], path[i], wall), false);
    assert.equal(segmentsCross(path[i-1], path[i], line[0], line[1]), false);
  }
});

test('reserved sectors leave every five-level branch and its spokes disjoint', () => {
  const kids = new Map([['root', ['a','b','c']], ['a', ['d','e']], ['d',['f']], ['f',['g','h']], ['b',['i','j']]]);
  const ids = ['root', ...Array.from(kids.values()).flat()];
  const sizes = new Map(ids.map((id,i) => [id, { width: 140+i*7, height: i%3 === 0 ? 200 : 60 }]));
  for (const style of ['tree','linear','bubble'] as const) {
    const boxes = sectorLayout('root', id => kids.get(id) ?? [], sizes, style);
    const center = id => { const b = boxes.get(id); return { x: b.x+b.width/2, y: b.y+b.height/2 }; };
    const lines = [];
    for (const [parent,children] of kids) for (const id of children) {
      const a = center(parent), b = center(id);
      for (const [other,box] of boxes) if (other !== parent && other !== id) assert.equal(crossesBox(a,b,box), false);
      for (const [c,d] of lines) assert.equal(segmentsCross(a,b,c,d), false);
      lines.push([a,b]);
    }
    for (const [i,id] of ids.entries()) for (const other of ids.slice(i+1)) {
      const a = boxes.get(id), b = boxes.get(other);
      assert.ok(a.x+a.width <= b.x || b.x+b.width <= a.x || a.y+a.height <= b.y || b.y+b.height <= a.y);
    }
  }
});
