import type { MeetingState, MeetingNode } from './meetingSchema.js';
// Edits people make by hand on the mind map (move, rename, delete).
// Every function takes a meeting state { nodes, edges, actionItems } and returns a NEW state.
// They throw an Error with a friendly message when the edit isn't allowed, and always return
// a state that still passes meetingSchema (one root, max 5 levels, one edge per parent link).

export const MAX_LEVELS = 5;

const byId = (state: MeetingState) => new Map(state.nodes.map(node => [node.id, node]));

// Edges always mirror parentId exactly: one edge per non-root node, id "<parent>-<child>".
export function rebuildEdges(nodes: MeetingNode[]) {
  return nodes
    .flatMap(node => node.parentId === null ? [] : [{ id: `${node.parentId}-${node.id}`, source: node.parentId, target: node.id }]);
}

// The node itself plus everything below it.
export function subtreeIds(state: MeetingState, id: string) {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of state.nodes) {
      if (node.parentId !== null && ids.has(node.parentId) && !ids.has(node.id)) { ids.add(node.id); grew = true; }
    }
  }
  return ids;
}

// Level of a node: main idea = 1, main point = 2, detail = 3, ...
function levelOf(nodes: Map<string, MeetingNode>, id: string | null) {
  let level = 1;
  for (let node = id !== null ? nodes.get(id) : undefined; node && node.parentId !== null; node = nodes.get(node.parentId)) level += 1;
  return level;
}

// How many levels a branch has, counting the node itself (a node with no children = 1).
function branchHeight(state: MeetingState, id: string): number {
  const kids = state.nodes.filter(node => node.parentId === id);
  return 1 + (kids.length ? Math.max(...kids.map(kid => branchHeight(state, kid.id))) : 0);
}

// Move a node (and everything under it) so it becomes a child of newParentId.
export function moveNode(state: MeetingState, id: string, newParentId: string | null) {
  const nodes = byId(state);
  const node = nodes.get(id);
  const parent = newParentId !== null ? nodes.get(newParentId) : undefined;
  if (!node || (newParentId !== null && !parent)) throw new Error('That topic no longer exists.');
  if (node.parentId === newParentId) return state;   // already there
  if (subtreeIds(state, id).has(newParentId as string)) throw new Error("A topic can't go inside its own branch.");
  if ((newParentId === null ? 0 : levelOf(nodes, newParentId)) + branchHeight(state, id) > MAX_LEVELS) {
    throw new Error(`That would make the map deeper than ${MAX_LEVELS} levels.`);
  }
  const next = state.nodes.map(n => (n.id === id ? { ...n, parentId: newParentId, importance: newParentId === null ? 5 : Math.min(n.importance, 4) } : n));
  return { ...state, nodes: next, edges: rebuildEdges(next) };
}

// The layout and outline both read sibling order from the nodes array.
export function placeBeside(state: MeetingState, id: string, targetId: string, after: boolean) {
  const target = state.nodes.find(n => n.id === targetId);
  const moved = state.nodes.find(n => n.id === id);
  if (!target || !moved || target.parentId !== moved.parentId) throw new Error('Choose a sibling in the same branch.');
  if (id === targetId) return state;
  const nodes = state.nodes.filter(n => n.id !== id);
  nodes.splice(nodes.indexOf(target) + Number(after), 0, moved);
  return { ...state, nodes };
}

// Keep the relative order of surviving siblings when a provider emits the same
// topics in a different order. New and reparented topics keep their proposed slots.
export function preserveSiblingOrder(previous: MeetingNode[], updated: MeetingNode[]) {
  const byId = new Map(updated.map(n => [n.id, n]));
  const retained = new Map<string | null, MeetingNode[]>();
  const ids = new Set<string>();
  for (const old of previous) {
    const node = byId.get(old.id);
    if (!node || old.parentId !== node.parentId) continue;
    const group = retained.get(node.parentId) ?? [];
    group.push(node);
    retained.set(node.parentId, group);
    ids.add(node.id);
  }
  for (const group of retained.values()) group.reverse();
  return updated.map(n => ids.has(n.id) ? retained.get(n.parentId)!.pop()! : n);
}

