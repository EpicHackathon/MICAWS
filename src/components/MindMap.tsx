import { prefersReducedMotion } from '../shared/accessibility';
import { Position as FlowPosition } from '@xyflow/react';
import type { MeetingNode, MeetingEdge, MeetingState } from '../shared/meetingSchema';
import type { Node, NodeChange, Edge, ReactFlowInstance } from '@xyflow/react';

type MapStyle = 'tree' | 'linear' | 'bubble';
const layoutDescriptions = {
  tree: 'Arrange topics in branches from top to bottom.',
  linear: 'Arrange topics in columns from left to right.',
  bubble: 'Arrange related topics around their parent.',
};
type Level = 'main' | 'point' | 'detail';
type Size = { width: number; height: number };
type Position = { x: number; y: number };
type Edit = (state: MeetingState) => MeetingState;
type EditHandler = (edit: Edit) => void;

import { arrangeForest } from '../shared/forestLayout.js';
import React, { useState, useEffect, useRef } from 'react';
import { ReactFlow, Controls, ViewportPortal, useNodesInitialized, useReactFlow, useStore } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './mindmap.css';
import { moveNode, editNode, deleteNode, subtreeIds, placeBeside, addNode } from '../shared/mapEdits.js';

import { nearestSlot, type InsertSlot } from '../shared/mapDrop';

type Drop = { kind: 'insert'; slot: InsertSlot } | { kind: 'nest'; target: string } | { kind: 'detach' };
const MIN_EDIT_DRAG_PX = 20;
const DETACH_DRAG_PX = 48;

// Box sizes, matching mindmap.css. (Zoomed-in main point is 280 wide.)
const fitOptions = { maxZoom: 1, padding: { left: '48px', right: '5%', y: '8%' } } as const;
const BOX_WIDTH = { main: 240, point: 170, detail: 196 };
const FOCUS_WIDTH = 280;

// Spacing between boxes
const TREE_COLUMN = 220;   // tree: distance between neighbouring columns (must be > widest pill, 196)
const LEVEL_GAP = 64;      // tree: gap between a level and the level below it (room for the lines)
const LINEAR_GAP_X = 100;  // linear: gap between a level and the level to its right
const STACK_GAP = 18;      // linear: gap between stacked boxes
const BUBBLE_START = 0;    // bubble: first child at 3 o'clock (0), going clockwise

// Which level is this box? Look at its parent.
// (Works for any depth: anything below a main point uses the detail pill shape.)
function getLevel(node: MeetingNode, rootIds: Set<string>): Level {
  if (node.parentId === null) return 'main';              // no parent -> main idea
  if (rootIds.has(node.parentId)) return 'point';     // parent is the main idea -> main point
  return 'detail';                                        // anything deeper -> detail
}

// Rough height of a box, worked out from how much text it has (box widths are fixed,
// so longer text = more lines = taller box). Used so boxes never overlap.
// Slightly over-estimates on purpose: a little extra gap is better than touching boxes.
function estimateHeight(node: MeetingNode, level: Level, isFocus: boolean, hasKids = false) {
  const lines = (text: string, charsPerLine: number) => Math.max(1, Math.ceil((text ?? '').length / charsPerLine));
  if (isFocus) return 34 + lines(node.label, 24) * 22 + 6 + lines(node.summary, 37) * 19;
  if (level === 'main') return 37 + lines(node.label, 19) * 22;
  if (level === 'point') return 27 + lines(node.label, 16) * 19;
  // detail pill: title + FULL summary (never cut off), + a "N more" line if it has sub-details
  return 24 + lines(node.label, 19) * 17 + 2 + lines(node.summary, 24) * 16 + (hasKids ? 18 : 0);
}

// Which side of the box do the lines connect to?
const LINE_SIDES = {
  tree:   { source: 'bottom', target: 'top',  edgeType: 'step' },
  linear: { source: 'right',  target: 'left', edgeType: 'step' },
  bubble: { source: 'bottom', target: 'top',  edgeType: 'straight' },  // bubble lines start from the center (see mindmap.css)
};

/*
  LAYOUT: works out the top-left corner of every visible box, for any number of levels.
  root     = the box at the top (main idea, or the main point you zoomed into)
  kidsOf   = id -> list of that box's visible children
  size     = id -> { width, height }
  Returns  Map id -> { x, y }
*/
function layout(
  mapStyle: MapStyle,
  root: MeetingNode,
  kidsOf: (id: string) => MeetingNode[],
  size: Map<string, Size>,
  compact = false
): Map<string, Position> {
  const pos = new Map<string, Position>();
  const sizeOf = (id: string): Size =>
    size.get(id) ?? { width: 180, height: 70 };

  if (mapStyle === 'tree' && compact) {
    // OUTLINE TREE (Show all): narrow and tall instead of wide.
    // Main idea on top, its children in one row, and everything under each child
    // stacked DOWNWARD in that child's column, indented one step per level.
    const OUTLINE_INDENT = 28, OUTLINE_GAP = 14, COLUMN_GAP = 40;
    const points = kidsOf(root.id);
    const columnWidth = (id: string) => {
      let widest = sizeOf(id).width;
      (function walk(nodeId: string, d: number) {
        kidsOf(nodeId).forEach(k => { widest = Math.max(widest, d * OUTLINE_INDENT + sizeOf(k.id).width); walk(k.id, d + 1); });
      })(id, 1);
      return widest;
    };
    const rowTop = sizeOf(root.id).height + LEVEL_GAP;
    let left = 0;
    points.forEach(point => {
      pos.set(point.id, { x: left, y: rowTop });
      let y = rowTop + sizeOf(point.id).height + OUTLINE_GAP;
      (function stackDown(parentId: string, d: number) {
        kidsOf(parentId).forEach(kid => {
          pos.set(kid.id, { x: left + d * OUTLINE_INDENT, y });
          y += sizeOf(kid.id).height + OUTLINE_GAP;
          stackDown(kid.id, d + 1);
        });
      })(point.id, 1);
      left += columnWidth(point.id) + COLUMN_GAP;
    });
    const rowWidth = Math.max(0, left - COLUMN_GAP);
    pos.set(root.id, { x: rowWidth / 2 - sizeOf(root.id).width / 2, y: 0 });
    return pos;
  }

  const depthOf = new Map<string, number>();
  const byDepth: MeetingNode[][] = [];   // byDepth[d] = boxes on level d
  (function walk(node: MeetingNode, d: number) {
    depthOf.set(node.id, d);
    (byDepth[d] ??= []).push(node);
    kidsOf(node.id).forEach(kid => walk(kid, d + 1));
  })(root, 0);
  // how many "leaves" (boxes with no children) sit under each box: bigger families get more room
  const leaves = (id: string): number => { const kids = kidsOf(id); return kids.length ? kids.reduce((s, k) => s + leaves(k.id), 0) : 1; };

  if (mapStyle === 'tree') {
    // Leaves get columns left-to-right; a parent sits centered over its children (Micah's idea).
    // Each level starts just below the tallest box of the level above.
    const levelTop = [0];
    byDepth.forEach((row, d) => {
      levelTop[d + 1] = (levelTop[d] ?? 0) + Math.max(...row.map(n => sizeOf(n.id).height)) + LEVEL_GAP;
    });
    let nextColumn = 0;
    (function place(node: MeetingNode): number {
      const cols = kidsOf(node.id).map(place);
      const column = cols.length ? ((cols[0] ?? 0) + (cols[cols.length - 1] ?? 0)) / 2 : nextColumn++;
      pos.set(node.id, { x: column * TREE_COLUMN - sizeOf(node.id).width / 2, y: levelTop[depthOf.get(node.id) ?? 0] ?? 0 });
      return column;
    })(root);
    return pos;
  }

  if (mapStyle === 'linear') {
    // Levels go left-to-right. Leaves are STACKED top-to-bottom by their real heights;
    // a parent sits halfway down its own children's stack.
    const levelLeft = [0];
    byDepth.forEach((col, d) => {
      levelLeft[d + 1] = (levelLeft[d] ?? 0) + Math.max(...col.map(n => sizeOf(n.id).width)) + LINEAR_GAP_X;
    });
    const centerY = new Map<string, number>();
    const shift = (id: string, dy: number) => { centerY.set(id, (centerY.get(id) ?? 0) + dy); kidsOf(id).forEach(k => shift(k.id, dy)); };
    let cursor = 0;
    (function stack(node: MeetingNode) {
      const h = sizeOf(node.id).height;
      const kids = kidsOf(node.id);
      if (!kids.length) {                       // leaf: next spot in the stack
        centerY.set(node.id, cursor + h / 2);
        cursor += h + STACK_GAP;
        return;
      }
      const start = cursor;
      kids.forEach(stack);
      const span = cursor - STACK_GAP - start;  // height of this box's children stack
      if (h > span) {                           // parent taller than its kids: make room
        kids.forEach(k => shift(k.id, (h - span) / 2));
        cursor += h - span;
      }
      centerY.set(node.id, ((centerY.get(kids[0]?.id ?? '') ?? 0) + (centerY.get(kids[kids.length - 1]?.id ?? '') ?? 0)) / 2);
    })(root);
    for (const [id, cy] of centerY) {
      pos.set(id, { x: levelLeft[depthOf.get(id) ?? 0] ?? 0, y: cy - sizeOf(id).height / 2 });
    }
    return pos;
  }

  // BUBBLE: the top box sits in the middle. Each level is an oval ring around it.
  // Every box gets a "slice" of the circle (bigger families get bigger slices);
  // its children spread out inside that slice on the next ring out.
  const radius = [0];
  for (let d = 1; d < byDepth.length; d++) {
    // ring must be big enough to fit everyone on it, and well outside the previous ring
    radius[d] = Math.max((radius[d - 1] ?? 0) + (d === 1 ? 190 : 170), ((byDepth[d]?.length ?? 0) * 205) / (2 * Math.PI));
  }
  const OVAL = 1.45;   // stretch sideways: boxes are wider than they are tall
  (function spread(node: MeetingNode, from: number, to: number) {
    const d = depthOf.get(node.id) ?? 0;
    const angle = (from + to) / 2;
    const cx = d ? Math.cos(angle) * (radius[d] ?? 0) * OVAL : 0;
    const cy = d ? Math.sin(angle) * (radius[d] ?? 0) : 0;
    const { width, height } = sizeOf(node.id);
    pos.set(node.id, { x: cx - width / 2, y: cy - height / 2 });
    const kids = kidsOf(node.id);
    const total = kids.reduce((s, k) => s + leaves(k.id), 0);
    let a = from;
    kids.forEach(kid => {
      const slice = ((to - from) * leaves(kid.id)) / total;
      spread(kid, a, a + slice);
      a += slice;
    });
  })(root, BUBBLE_START, BUBBLE_START + 2 * Math.PI);
  return pos;
}