// Change a node's title and/or summary.
export function editNode(state: MeetingState, id: string, { label, summary }: { label?: string; summary?: string }) {
  const clean = (text: string | undefined) => (typeof text === 'string' ? text.trim() : undefined);
  const newLabel = clean(label);
  const newSummary = clean(summary);
  if (newLabel === '') throw new Error('The title can’t be empty.');
  if (newSummary === '') throw new Error('The summary can’t be empty.');
  if (!state.nodes.some(node => node.id === id)) throw new Error('That topic no longer exists.');
  return {
    ...state,
    nodes: state.nodes.map(node => (node.id === id
      ? { ...node, ...(newLabel !== undefined && { label: newLabel }), ...(newSummary !== undefined && { summary: newSummary }) }
      : node)),
  };
}

// Move a node OUT of its parent: it becomes a sibling of its parent (one level up).
export function moveOut(state: MeetingState, id: string) {
  const nodes = byId(state);
  const node = nodes.get(id);
  if (!node) throw new Error('That topic no longer exists.');
  if (node.parentId === null) throw new Error("The main idea can't be moved.");
  const parent = nodes.get(node.parentId);
  return moveNode(state, id, parent!.parentId);
}

// Add a new topic inside parentId. Only a title is needed; the summary defaults to the title.
export function addNode(state: MeetingState, parentId: string | null, { label, summary }: { label?: string; summary?: string } = {}) {
  const nodes = byId(state);
  const parent = parentId !== null ? nodes.get(parentId) : undefined;
  const title = typeof label === 'string' ? label.trim() : '';
  if (parentId !== null && !parent) throw new Error('That topic no longer exists.');
  if (!title) throw new Error('Give the new topic a title.');
  if (levelOf(nodes, parentId) + 1 > MAX_LEVELS) throw new Error(`That would make the map deeper than ${MAX_LEVELS} levels.`);
  let id;
  do { id = 'user-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6); } while (nodes.has(id));
  const node = {
    id,
    label: title,
    summary: (typeof summary === 'string' && summary.trim()) || title,
    importance: parentId === null ? 5 : parent!.parentId === null ? 4 : 2,
    parentId,
  };
  const next = [...state.nodes, node];
  return { ...state, nodes: next, edges: rebuildEdges(next) };
}

// Delete a node and everything under it.
// Confirm exactly the branch the user saw, even if live processing replaces
// a descendant with another topic while the dialog is open.
export function deletionScope(state: MeetingState, id: string) {
  const ids = subtreeIds(state, id);
  const topics = state.nodes.filter(n => ids.has(n.id));
  const tasks = topics.length === state.nodes.length
    ? state.actionItems.filter(task => !task.id.startsWith('user-task-')) : [];
  return { id, descendants: topics.length - 1, tasks: tasks.length, signature: JSON.stringify([topics, tasks]) };
}

export function deleteNode(state: MeetingState, id: string, confirmed?: string) {
  if (confirmed !== undefined && deletionScope(state, id).signature !== confirmed)
    throw new Error('This branch changed. Review it again before deleting.');
  const node = state.nodes.find(n => n.id === id);
  if (!node) return state;
  const gone = subtreeIds(state, id);
  const next = state.nodes.filter(n => !gone.has(n.id));
  return { ...state, nodes: next, edges: rebuildEdges(next), actionItems: next.length ? state.actionItems : state.actionItems.filter(task => task.id.startsWith('user-task-')) };
}

export function diffMapItems<T extends { id: string }>(
  before: T[],
  after: T[],
  unchanged: (previous: T, current: T) => boolean,
) {
  const previousById = new Map(before.map(item => [item.id, item]));
  const currentIds = new Set(after.map(item => item.id));
  const changedIds = after.filter(item => {
    const previous = previousById.get(item.id);
    return !previous || !unchanged(previous, item);
  }).map(item => item.id);
  return { currentIds, changedIds, deleted: before.filter(item => !currentIds.has(item.id)) };
}