// Re-centers the map whenever the tree's shape changes (an edit, or the AI adding topics),
// so boxes never end up off-screen. Lives inside <ReactFlow> so it can use useReactFlow.
function AutoFit({ shape }: { shape: string }) {
  const { fitView, getNodes } = useReactFlow();
  const ready = useNodesInitialized();
  const width = useStore(state => state.width);
  const height = useStore(state => state.height);
  useEffect(() => {
    if (!ready || !width || !height) return;
    const frame = requestAnimationFrame(() => fitView({ ...fitOptions, nodes: getNodes().filter(n => !n.className?.includes('branch-leaving')), interpolate: 'linear', duration: prefersReducedMotion() ? 0 : 300 }));
    return () => cancelAnimationFrame(frame);
  }, [shape, width, height, ready, fitView, getNodes]);
  return null;
}

export default function MindMap({
  nodes: allNodes, edges: allEdges, selectedNodeId, onSelectNode, live = true, onEdit,
  onEditingChange, pendingCount = 0,
}: {
  nodes: MeetingNode[];
  edges: MeetingEdge[];
  selectedNodeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  live?: boolean;
  onEdit?: EditHandler;
  onEditingChange?: (editing: boolean) => void;
  pendingCount?: number;
}) {
  // focusId = the main point you clicked. null means "big picture".
  const clickTimer = useRef<number | undefined>(undefined);
  const [leaving, setLeaving] = useState<{ nodes: Node[]; edges: Edge[] } | null>(null);
  const anchors = useRef(new Map<string, Position>());
  const focusHistory = useRef<(string | null)[]>([]);
  const [rawFocusId, setFocusId] = useState<string | null>(null);
  // If the AI merged away the topic you're zoomed into, fall back to the big picture.
  const focusId = rawFocusId && allNodes.some(node => node.id === rawFocusId) ? rawFocusId : null;
  // mapStyle = 'tree', 'linear' or 'bubble'
  const [mapStyle, setMapStyle] = useState<MapStyle>('tree');
  // showAll = full detail view: every level at once
  const [showAll, setShowAll] = useState(false);

  // Edit mode changes the hierarchy. Outside it, dragging a root only changes its position.
  const [editMode, setEditMode] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);      // box open in the edit panel
  const [draft, setDraft] = useState({ label: '', summary: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragPos, setDragPos] = useState<(Position & { id: string }) | null>(null);           // { id, x, y } while dragging
  const [dragHintHeight, setDragHintHeight] = useState<number>();
  const [drop, setDrop] = useState<Drop | null>(null);
  const [editMessage, setEditMessage] = useState<string | null>(null);   // "can't do that" messages
  const [measured, setMeasured] = useState<Record<string, Size>>({});            // id -> size React Flow measured
  const [editNotice, setEditNotice] = useState<string | null>(null);     // "Moved X inside Y" messages
  const [newTitle, setNewTitle] = useState('');            // "Add a topic inside" box
  const [offsets, setOffsets] = useState<Record<string, Position>>({});
  const [lastMove, setLastMove] = useState<{id: string; parent: string | null} | null>(null);
  const moveConfirmed = !lastMove || allNodes.some(n => n.id === lastMove.id && n.parentId === lastMove.parent);
  const [destination, setDestination] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<Node> | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const dragStart = useRef<Position | null>(null);

  // Tell the app when we're editing, so it pauses AI map updates (recording keeps going).
  const editingChangeRef = useRef(onEditingChange);
  editingChangeRef.current = onEditingChange;
  useEffect(() => {
    editingChangeRef.current?.(editMode);
  }, [editMode]);
  useEffect(() => () => editingChangeRef.current?.(false), []);   // leaving the map un-pauses

  // Run an edit (a function from src/shared/mapEdits.js). Shows a message if it's refused.
  function tryEdit(edit: Edit) {
    if (!onEdit) return false;
    setLastMove(null);
    setDestination(null);
    try {
      onEdit(edit);
      setEditMessage(null);
      setEditNotice(null);
      return true;
    } catch (error: unknown) {
      setEditMessage(error instanceof Error ? error.message : String(error));
      setEditNotice(null);
      return false;
    }
  }

  // UNREAD DOTS: ids of MAIN POINTS that got new info (live) nobody has looked at yet.
  // Only main points (the rounded rectangles) ever get a dot.
  const [unread, setUnread] = useState<Set<string>>(() => new Set<string>());
  // what each topic said last time: id -> "label|summary".
  // A live meeting starts from "nothing said yet", so its very first topics get dots too.
  const lastSeen = useRef<Map<string, string> | null>(live ? new Map<string, string>() : null);
  const focusRef = useRef(focusId);    // which point you're looking at right now
  focusRef.current = focusId;
  useEffect(() => {
    const now = new Map(allNodes.map(node => [node.id, node.label + '|' + node.summary]));
    const before = lastSeen.current;
    lastSeen.current = now;
    // The sample meeting is not live talk: never any dots.
    if (!live || !before) { setUnread(new Set<string>()); return; }

    // Switched to a completely different meeting (e.g. back from the sample)? No dots.
    // (An empty "before" means the live meeting just started: everything counts as new.)
    const sameMeeting = before.size === 0 || [...now.keys()].some(id => before.has(id));
    if (!sameMeeting) { setUnread(new Set<string>()); return; }

    // Live update: find what changed, then point the dot at its MAIN POINT.
    const mainIds = new Set(allNodes.filter(node => node.parentId === null).map(node => node.id));
    const byId = new Map(allNodes.map(node => [node.id, node]));
    const pointsToDot = new Set<string>();
    for (const node of allNodes) {
      if (before.get(node.id) === now.get(node.id)) continue;      // unchanged
      // walk up until we reach the main point this topic belongs to
      let current: MeetingNode | undefined = node;
      while (current && current.parentId !== null && !mainIds.has(current.parentId)) current = byId.get(current.parentId);
      if (current?.parentId !== null && current?.parentId !== undefined && mainIds.has(current.parentId)) pointsToDot.add(current.id);
    }
    if (focusRef.current !== null) pointsToDot.delete(focusRef.current);   // you're already looking at that one
    if (pointsToDot.size) setUnread(current => new Set([...current, ...pointsToDot]));
  }, [allNodes, live]);

  function markRead(ids: Iterable<string>) {
    setUnread(current => {
      const next = new Set(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }

  const roots = allNodes.filter(node => node.parentId === null);
  const rootIds = new Set(roots.map(node => node.id));

  // Who sits at the TOP of the tree right now?
  // Big picture / show all: the main idea. Zoomed in: the main point you clicked.
  const top = focusId;
  const fullView = showAll && !focusId;

  const branch = (id: string) => subtreeIds({ nodes: allNodes, edges: allEdges, actionItems: [] }, id);
  const focusedBranch = top ? branch(top) : null;
  const nodes = allNodes.filter(node => focusedBranch ? focusedBranch.has(node.id)
    : fullView || node.parentId === null || rootIds.has(node.parentId));
  const visibleIds = new Set(nodes.map(node => node.id));
  const edges = allEdges
    .filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target))
    .map(edge => ({ ...edge, selectable: false, focusable: false }));   // lines aren't clickable

  // Does this box have children (anywhere in the meeting)? Those can be clicked to go deeper.
  const hasKids = (id: string) => allNodes.some(node => node.parentId === id);
  // In the normal (not Show all) view, details with hidden sub-details say "N more".
  const hiddenKidCount = (id: string) => fullView || focusedBranch ? 0 : allNodes.filter(node => node.parentId === id).length;

  // Size of every visible box (see estimateHeight).
  const size = new Map<string, Size>(nodes.map(node => {
    const isFocus = node.id === focusId;
    const level = getLevel(node, rootIds);
    return [node.id, {
      width: isFocus && level !== 'main' ? FOCUS_WIDTH : BOX_WIDTH[level],
      // Use the REAL height React Flow measured; the estimate is only for the first instant
      // before a box has been measured (then the layout redoes itself with the real size).
      height: measured[node.id]?.height
        ?? estimateHeight(node, level, isFocus, level === 'detail' && hiddenKidCount(node.id) > 0),
    }];
  }));
  const kidsOf = (id: string) => nodes.filter(node => node.parentId === id);
  const visibleRoots = top ? nodes.filter(node => node.id === top) : roots;
  // Show all + Tree uses the narrow "outline" layout (details stack downward under each point).
  const compact = mapStyle === 'tree' && fullView;
  const trees = visibleRoots.map(root => layout(mapStyle, root, kidsOf, size, compact));
  const positions = arrangeForest(trees, size);
  if (!focusId) trees.forEach((tree, index) => {
    const offset = offsets[visibleRoots[index].id];
    if (offset) for (const id of tree.keys()) {
      const point = positions.get(id)!;
      positions.set(id, { x: point.x + offset.x, y: point.y + offset.y });
    }
  });

  // Keep the selected topic under the camera when its subtree gets its own layout.
  const anchor = focusId && anchors.current.get(focusId);
  if (anchor && focusId) {
    const root = positions.get(focusId)!;
    const dimensions = size.get(focusId)!;
    const dx = anchor.x - root.x - dimensions.width / 2;
    const dy = anchor.y - root.y - dimensions.height / 2;
    for (const point of positions.values()) { point.x += dx; point.y += dy; }
  }

  const sides = LINE_SIDES[mapStyle];
  // Which sides the lines attach to. Outline tree: main idea -> points from the top,
  // then everything below hangs off the LEFT side like an indented list.
  const sidesFor = (node: MeetingNode) => {
    if (!compact) return sides;
    if (node.parentId === null) return { source: 'bottom', target: 'top' };
    if (rootIds.has(node.parentId)) return { source: 'left', target: 'top' };
    return { source: 'left', target: 'left' };
  };

  function dropAt(event: MouseEvent | TouchEvent, node: Node): Drop | null {
    const start = dragStart.current;
    const instance = flow.current;
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
    const rect = frame.current?.querySelector('.map-canvas')?.getBoundingClientRect();
    if (!editMode || rootIds.has(node.id) || !pointer || !rect || !start || !instance) return null;
    if (pointer.clientX < rect.left || pointer.clientX > rect.right || pointer.clientY < rect.top || pointer.clientY > rect.bottom) return null;
    const distance = Math.hypot(pointer.clientX - start.x, pointer.clientY - start.y);
    if (distance < MIN_EDIT_DRAG_PX) return null;
    const point = instance.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY });
    const dragged = nodes.find(n => n.id === node.id);
    if (!dragged) return null;
    const boxes = nodes.map(n => ({ id: n.id, parent: n.parentId, ...positions.get(n.id)!, ...size.get(n.id)! }));
    const hit = boxes.find(box => box.id !== dragged.id && point.x >= box.x && point.x <= box.x + box.width
      && point.y >= box.y && point.y <= box.y + box.height);
    const siblings = boxes.filter(box => box.parent === dragged.parentId);
    const slot = nearestSlot(siblings, dragged.id, point, instance.getZoom());
    if (slot && (!hit || hit.id === slot.target)) return { kind: 'insert', slot };
    if (hit) return { kind: 'nest', target: hit.id };
    const original = boxes.find(box => box.id === dragged.id)!;
    const gapX = Math.max(original.x - point.x, point.x - original.x - original.width, 0);
    const gapY = Math.max(original.y - point.y, point.y - original.y - original.height, 0);
    return distance >= DETACH_DRAG_PX && Math.hypot(gapX, gapY) * instance.getZoom() >= MIN_EDIT_DRAG_PX
      ? { kind: 'detach' } : null;
  }

  function handleNodesChange(changes: NodeChange<Node>[]) {
    // React Flow measures every box and reports the size here. We MUST keep those sizes and
    // hand them back on each render, or React Flow treats boxes as size-less and hides them.
    const sizes = changes.filter((change): change is Extract<NodeChange<Node>, { type: 'dimensions' }> & { dimensions: { width: number; height: number } } => change.type === 'dimensions' && !!change.dimensions);
    if (sizes.length) {
      setMeasured(current => {
        let next = current;
        for (const { id, dimensions } of sizes) {
          const old = current[id];
          if (!old || old.width !== dimensions.width || old.height !== dimensions.height) {
            if (next === current) next = { ...current };
            next[id] = { width: dimensions.width, height: dimensions.height };
          }
        }
        return next;
      });
    }
    for (const change of changes) {
      if (change.type !== 'position' || !change.position) continue;
      if (rootIds.has(change.id) && !focusId) {
        const base = positions.get(change.id)!;
        const old = offsets[change.id] ?? { x: 0, y: 0 };
        const offset = { x: old.x + change.position.x - base.x, y: old.y + change.position.y - base.y };
        setOffsets(current => ({ ...current, [change.id]: offset }));
      } else if (editMode && change.dragging) {
        setDragPos({ id: change.id, ...change.position });
      }
    }
  }

  // Move a box inside another and say where it went (it may now be hidden inside that box).
  function moveInto(id: string, newParentId: string | null) {
    const moved = allNodes.find(n => n.id === id);
    const parent = allNodes.find(n => n.id === newParentId);
    if (!moved || moved.parentId === newParentId) return;
    if (tryEdit(state => moveNode(state, id, newParentId))) {
      setLastMove({id, parent: newParentId});
      setEditingId(null);
      if (!parent) {
        setFocusId(null);
        focusHistory.current = [];
        setEditNotice(`“${moved.label}” is now an independent tree.`);
        return;
      }
      const hidden = !fullView && (focusedBranch ? !focusedBranch.has(parent.id) : !rootIds.has(parent.id));
      if (hidden) setDestination(parent.id);
      setEditNotice(`Moved “${moved.label}” inside “${parent.label}”.` + (hidden ? ` Open “${parent.label}” to see it.` : ''));
    }
  }

  function handleNodeDragStart(event: MouseEvent | TouchEvent) {
    cancelNavigation();
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
    setDragHintHeight(frame.current?.querySelector('.edit-hint')?.getBoundingClientRect().height);
    if (!dragStart.current && pointer) dragStart.current = { x: pointer.clientX, y: pointer.clientY };
  }

  function handleNodeDragStop(event: MouseEvent | TouchEvent, node: Node) {
    const result = dropAt(event, node);
    if (result?.kind === 'insert') {
      tryEdit(state => placeBeside(state, node.id, result.slot.target, result.slot.after));
    } else if (result) {
      moveInto(node.id, result.kind === 'nest' ? result.target : null);
    }
    setDragHintHeight(undefined);
    dragStart.current = null;
    setDragPos(null);
    setDrop(null);
  }

  function openEditor(node: MeetingNode) {
    setEditingId(node.id);
    setDraft({ label: node.label, summary: node.summary });
    setConfirmDelete(false);
    setEditMessage(null);
    setNewTitle('');
  }

  // Add a new topic inside the box that's open in the edit panel (title only).
  function addInside(parent: MeetingNode) {
    if (tryEdit(state => addNode(state, parent.id, { label: newTitle }))) {
      const hidden = !fullView && (focusedBranch ? !focusedBranch.has(parent.id) : !rootIds.has(parent.id));
      setEditNotice(`Added “${newTitle.trim()}” inside “${parent.label}”.` + (hidden ? ` Open “${parent.label}” to see it.` : ''));
      setNewTitle('');
    }
  }
  const editingNode = editMode ? allNodes.find(node => node.id === editingId) : null;
  const editingBranchSize = editingNode ? subtreeIds({ nodes: allNodes, edges: allEdges, actionItems: [] }, editingNode.id).size - 1 : 0;

  const flowNodes = nodes.map(node => {
    const level = getLevel(node, rootIds);
    const isFocus = node.id === focusId;   // the main point you zoomed into

    // Zoomed-in main point shows its summary under the title. Everything else: just the label.
    const more = level === 'detail' && !isFocus ? hiddenKidCount(node.id) : 0;
    const label = isFocus
      ? <><div className="node-title">{node.label}</div><div className="node-summary">{node.summary}</div></>
      : level === 'detail'
        // detail pill: title + its FULL summary (+ "N more ›" if it has sub-details to click into)
        ? <>
            <div className="detail-title">{node.label}</div>
            <div className="detail-summary">{node.summary}</div>
            {more > 0 && <div className="more-count">{more} more ›</div>}
          </>
        : node.label;

    // Dot only on main points (not while you're zoomed into it).
    const hasUnread = level === 'point' && !isFocus && unread.has(node.id);
    const clickable = !isFocus && hasKids(node.id);

    const dragging = dragPos?.id === node.id;
    const lineSides = sidesFor(node);

    return {
      id: node.id,
      position: dragging ? { x: dragPos.x, y: dragPos.y } : (positions.get(node.id) ?? { x: 0, y: 0 }),
      measured: measured[node.id],   // size React Flow measured (see handleNodesChange)
      data: { label },
      className: `shape-${level}${isFocus ? ' is-focus' : ''}${hasUnread ? ' has-unread' : ''}${clickable && level === 'detail' ? ' has-kids' : ''}`
        + `${drop?.kind === 'nest' && node.id === drop.target ? ' drop-target' : ''}${editMode && node.id === editingId ? ' edit-selected' : ''}`,   // <- picks the shape
      selected: node.id === selectedNodeId,                         // Micah: highlight the box shown in the details panel
      draggable: rootIds.has(node.id) ? !focusId : editMode,
      ariaLabel: node.label + (hasUnread ? ', has new updates' : '') + ', importance ' + node.importance + ' out of 5.'
        + (editMode ? ' Select to explore. Double-click to edit.' : ' Select to open.'),
      sourcePosition: lineSides.source as FlowPosition,
      targetPosition: lineSides.target as FlowPosition,
    };
  });

  useEffect(() => () => window.clearTimeout(clickTimer.current), []);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(null), 240);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  function cancelNavigation() {
    window.clearTimeout(clickTimer.current);
    setLeaving(null);
  }

  function handleNodeClick(event: React.MouseEvent, node: Node) {
    cancelNavigation();
    const explore = () => {
      setEditingId(null);
      onSelectNode?.(node.id);
      markRead([node.id]);
      if (node.id === focusId || !hasKids(node.id)) return;
      const instance = flow.current;
      if (instance) {
        const bounds = instance.getNodesBounds([node.id]);
        anchors.current.set(node.id, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
        if (!prefersReducedMotion()) {
          const keep = branch(node.id);
          setLeaving({
            nodes: flowNodes.filter(n => !keep.has(n.id)).map(n => ({
              ...n, className: n.className + ' branch-leaving', draggable: false, focusable: false,
            })),
            edges: edges.filter(e => !keep.has(e.source) || !keep.has(e.target)).map(e => ({ ...e, className: 'branch-leaving' })),
          });
        }
      }
      focusHistory.current.push(focusId);
      setShowAll(false);
      setFocusId(node.id);
    };
    if (editMode && event.detail > 0) clickTimer.current = window.setTimeout(explore, 400);
    else explore();
  }

  function handleDoubleClick(_event: React.MouseEvent, node: Node) {
    if (!editMode || !onEdit) return;
    cancelNavigation();
    const target = allNodes.find(item => item.id === node.id);
    if (target) openEditor(target);
  }

  // Return to the branch or overview from which this topic was opened.
  function goUp() {
    cancelNavigation();
    if (!focusId) return;
    markRead([focusId]);
    setFocusId(focusHistory.current.pop() ?? null);
  }

  // Click empty space -> up one level (does nothing in the big picture / Show all).
  // In edit mode it just closes the edit panel.
  function handlePaneClick() {
    cancelNavigation();
    if (editMode) { setEditingId(null); return; }
    goUp();
  }

  function toggleEditMode() {
    cancelNavigation();
    setEditMode(current => !current);
    setEditingId(null);
    setEditMessage(null);
    setDragPos(null);
    setDrop(null);
  }

  // Path from the main idea down to where you are, e.g. "Hackathon Plan › Tech Stack › OpenAI"
  const path: string[] = [];
  for (let id: string | null | undefined = focusId; id; id = allNodes.find(node => node.id === id)?.parentId) {
    const node = allNodes.find(n => n.id === id);
    if (!node) break;
    path.unshift(node.label);
  }

  // Show all on/off. Turning it on from a zoomed-in point goes back out first.
  function toggleShowAll() {
    cancelNavigation();
    if (focusId) markRead([focusId]);
    setFocusId(null);
    focusHistory.current = [];
    setShowAll(current => !current);
  }

  return (
    <div
      className={`mindmap mindmap-${mapStyle}${compact ? ' mindmap-outline' : ''}${editMode ? ' editing' : ''}`}
      ref={frame}
      onPointerDownCapture={event => {
        dragStart.current = { x: event.clientX, y: event.clientY };
      }}
      /* size, border and colors come from mindmap.css (theme-aware) */
    >
      <div className="map-controls">
        {document.fullscreenEnabled && <button type="button" aria-description="Toggle a full-screen view of this map." aria-pressed={fullscreen} onClick={async () => {
          try {
            if (fullscreen) await document.exitFullscreen();
            else await frame.current?.requestFullscreen();
          } catch { setEditMessage('Fullscreen is unavailable in this browser.'); }
        }}>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</button>}
        {onEdit && <button type="button" className="show-all-toggle" aria-description="Create a separate tree with a new root topic." onClick={() => {
          const label = window.prompt('Name the new tree');
          if (label?.trim()) tryEdit(state => addNode(state, null, { label }));
        }}>New tree</button>}
        {onEdit && (
          <button
            type="button"
            className="show-all-toggle"
            aria-description={editMode ? 'Return to exploring the map.' : 'Double-click topics to edit their wording or drag to move them.'}
            aria-pressed={editMode}
            onClick={toggleEditMode}
          >
            {editMode ? 'Done editing' : 'Edit'}
          </button>
        )}
        <button
          type="button"
          className="show-all-toggle"
          aria-description={fullView ? 'Return to the overview of roots and main topics.' : 'Expand every branch to show all topics and details.'}
          aria-pressed={fullView}
          onClick={toggleShowAll}
        >
          {fullView ? 'Big picture' : 'Show all'}
        </button>
        <div className="style-switch" role="group" aria-label="Map style">
          {(['tree', 'linear', 'bubble'] as const).map(name => (
            <button
              key={name}
              type="button"
              aria-description={layoutDescriptions[name]}
              aria-pressed={mapStyle === name}
              onClick={() => { cancelNavigation(); setMapStyle(name); }}
            >
              {name[0].toUpperCase() + name.slice(1)}
            </button>
          ))}
        </div>
      </div>
      {!editMode && editMessage && <div role="alert">{editMessage}</div>}
      <div className="map-canvas">
        <ReactFlow<Node>
          ariaLabelConfig={{ 'controls.fitView.ariaLabel': 'Fit map', 'controls.zoomIn.ariaLabel': 'Zoom in', 'controls.zoomOut.ariaLabel': 'Zoom out' }}
          zoomOnDoubleClick={false}
          onNodeDoubleClick={handleDoubleClick}
          nodes={leaving ? [...flowNodes, ...leaving.nodes.filter(n => !visibleIds.has(n.id))] : flowNodes}
          edges={leaving ? [...edges, ...leaving.edges.filter(e => !visibleIds.has(e.source) || !visibleIds.has(e.target))] : edges}
          nodesDraggable
          autoPanOnNodeDrag={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          fitView
          fitViewOptions={fitOptions}
          minZoom={0.1}
          defaultEdgeOptions={{ type: sides.edgeType }}
          onNodesChange={handleNodesChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={(event, node) => setDrop(dropAt(event, node))}
          onNodeDragStop={handleNodeDragStop}
          onInit={instance => { flow.current = instance; }}
          onNodeClick={handleNodeClick}
          onPaneClick={handlePaneClick}
        >
          <AutoFit shape={mapStyle + '|' + (fullView ? 'all' : top) + '|' + allNodes.map(n => n.id + ':' + n.parentId).join(',')
            + '|' + nodes.map(n => Math.round(measured[n.id]?.height ?? 0)).join(',')} />
          {drop?.kind === 'insert' && <ViewportPortal>
            <div aria-hidden="true" className="map-insert-marker" style={{
              left: drop.slot.x, top: drop.slot.y,
              transform: `translate(-50%, -50%) rotate(${drop.slot.angle}rad) scale(${1 / (flow.current?.getZoom() ?? 1)})`,
            }}/>
          </ViewportPortal>}
          <Controls showInteractive={false} fitViewOptions={fitOptions} />
        </ReactFlow>
      </div>
      {focusId && <div className="map-breadcrumb">
          <button type="button" aria-description="Return to the previous map view." onClick={goUp}>← Back</button>
          <span className="path" title={path.join(' › ')}>{path.join(' › ')}</span>
      </div>}
        {editMode && (
            <div className="edit-hint" role="status" style={{ height: dragHintHeight, flexShrink: 0 }}>
              {drop?.kind === 'insert' ? `Insert ${drop.slot.after ? 'after' : 'before'} “${allNodes.find(n => n.id === drop.slot.target)?.label}”.`
                : drop?.kind === 'detach' ? 'Release to create an independent tree.'
                : editMessage
                ? <span className="edit-error">{editMessage}</span>
                : editNotice && moveConfirmed
                  ? <>{editNotice} {destination && allNodes.some(n => n.id === destination) && <button type="button" aria-description="Open the destination branch to see the moved topic." onClick={() => { cancelNavigation(); focusHistory.current.push(focusId); setFocusId(destination); setDestination(null); }}>Show destination</button>}</>
                  : 'Drag a root to arrange its tree. Drag a topic to an insertion bar to reorder, onto a box to nest, or well into empty space to detach. Double-click to edit.'}
              {onEditingChange && (
                <div className="edit-paused">
                  Live map updates paused while you edit. Recording continues
                  {pendingCount > 0 ? ` · updates waiting` : ''}.
                </div>
              )}
            </div>
        )}
        {editingNode && (
          <div className="map-editor-scroll">
            <form
              className="edit-panel nodrag nopan nowheel"
              aria-label={'Edit ' + editingNode.label}
              onSubmit={event => {
                event.preventDefault();
                tryEdit(state => editNode(state, editingNode.id, draft));
              }}
            >
              <label htmlFor="edit-node-title">Title</label>
              <input
                id="edit-node-title"
                value={draft.label}
                onChange={event => setDraft(current => ({ ...current, label: event.target.value }))}
              />
              <label htmlFor="edit-node-summary">Summary</label>
              <textarea
                id="edit-node-summary"
                rows={3}
                value={draft.summary}
                onChange={event => setDraft(current => ({ ...current, summary: event.target.value }))}
              />
              {!confirmDelete ? (
                <div className="edit-actions">
                  <button type="submit" aria-description="Apply the edited title and summary." className="edit-save">Save</button>
                  <button type="button" className="edit-delete" aria-description="Review which topics would be removed." onClick={() => setConfirmDelete(true)}>Delete</button>
                  <button type="button" aria-description="Close this editor." onClick={() => setEditingId(null)}>Close</button>
                </div>
              ) : (
                <div className="edit-confirm">
                  <p>
                    Delete “{editingNode.label}”
                    {editingBranchSize > 0 && ` and the ${editingBranchSize} topic${editingBranchSize === 1 ? '' : 's'} inside it`}?
                  </p>
                  <div className="edit-actions">
                    <button
                      type="button"
                      className="edit-delete"
                      aria-description="Remove this topic and its descendants." onClick={() => { if (tryEdit(state => deleteNode(state, editingNode.id))) setEditingId(null); }}
                    >
                      Yes, delete
                    </button>
                    <button type="button" aria-description="Keep the topic and return to editing." onClick={() => setConfirmDelete(false)}>Cancel</button>
                  </div>
                </div>
              )}
              <label htmlFor="edit-parent">Move to</label>
              <select id="edit-parent" value={editingNode.parentId ?? ''} onChange={event => {
                const parentId = event.target.value || null;
                moveInto(editingNode.id, parentId);
              }}>
                <option value="">Independent tree</option>
                {allNodes.filter(node => !subtreeIds({ nodes: allNodes, edges: allEdges, actionItems: [] }, editingNode.id).has(node.id)).map(node => (
                  <option key={node.id} value={node.id}>{node.label}</option>
                ))}
              </select>
              <div className="edit-add">
                <label htmlFor="edit-node-add">Add a topic inside “{editingNode.label}”</label>
                <div className="edit-add-row">
                  <input
                    id="edit-node-add"
                    placeholder="Title (summary optional later)"
                    value={newTitle}
                    onChange={event => setNewTitle(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addInside(editingNode); } }}
                  />
                  <button type="button" aria-description="Create a child topic with the entered title." onClick={() => addInside(editingNode)}>Add</button>
                </div>
              </div>
            </form>
          </div>
        )}

    </div>
  );
}
