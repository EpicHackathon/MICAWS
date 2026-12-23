import { MapAction } from './WorkspaceIcon';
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
type Caption = Position & { font: number };

type Edit = (state: MeetingState) => MeetingState;
type EditHandler = (edit: Edit) => void;

import { bounds, bubbleFamily, clearOffset, corners, hull, orbitOffset, routeEdge, sectorLayout, type Box } from '../shared/mapGeometry';
import { arrangeForest } from '../shared/forestLayout.js';
import { createPortal } from 'react-dom';
import React, { useState, useEffect, useRef, useMemo, useLayoutEffect } from 'react';
import { ReactFlow, Controls, ViewportPortal } from '@xyflow/react';
import { RoutedEdge } from './ConnectorAudio';
import type { MapHistory } from './useMapHistory';
import MapCamera, { BRANCH_MS, type Camera } from './MapCamera';
import '@xyflow/react/dist/style.css';
import './mindmap.css';
import { moveNode, editNode, deleteNode, deletionScope, subtreeIds, placeBeside, addNode } from '../shared/mapEdits.js';

import { nearestSlot, type InsertSlot } from '../shared/mapDrop';

// Measure in layout pixels so camera zoom cannot affect the next transition.
function captionPosition(copy: HTMLElement): Caption {
  const title = copy.firstElementChild as HTMLElement;
  return {
    x: title.offsetLeft + (title.offsetWidth - copy.offsetWidth) / 2,
    y: title.offsetTop + (title.offsetHeight - copy.offsetHeight) / 2,
    font: parseFloat(getComputedStyle(title).fontSize),
  };
}

function TopicCopy({ from, children }: { from?: Caption; children: React.ReactNode }) {
  const copy = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!from || !copy.current?.isConnected || prefersReducedMotion()) return;
    const to = captionPosition(copy.current);
    const title = copy.current.firstElementChild!;
    if (!title.animate) return;
    const animation = title.animate([
      { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.font / to.font})` },
      { transform: 'none' },
    ], { id: 'branch-title', duration: BRANCH_MS, easing: 'cubic-bezier(.45,0,.55,1)' });
    return () => animation.cancel();
  }, [from]);
  return <div className="topic-copy" ref={copy}>{children}</div>;
}

// New branch labels have different wrapping, even when their IDs survive.
// Measure the upcoming scene before React Flow displays it. The measuring DOM
// is attached only during the layout effect, then removed before paint.
function MeasureScene({ scene, signature, frame, onMeasure }: {
  scene: { id: string; className: string; style: React.CSSProperties; data: { label: React.ReactNode } }[];
  signature: string; frame: React.RefObject<HTMLDivElement | null>;
  onMeasure: React.Dispatch<React.SetStateAction<Record<string, Size>>>;
}) {
  const host = useMemo(() => document.createElement('div'), []);
  useLayoutEffect(() => {
    const canvas = frame.current?.querySelector('.react-flow');
    if (!canvas) return;
    host.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;inset:0;overflow:hidden';
    canvas.appendChild(host);
    const sizes = Array.from(host.children, el => {
      const card = el as HTMLElement;
      return { id: card.dataset.measureId!, width: card.offsetWidth, height: card.offsetHeight };
    });
    host.remove();
    onMeasure(current => {
      let next = current;
      for (const {id,width,height} of sizes) {
        if (current[id]?.width === width && current[id]?.height === height) continue;
        if (next === current) next = { ...current };
        next[id] = { width, height };
      }
      return next;
    });
  }, [signature, host, frame, onMeasure]);
  return createPortal(scene.map(n => <div key={n.id} data-measure-id={n.id}
    className={'react-flow__node react-flow__node-default ' + n.className} style={n.style}>{n.data.label}</div>), host);
}

const edgeTypes = { routed: RoutedEdge };

// Shared right-angle trunks follow the original Tree and Linear layouts.
function branchSteps(source: Box, target: Box, style: MapStyle, indented: boolean): Position[] {
  const a = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const b = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  if (indented || style === 'linear') {
    const gutter = indented ? Math.min(source.x, target.x) - 20 : (source.x + source.width + target.x) / 2;
    return [a, { x: gutter, y: a.y }, { x: gutter, y: b.y }, b];
  }
  const gutter = (source.y + source.height + target.y) / 2;
  return [a, { x: a.x, y: gutter }, { x: b.x, y: gutter }, b];
}

type Drop = { kind: 'insert'; slot: InsertSlot } | { kind: 'nest'; target: string } | { kind: 'detach' };
const MIN_EDIT_DRAG_PX = 20;
const DETACH_DRAG_PX = 48;

// Box sizes, matching mindmap.css. (Zoomed-in main point is 280 wide.)
const fitOptions = { maxZoom: 1, padding: { left: '48px', right: '5%', y: '8%' } } as const;
const BOX_WIDTH = { main: 272, point: 204, detail: 196 };
const FOCUS_WIDTH = 280;

// Spacing between boxes
const TREE_COLUMN = 254;   // tree: distance between neighbouring columns (must be > widest pill, 196)
const LEVEL_GAP = 64;      // tree: gap between a level and the level below it (room for the lines)
const LINEAR_GAP_X = 100;  // linear: gap between a level and the level to its right
const STACK_GAP = 18;      // linear: gap between stacked boxes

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

  return bubbleFamily(root.id, id => kidsOf(id).map(child => child.id), size);
}

export default function MindMap({
  history, nodes: allNodes, edges: allEdges, selectedNodeId, onSelectNode, live = true, onEdit,
  onEditingChange, onEditorChange, pendingCount = 0, outlineFailure, panelOpen = false, toolbar, actionItems = [],
}: {
  actionItems?: MeetingState["actionItems"];
  toolbar?: HTMLDivElement | null;
  history: MapHistory;
  nodes: MeetingNode[];
  edges: MeetingEdge[];
  selectedNodeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  live?: boolean;
  panelOpen?: boolean;
  onEdit?: EditHandler;
  onEditorChange?: (id?: string) => void;
  onEditingChange?: (editing: boolean) => void;
  pendingCount?: number;
  outlineFailure?: { id: string } | null;
}) {
  // focusId = the main point you clicked. null means "big picture".
  const [leaving, setLeaving] = useState<{
    nodes: Node[]; edges: Edge[];
    caption?: Caption;
    snapshot?: { fullView: boolean; pivot?: string };
  } | null>(null);
  const fromSize = useRef<Size | null>(null);
  const anchors = useRef(new Map<string, Position>());
  const focusHistory = useRef<(string | null)[]>([]);
  const [rawFocusId, setFocusId] = useState<string | null>(null);
  // If the AI merged away the topic you're zoomed into, fall back to the big picture.
  // A drag preview changes the visible branch without changing navigation history.
  const [preview, setPreview] = useState<{ source: Node; target: string } | null>(null);
  const requestedFocus = preview?.target ?? rawFocusId;
  const focusId = requestedFocus && allNodes.some(node => node.id === requestedFocus) ? requestedFocus : null;
  useLayoutEffect(() => {
    if (!rawFocusId || allNodes.some(node => node.id === rawFocusId)) return;
    const remaining = focusHistory.current.filter(id => !id || allNodes.some(node => node.id === id));
    setFocusId(remaining.pop() ?? null);
    focusHistory.current = remaining;
  }, [allNodes, rawFocusId]);
  // mapStyle = 'tree', 'linear' or 'bubble'
  const [mapStyle, setMapStyle] = useState<MapStyle>('tree');
  // showAll = full detail view: every level at once
  const [showAll, setShowAll] = useState(false);

  // Edit mode changes the hierarchy. Outside it, dragging a root only changes its position.
  const [pinnedEdit, setEditMode] = useState(false);
  const [held, setHeld] = useState<string | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const suppressClick = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);      // box open in the edit panel
  const editMode = !!onEdit && (pinnedEdit || !!editingId || !!held);
  const [selectedEdit, selectEdit] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string | null; sequence: number } | null>(null);
  useEffect(() => {
    if (outlineFailure) setFailed(current => ({ id: outlineFailure.id, sequence: (current?.sequence ?? 0) + 1 }));
  }, [outlineFailure]);
  useEffect(() => {
    if (!failed) return;
    const timer = setTimeout(() => setFailed(null), 1500);
    return () => clearTimeout(timer);
  }, [failed]);
  const [angles, setAngles] = useState<Record<string, number>>(history.layout.angles);
  const [movingTree, setMovingTree] = useState<string | null>(null);
  const [openedNode, setOpenedNode] = useState<MeetingNode | null>(null);
  const [draft, setDraft] = useState({ label: '', summary: '' });
  const deletion = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState<ReturnType<typeof deletionScope> | null>(null);
  const deletingId = confirmation?.id;
  function askToDelete(id: string) {
    cancelNavigation();
    setConfirmation(deletionScope({ nodes: allNodes, edges: allEdges, actionItems }, id));
  }
  const [dragPos, setDragPos] = useState<(Position & { id: string }) | null>(null);           // { id, x, y } while dragging

  const [drop, setDrop] = useState<Drop | null>(null);
  const [editMessage, setEditMessage] = useState<string | null>(null);   // "can't do that" messages
  const [measured, setMeasured] = useState<Record<string, Size>>({});            // id -> size React Flow measured
  const [editNotice, setEditNotice] = useState<string | null>(null);     // "Moved X inside Y" messages
  const [newTitle, setNewTitle] = useState('');            // "Add a topic inside" box
  const [rootLocations, setRootLocations] = useState<Record<string, Position>>(history.layout.roots);
  const [lastMove, setLastMove] = useState<{id: string; parent: string | null} | null>(null);
  const moveConfirmed = !lastMove || allNodes.some(n => n.id === lastMove.id && n.parentId === lastMove.parent);
  const [destination, setDestination] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<Node> | null>(null);
  const camera = useRef<Camera | null>(null);
  const [fitRequest, setFitRequest] = useState(0);
  const [peek, setPeek] = useState<{ id: string; anchor: Position } | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  useEffect(() => {
    function release() {
      window.clearTimeout(holdTimer.current);
      if (!dragSource.current) setHeld(null);
    }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') release(); }
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);
    window.addEventListener('keydown', escape);
    return () => {
      window.clearTimeout(holdTimer.current);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', release);
      window.removeEventListener('keydown', escape);
    };
  }, []);
  useEffect(() => {
    if (!editNotice && !editMessage) return;
    const timer = window.setTimeout(() => { setEditNotice(null); setEditMessage(null); }, 6000);
    return () => window.clearTimeout(timer);
  }, [editNotice, editMessage]);
  const orbitGrab = useRef<Position | null>(null);
  const dragStart = useRef<Position | null>(null);
  const dragSource = useRef<Node | null>(null);
  const initialLocations = useRef(rootLocations);
  const cancelled = useRef(false);
  const [seconds, setSeconds] = useState(2);
  const pointerLabel = useRef<HTMLDivElement>(null);
  const dragPointer = useRef<Position | null>(null);

  const revision = useRef(history.revision);
  useLayoutEffect(() => {
    if (revision.current !== history.revision) {
      revision.current = history.revision;
      setRootLocations(history.layout.roots);
      setAngles(history.layout.angles);
      setEditingId(null);
      selectEdit(null);
      setEditMessage(null);
      setEditNotice(null);
      setMovingTree(null);
      setDestination(null);
      setLastMove(null);
      setPeek(null);
      cancelNavigation();
    } else history.sync({ roots: rootLocations, angles });
  }, [history.revision, rootLocations, angles]);

  // Tell the app when we're editing, so it pauses AI map updates (recording keeps going).
  const editingChangeRef = useRef(onEditingChange);
  editingChangeRef.current = onEditingChange;
  useEffect(() => {
    editingChangeRef.current?.(editMode);
  }, [editMode, editingId]);
  useEffect(() => () => editingChangeRef.current?.(false), []);   // leaving the map un-pauses

  // Run an edit (a function from src/shared/mapEdits.js). Shows a message if it's refused.
  function tryEdit(edit: Edit, affectedId = editingId) {
    if (!onEdit) return false;
    setLastMove(null);
    setDestination(null);
    try {
      onEdit(edit);
      if (!focusId && !peek) {
        const locations = Object.fromEntries(visibleRoots.map(n => [locationKey(n.id), positions.get(n.id)!]));
        if (affectedId && positions.has(affectedId)) {
          locations[locationKey(affectedId)] = dragPos?.id === affectedId ? dragPos : positions.get(affectedId)!;
          setMovingTree(affectedId);
        }
        setRootLocations(current => ({ ...current, ...locations }));
      }
      setEditMessage(null);
      setEditNotice(null);
      return true;
    } catch (error: unknown) {
      setFailed(current => ({ id: affectedId, sequence: (current?.sequence ?? 0) + 1 }));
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
  // Only a hovered main point with hidden children can own a preview.
  const revealId = !top && !fullView && peek && allNodes.some(n =>
    n.id === peek.id && n.parentId && rootIds.has(n.parentId)) ? peek.id : undefined;

  const branch = (id: string) => subtreeIds({ nodes: allNodes, edges: allEdges, actionItems: [] }, id);
  const focusedBranch = top ? branch(top) : null;
  // Hovering an ancestor must not offer the dragged branch as its own destination.
  if (preview && focusedBranch) for (const id of branch(preview.source.id)) focusedBranch.delete(id);
  const nodes = allNodes.filter(node => focusedBranch ? focusedBranch.has(node.id)
    : fullView || node.parentId === null || rootIds.has(node.parentId) || node.parentId === revealId);
  const visibleIds = new Set(nodes.map(node => node.id));
  const snapshot = leaving?.snapshot;
  const pivot = snapshot?.pivot && visibleIds.has(snapshot.pivot) ? snapshot.pivot : null;
  const edges = allEdges
    .filter(edge => visibleIds.has(edge.source) && visibleIds.has(edge.target))
    .map(edge => ({ ...edge, selectable: false, focusable: false }));   // lines aren't clickable

  // Does this box have children (anywhere in the meeting)? Those can be clicked to go deeper.
  const hasKids = (id: string) => allNodes.some(node => node.parentId === id);
  // In the normal (not Show all) view, details with hidden sub-details say "N more".
  const hiddenKidCount = (id: string) => fullView || focusedBranch || id === revealId ? 0 : allNodes.filter(node => node.parentId === id).length;

  function hiddenDestination() {
    if (focusId || fullView || drop?.kind !== 'nest' || !dragSource.current) return null;
    const moving = branch(dragSource.current.id);
    if (moving.has(drop.target)) return null;
    return [...branch(drop.target)].some(id => !visibleIds.has(id) && !moving.has(id)) ? drop.target : null;
  }
  const hoverTarget = hiddenDestination();

  useEffect(() => {
    if (!hoverTarget) return;
    const source = dragSource.current;
    setSeconds(2);
    const tick = window.setTimeout(() => setSeconds(1), 1000);
    const open = window.setTimeout(() => {
      if (!source || dragSource.current !== source || cancelled.current) return;
      setPreview({ source, target: hoverTarget });
      setRootLocations(initialLocations.current);
      setDrop(null);
      setDragPos(null);
    }, 2000);
    return () => { window.clearTimeout(tick); window.clearTimeout(open); };
  }, [hoverTarget]);

  useEffect(() => {
    function cancel(event: Event) {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (!dragSource.current) return;
      event.preventDefault();
      cancelled.current = true;
      history.finish(false);
      setHeld(null);
      dragSource.current = null;
      setRootLocations(initialLocations.current);
      setPreview(null);
      setDrop(null);
      setDragPos(null);

    }
    document.addEventListener('keydown', cancel, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('pointercancel', cancel);
    return () => {
      document.removeEventListener('keydown', cancel, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [editMode]);

  // Size of every visible box (see estimateHeight).
  const size = new Map<string, Size>(nodes.map(node => {
    const isFocus = node.id === focusId;
    const level = getLevel(node, rootIds);
    return [node.id, {
      width: node.parentId && node.parentId === revealId ? BOX_WIDTH[level] * .75 : isFocus && level !== 'main' ? FOCUS_WIDTH : fullView && level === 'main' ? 304 : fullView && level === 'point' ? 232 : BOX_WIDTH[level],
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
  const trees = useMemo(() => visibleRoots.map(root => {
    const tree = layout(mapStyle, root, kidsOf, size, compact);
    if (!revealId || !tree.has(revealId) || mapStyle === 'bubble') return tree;
    // Only one branch occupies the new level. Leave the existing row or column
    // intact instead of pushing all its siblings apart to reserve empty lanes.
    const overview = layout(mapStyle, root, id => id === revealId ? [] : kidsOf(id), size);
    const area = bounds([...overview].map(([id, p]) => ({ ...p, ...size.get(id)! })));
    const parent = revealId;
    const row = layout(mapStyle, nodes.find(n => n.id === parent)!, id => id === parent ? kidsOf(id) : [], size);
    const origin = row.get(parent)!, fixed = overview.get(parent)!;
    // Slide the entire preview along its lane at either end of the tree.
    // Keep spacing, connector routing and the hovered parent intact.
    row.delete(parent);
    const span = bounds([...row].map(([id, p]) => ({ ...p, ...size.get(id)! })));
    const offset = (start: number, length: number, low: number, available: number, preferred: number) =>
      length > available ? low - start + (available - length) / 2
        : Math.max(low - start, Math.min(low + available - length - start, preferred));
    const dx = offset(span.x, span.width, area.x, area.width, fixed.x - origin.x);
    const dy = offset(span.y, span.height, area.y, area.height, fixed.y - origin.y);
    for (const [id, p] of row) {
      const level = tree.get(id)!;
      overview.set(id, mapStyle === 'tree'
        ? { x: p.x + dx, y: level.y }
        : { x: level.x, y: p.y + dy });
    }
    return overview;
  }), [allNodes, measured, mapStyle, top, fullView, revealId, preview?.source.id]);
  const arranged = useMemo(() => arrangeForest(trees, size, 24), [trees]);
  const preferredPositions = useMemo(() => {
    const result = new Map(arranged);
    if (mapStyle !== 'bubble') return result;
    const center = (id: string) => {
      const p = result.get(id)!, s = size.get(id)!;
      return { x: p.x + s.width / 2, y: p.y + s.height / 2 };
    };
    for (const [id, angle] of Object.entries(angles)) {
      const parent = nodes.find(n => n.id === id)?.parentId;
      if (!parent || !result.has(parent)) continue;
      const movingIds = branch(id);
      const moving: Box[] = [], fixed: Box[] = [];
      for (const [key, p] of result) (movingIds.has(key) ? moving : fixed).push({ ...p, ...size.get(key)! });
      const offset = orbitOffset(center(parent), center(id), angle, moving, fixed);
      for (const key of movingIds) {
        const p = result.get(key);
        if (p) result.set(key, { x: p.x + offset.x, y: p.y + offset.y });
      }
    }
    return result;
  }, [arranged, angles]);
  // Cache routing in layout coordinates. Dragging a root translates its paths
  // and cards together without waiting for handle measurements from React Flow.
  const { routes, basePositions } = useMemo(() => {
    const basePositions = new Map(preferredPositions);
    const boxes = new Map(nodes.map(n => [n.id, { ...basePositions.get(n.id)!, ...size.get(n.id)! }]));
    const groups = trees.map((tree, i) => ({ root: visibleRoots[i].id, fallback: false, ids: new Set(tree.keys()), paths: [] as Position[][] }));
    const groupOf = new Map(groups.flatMap(group => Array.from(group.ids, id => [id, group] as const)));
    const routes = edges.map(edge => {
      const a = boxes.get(edge.source)!, b = boxes.get(edge.target)!;
      const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
      const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      if (mapStyle !== 'bubble') {
        return { edge, points: branchSteps(a, b, mapStyle, compact && !rootIds.has(edge.source)) };
      }
      const group = groupOf.get(edge.source)!;
      const obstacles = Array.from(group.ids).filter(id => id !== edge.source && id !== edge.target).map(id => boxes.get(id)!);
      const points = group.fallback ? [] : routeEdge([start, end], obstacles, group.paths);
      if (!points.length) group.fallback = true;
      group.paths.push(points);
      return { edge, points };
    });
    for (const group of groups.filter(g => g.fallback)) {
      const fallback = sectorLayout(group.root, id => kidsOf(id).map(n => n.id), size, mapStyle);
      const anchor = basePositions.get(group.root)!, origin = fallback.get(group.root)!;
      for (const [id, p] of fallback) basePositions.set(id, { x: anchor.x+p.x-origin.x, y: anchor.y+p.y-origin.y });
      for (const route of routes.filter(r => group.ids.has(r.edge.source))) {
        route.points = [route.edge.source, route.edge.target].map(id => {
          const p = basePositions.get(id)!, s = size.get(id)!;
          return { x: p.x+s.width/2, y: p.y+s.height/2 };
        });
      }
    }
    return { routes, basePositions };
  }, [preferredPositions, allEdges]);
  const footprints = useMemo(() => trees.map(tree => hull([
    ...Array.from(tree.keys()).flatMap(id => corners({ ...basePositions.get(id)!, ...size.get(id)! }, 6)),
    ...routes.filter(r => tree.has(r.edge.source)).flatMap(r => r.points.flatMap(p => corners({ ...p, width: 0, height: 0 }, 6))),
  ])), [routes]);
  const positions = new Map(Array.from(basePositions, ([id, p]) => [id, { ...p }]));
  const locationKey = (id: string) => JSON.stringify([mapStyle, fullView, id]);
  if (!focusId) {
    const fixed: Position[][] = [];
    const groups = visibleRoots.map((root, i) => ({ root, tree: trees[i], footprint: footprints[i] }));
    groups.sort((a, b) => Number(a.root.id === movingTree) - Number(b.root.id === movingTree));
    for (const { root, tree, footprint } of groups) {
      const preferred = rootLocations[locationKey(root.id)], base = positions.get(root.id)!;
      const wanted = preferred ? { x: preferred.x - base.x, y: preferred.y - base.y } : { x: 0, y: 0 };
      const offset = clearOffset(footprint, wanted, fixed);
      fixed.push(footprint.map(p => ({ x: p.x + offset.x, y: p.y + offset.y })));
      for (const id of tree.keys()) {
        const p = positions.get(id)!;
        p.x += offset.x;
        p.y += offset.y;
      }
    }
  }

  // Keep the selected topic under the camera when its subtree gets its own layout.
  const anchoredId = focusId || revealId;
  const anchor = focusId ? anchors.current.get(focusId) : peek?.anchor;
  if (anchor && anchoredId) {
    const root = positions.get(anchoredId)!;
    const dimensions = size.get(anchoredId)!;
    const dx = anchor.x - root.x - dimensions.width / 2;
    const dy = anchor.y - root.y - dimensions.height / 2;
    for (const point of positions.values()) { point.x += dx; point.y += dy; }
  }

  function fadePreview() {
    if (prefersReducedMotion() || !revealId) return;
    setLeaving({
      nodes: flowNodes.filter(n => n.className.includes('hover-detail')).map(n => ({
        ...n, className: n.className + ' branch-leaving', draggable: false, focusable: false,
      })),
      edges: drawnEdges.filter(e => e.source === revealId).map(e => ({ ...e, className: 'branch-leaving' })),
    });
  }

  function previewTopic(id: string | null) {
    if (fullView || top || editMode || dragSource.current || deletingId) return;
    const node = nodes.find(n => n.id === id);
    if (!node?.parentId || !rootIds.has(node.parentId) || node.id === revealId || !hasKids(node.id)) return;
    if (peek) fadePreview();
    const p = positions.get(node.id)!, dim = size.get(node.id)!;
    setPeek({ id: node.id, anchor: { x: p.x + dim.width / 2, y: p.y + dim.height / 2 } });
  }
  function revealClass(parent: string | null) {
    return parent === revealId ? 'hover-detail ' : '';
  }

  // Sibling routes share a trunk. Each turn is an anchor for all waves passing it.
  const junctions = useMemo(() => {
    const turns = new Map<string, Position[]>();
    if (mapStyle === 'bubble') return turns;
    for (const { edge, points } of routes) {
      const [ , a, b] = points;
      if (!turns.has(edge.source)) turns.set(edge.source, []);
      turns.get(edge.source)!.push({ x: b.x - a.x, y: b.y - a.y });
    }
    return turns;
  }, [routes, mapStyle]);
  const glide = mapStyle === 'bubble' && !top && !fullView && !snapshot && !editMode && !dragSource.current &&
    (!!revealId || !!leaving?.nodes.some(n => n.className?.includes('hover-detail')));
  const drawnEdges = routes.map(({ edge, points }) => {
    const base = basePositions.get(edge.source)!, pos = positions.get(edge.source)!;
    if (mapStyle !== 'bubble' && dragPos && (edge.source === dragPos.id || edge.target === dragPos.id)) {
      const box = (id: string) => ({ ...(id === dragPos.id ? dragPos : positions.get(id)!), ...size.get(id)! });
      const steps = branchSteps(box(edge.source), box(edge.target), mapStyle, compact && !rootIds.has(edge.source));
      return { ...edge, type: 'routed', data: { path: steps.map((p,i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ') } };
    }
    const routed = points.map((p, i) => {
      const endpoint = i === 0 ? edge.source : i === points.length - 1 ? edge.target : null;
      const origin = endpoint && basePositions.get(endpoint);
      const dx = origin && dragPos?.id === endpoint ? dragPos.x - origin.x : pos.x - base.x;
      const dy = origin && dragPos?.id === endpoint ? dragPos.y - origin.y : pos.y - base.y;
      return { x: p.x + dx, y: p.y + dy };
    });
    const path = routed.map((p,i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
    const turns = junctions.get(edge.source);
    return { ...edge, type: 'routed', className: snapshot || (focusId && leaving) ? 'branch-arriving' : revealClass(edge.source),
      data: { path, points: routed, turns, glide, sourceSize: size.get(edge.source), targetSize: size.get(edge.target) } };
  });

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
    const canvas = frame.current?.querySelector('.map-canvas');
    if (!editMode || !onEdit || !pointer || !canvas || !start || !instance) return null;
    const rect = canvas.getBoundingClientRect();
    if (pointer.clientX < rect.left || pointer.clientX > rect.right || pointer.clientY < rect.top || pointer.clientY > rect.bottom) {
      // A release over a floating tool must not detach the dragged branch.
      const hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
      if (!canvas.closest('.live-shell') || !hit || !canvas.contains(hit) || !hit.closest('.react-flow__pane, .react-flow__node')) return null;
    }
    const distance = Math.hypot(pointer.clientX - start.x, pointer.clientY - start.y);
    if (cancelled.current || (!preview && distance < MIN_EDIT_DRAG_PX)) return null;
    const point = instance.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY });
    if (preview) {
      const target = nodes.find(n => {
        const p = positions.get(n.id)!, box = size.get(n.id)!;
        return point.x >= p.x && point.x <= p.x + box.width && point.y >= p.y && point.y <= p.y + box.height;
      });
      return target ? { kind: 'nest', target: target.id } : null;
    }
    const dragged = nodes.find(n => n.id === node.id);
    if (!dragged) return null;
    const boxes = nodes.map(n => ({ id: n.id, parent: n.parentId, ...positions.get(n.id)!, ...size.get(n.id)! }));
    // A root moves its entire visible tree. Only stationary cards in other
    // trees are destinations, even when the pointer is over the moving branch.
    const movingBranch = rootIds.has(dragged.id) ? trees.find(tree => tree.has(dragged.id)) : undefined;
    const hit = boxes.find(box => box.id !== dragged.id && !movingBranch?.has(box.id) && point.x >= box.x && point.x <= box.x + box.width
      && point.y >= box.y && point.y <= box.y + box.height);
    if (rootIds.has(dragged.id)) return hit ? { kind: 'nest', target: hit.id } : null;
    const depth = (id: string) => {
      let level = 0;
      for (let n = allNodes.find(n => n.id === id); n?.parentId; n = allNodes.find(p => p.id === n!.parentId)) level++;
      return level;
    };
    const level = depth(dragged.id);
    const row = boxes.filter(box => depth(box.id) === level);
    // Walk in visual tree order, including the gap between two parents' children.
    const order: string[] = [];
    const visit = (id: string) => { order.push(id); kidsOf(id).forEach(child => visit(child.id)); };
    visibleRoots.forEach(root => visit(root.id));
    row.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const slot = nearestSlot(row, dragged.id, point, instance.getZoom());
    if (slot && (!hit || hit.id === slot.target || hit.id === slot.adjacent)) return { kind: 'insert', slot };
    if (hit) return { kind: 'nest', target: hit.id };
    const original = boxes.find(box => box.id === dragged.id)!;
    const gapX = Math.max(original.x - point.x, point.x - original.x - original.width, 0);
    const gapY = Math.max(original.y - point.y, point.y - original.y - original.height, 0);
    const group = trees.findIndex(tree => tree.has(dragged.id));
    if (group >= 0) {
      const origin = basePositions.get(dragged.id)!, placed = positions.get(dragged.id)!;
      const local = { x: point.x - placed.x + origin.x, y: point.y - placed.y + origin.y };
      const polygon = footprints[group];
      if (polygon.every((a, i) => {
        const b = polygon[(i + 1) % polygon.length];
        return (b.x-a.x)*(local.y-a.y) >= (b.y-a.y)*(local.x-a.x);
      })) return null;
    }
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
      if (preview || cancelled.current || change.type !== 'position' || !change.position) continue;
      if (rootIds.has(change.id) && !focusId) {
        setMovingTree(change.id);
        const location = change.position;
        const fixedRoots = Object.fromEntries(visibleRoots.filter(n => n.id !== change.id)
          .map(n => [locationKey(n.id), positions.get(n.id)!]));
        setRootLocations(current => ({ ...current, ...fixedRoots, [locationKey(change.id)]: location }));
      } else if (editMode && change.dragging) {
        setDragPos({ id: change.id, ...change.position });
      }
    }
  }

  // Move a box inside another and say where it went (it may now be hidden inside that box).
  function moveInto(id: string, newParentId: string | null) {
    const moved = allNodes.find(n => n.id === id);
    const parent = allNodes.find(n => n.id === newParentId);
    if (!moved || moved.parentId === newParentId) return false;
    if (tryEdit(state => moveNode(state, id, newParentId), id)) {
      let destinationRoot = parent;
      while (destinationRoot?.parentId) destinationRoot = allNodes.find(n => n.id === destinationRoot!.parentId);
      setMovingTree(destinationRoot?.id ?? id);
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
      return true;
    }
    return false;
  }

  function handleNodeDragStart(event: MouseEvent | TouchEvent, node: Node) {
    camera.current?.interrupt();
    cancelNavigation();
    window.clearTimeout(holdTimer.current);
    if (onEdit && editingId === node.id) setEditMode(true);
    cancelled.current = false;
    dragSource.current = node;
    history.start();
    initialLocations.current = rootLocations;
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!editMode && mapStyle === 'bubble' && dragStart.current && flow.current) {
      // Keep the hovered card under the pointer until a drag actually starts.
      if (node.id === revealId) setPeek(null);
      const start = flow.current.screenToFlowPosition(dragStart.current), p = positions.get(node.id)!, ns = size.get(node.id)!;
      orbitGrab.current = { x: p.x + ns.width / 2 - start.x, y: p.y + ns.height / 2 - start.y };
    }

    if (!dragStart.current && pointer) dragStart.current = { x: pointer.clientX, y: pointer.clientY };
  }

  function orbitAt(event: MouseEvent | TouchEvent, node: Node) {
    const grab = orbitGrab.current;
    if (!grab || !flow.current) return;
    const parent = nodes.find(n => n.id === node.id)?.parentId;
    if (!parent || !positions.has(parent)) return;
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!pointer) return;
    const world = flow.current.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY });
    const p = positions.get(parent)!, ps = size.get(parent)!;
    const angle = Math.atan2(world.y + grab.y - p.y - ps.height / 2, world.x + grab.x - p.x - ps.width / 2);
    setAngles(current => ({ ...current, [node.id]: angle }));
  }

  function handleNodeDrag(event: MouseEvent | TouchEvent, node: Node) {
    if (cancelled.current) return;
    orbitAt(event, node);
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (point) dragPointer.current = { x: point.clientX, y: point.clientY };
    const next = dropAt(event, node);
    // A move across empty space doesn't change React state. Keep the label following the pointer.
    if (preview && !next && !drop) positionPointerLabel();
    setDrop(next);
  }

  function positionPointerLabel() {
    const chip = pointerLabel.current, point = dragPointer.current;
    if (!chip || !point || (!hoverTarget && !preview)) return;
    const target = frame.current?.querySelector('.drop-target')?.getBoundingClientRect();
    const above = (target?.top ?? point.y) - chip.offsetHeight - 14;
    chip.style.left = Math.max(4, Math.min(point.x + 14, innerWidth - chip.offsetWidth - 4)) + 'px';
    chip.style.top = (above >= 4 ? above : (target?.bottom ?? point.y) + 14) + 'px';
  }
  useLayoutEffect(positionPointerLabel);

  function handleNodeDragStop(event: MouseEvent | TouchEvent, node: Node) {
    if (!cancelled.current && rootIds.has(node.id) && !focusId) {
      const settled = positions.get(node.id)!;
      setRootLocations(current => ({ ...current, [locationKey(node.id)]: settled }));
    }
    const moved = !cancelled.current && !preview && (rootIds.has(node.id) || !!orbitGrab.current);
    orbitAt(event, node);
    orbitGrab.current = null;
    const result = dropAt(event, node);
    dragSource.current = null;
    if (preview) {
      if (result?.kind === 'nest' && moveInto(node.id, result.target)) {
        focusHistory.current.push(null);
        setFocusId(preview.target);
      }
      setPreview(null);
    } else if (result?.kind === 'insert') {
      const parent = allNodes.find(n => n.id === result.slot.target)!.parentId;
      if (tryEdit(state => placeBeside(moveNode(state, node.id, parent), node.id, result.slot.target, result.slot.after), node.id)) {
        setAngles(current => { const next = { ...current }; delete next[node.id]; return next; });
      }
    } else if (result) {
      moveInto(node.id, result.kind === 'nest' ? result.target : null);
    }
    history.finish(moved && !result);
    if (peek) setPeek(null);
    setHeld(null);

    dragStart.current = null;
    setDragPos(null);
    setDrop(null);
  }

  function openEditor(node: MeetingNode) {
    selectEdit(node.id);
    setEditingId(node.id);
    setOpenedNode(node);
    setDraft({ label: node.label, summary: node.summary });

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
  const editingNode = onEdit ? allNodes.find(node => node.id === editingId) : null;
  const editorId = editingNode?.id;
  useLayoutEffect(() => {
    onEditorChange?.(editorId);
    return () => onEditorChange?.(undefined);
  }, [editorId, onEditorChange]);
  useLiveCanvas(frame);
  useLiveEditorPosition(frame, editorId);
  const changedElsewhere = editingNode && openedNode && (editingNode.label !== openedNode.label ||
    editingNode.summary !== openedNode.summary || editingNode.parentId !== openedNode.parentId);
  const canDelete = !!(onEdit && selectedEdit && visibleIds.has(selectedEdit) && !held && !dragPos);
  const deleting = onEdit && allNodes.find(n => n.id === deletingId);
  const changedBranch = deleting && confirmation?.signature !==
    deletionScope({ nodes: allNodes, edges: allEdges, actionItems }, deleting.id).signature;
  useLayoutEffect(() => {
    const map = frame.current;
    if (!map || !canDelete) return;
    function requestDelete() {
      if (selectedEdit) askToDelete(selectedEdit);
    }
    map.addEventListener('request-topic-delete', requestDelete);
    return () => map.removeEventListener('request-topic-delete', requestDelete);
  }, [canDelete, selectedEdit, allNodes, allEdges, actionItems]);
  useLayoutEffect(() => {
    if (deleting && !deletion.current?.open) deletion.current?.showModal();
    if (!deleting) {
      if (deletion.current?.open) deletion.current.close();
      setConfirmation(null);
    }
  }, [deleting]);

  function previousCaption(id: string) {
    const copy = frame.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] .topic-copy`);
    return copy ? captionPosition(copy) : undefined;
  }

  const flowNodes = nodes.map(node => {
    const level = getLevel(node, rootIds);
    const isFocus = node.id === focusId;   // the main point you zoomed into

    // Zoomed-in main point shows its summary under the title. Everything else: just the label.
    const more = level === 'detail' && !isFocus ? hiddenKidCount(node.id) : 0;
    const copy = isFocus
      ? <><div className="node-title">{node.label}</div><div className="node-summary">{node.summary}</div></>
      : level === 'detail'
        // detail pill: title + its FULL summary (+ "N more ›" if it has sub-details to click into)
        ? <>
            <div className="detail-title">{node.label}</div>
            <div className="detail-summary">{node.summary}</div>
            {more > 0 && <div className="more-count">{more} more ›</div>}
          </>
        : <div>{node.label}</div>;
    const label = <TopicCopy from={node.id === (snapshot ? pivot : focusId) ? leaving?.caption : undefined}>{copy}</TopicCopy>;

    // Dot only on main points (not while you're zoomed into it).
    const hasUnread = level === 'point' && !isFocus && unread.has(node.id);
    const clickable = !isFocus && hasKids(node.id);

    const dragging = dragPos?.id === node.id;
    const lineSides = sidesFor(node);
    const returning = node.id === pivot ? leaving?.nodes.find(n => n.id === pivot) : undefined;
    const returningSize = returning?.measured;
    const target = positions.get(node.id)!;
    const dimensions = size.get(node.id)!;

    return {
      id: node.id,
      position: dragging ? { x: dragPos.x, y: dragPos.y } : (positions.get(node.id) ?? { x: 0, y: 0 }),
      measured: measured[node.id],   // size React Flow measured (see handleNodesChange)
      style: { width: dimensions.width, ...(returning && returningSize?.width && returningSize.height ? {
        '--from-width': returningSize.width / dimensions.width,
        '--from-height': returningSize.height / dimensions.height,
        '--from-x': (returning.position.x - target.x + (returningSize.width - dimensions.width) / 2) + 'px',
        '--from-y': (returning.position.y - target.y + (returningSize.height - dimensions.height) / 2) + 'px',
      } : isFocus && leaving && !snapshot && fromSize.current ? {
        '--from-width': fromSize.current.width / size.get(node.id)!.width,
        '--from-height': fromSize.current.height / size.get(node.id)!.height,
      } : {}) },
      initialWidth: size.get(node.id)!.width,
      data: { label: hoverTarget === node.id ? <>
        {label}
        <svg className="branch-countdown" aria-hidden="true">
          <rect width="100%" height="100%" rx={level === 'main' ? 6 : 16} pathLength="1" vectorEffect="non-scaling-stroke" />
        </svg>
      </> : label },
      className: (snapshot ? (returning ? 'branch-focus ' : 'branch-arriving ')
        : focusId && isFocus && leaving ? 'branch-focus ' : focusId && leaving && !isFocus ? 'branch-arriving ' : revealClass(node.parentId))
        + (failed?.id === node.id ? 'edit-failed failure-' + failed.sequence % 2 + ' ' : '') + `shape-${level}${isFocus ? ' is-focus' : ''}${hasUnread ? ' has-unread' : ''}${clickable && level === 'detail' ? ' has-kids' : ''}`
        + `${drop?.kind === 'nest' && node.id === drop.target ? ' drop-target' : ''}${node.id === selectedEdit ? ' edit-selected' : ''}`,   // <- picks the shape
      selected: node.id === selectedNodeId,                         // Micah: highlight the box shown in the details panel
      draggable: rootIds.has(node.id) ? !focusId : (!!onEdit && node.id !== focusId) || (mapStyle === 'bubble' && node.id !== focusId),
      ariaLabel: node.label + (hasUnread ? ', has new updates' : '') + ', importance ' + node.importance + ' out of 5.'
        + (editMode ? (clickable && !fullView ? ' Click to open branch. Double-click to edit.' : ' Click to highlight. Double-click to edit.') :
          (clickable ? ' Select to open.' : '') + (onEdit ? ' Double-click to edit.' : '')),
      sourcePosition: lineSides.source as FlowPosition,
      targetPosition: lineSides.target as FlowPosition,
    };
  });

  // React Flow ends a drag if the source is removed from its node lookup.
  // Keep it mounted, outside hit testing, while the branch is being previewed.
  const previewSource: Node | null = preview ? {
    ...preview.source, className: 'drag-preview-source', focusable: false,
    style: { ...preview.source.style, opacity: 0, pointerEvents: 'none' },
  } : null;

  useLayoutEffect(() => {
    if (!leaving) return;
    const flight = focusId || leaving.snapshot;
    let timer: number;
    // React Flow can mount the new cards after the camera is scheduled.
    // Use the first paint for both animation clocks, including on a busy tab.
    const raf = requestAnimationFrame(() => {
      if (flight) {
        const start = document.timeline.currentTime;
        for (const animation of frame.current?.getAnimations({ subtree: true }) ?? []) {
          if (animation.id === 'branch-title' || (animation instanceof CSSAnimation &&
            ['branch-depart', 'branch-crossfade', 'expand-topic', 'topic-size'].includes(animation.animationName))) {
            animation.startTime = start;
          }
        }
      }
      timer = window.setTimeout(() => setLeaving(null), flight ? BRANCH_MS : 240);
    });
    return () => { cancelAnimationFrame(raf); window.clearTimeout(timer); };
  }, [leaving, focusId]);

  // Keep the target still until a second press can claim the click for editing.
  const pendingExplore = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pendingExplore.current), [allNodes, focusId, editMode, mapStyle, showAll]);
  useEffect(() => {
    function cancelPending(event: Event) {
      if (event.target instanceof Element && event.target.closest('.map-controls, .react-flow__controls'))
        window.clearTimeout(pendingExplore.current);
    }
    document.addEventListener('click', cancelPending, true);
    return () => document.removeEventListener('click', cancelPending, true);
  }, []);

  function cancelNavigation() {
    window.clearTimeout(pendingExplore.current);
    setLeaving(null);
  }

  function handleNodeClick(_event: React.MouseEvent, node: Node) {
    // A leaf click selects without interrupting an in-progress camera flight.
    window.clearTimeout(pendingExplore.current);
    if (suppressClick.current && _event.detail > 0) { suppressClick.current = false; return; }
    if (onEdit) selectEdit(node.id);
    if (editMode) {
      setEditingId(null);
      if (fullView || node.id === focusId || !hasKids(node.id)) return;
      pendingExplore.current = window.setTimeout(explore, 350);
      return;
    }
    if (onEdit && _event.detail > 0) pendingExplore.current = window.setTimeout(explore, 260);
    else explore();

    function explore() {
      // A delayed click can outlive a preview when the pointer changes branch.
      const current = flow.current?.getNode(node.id);
      if (!current || current.className?.includes('branch-leaving')) return;
      setEditingId(null);
      onSelectNode?.(node.id);
      markRead([node.id]);
      if (node.id === focusId || !hasKids(node.id)) return;
      const instance = flow.current;
      if (instance) {
        const bounds = instance.getNodesBounds([node.id]);
        fromSize.current = { width: bounds.width, height: bounds.height };
        anchors.current.set(node.id, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
        if (!prefersReducedMotion()) {
          const keep = branch(node.id);
          setLeaving({
            caption: previousCaption(node.id),
            nodes: flowNodes.filter(n => !keep.has(n.id)).map(n => ({
              ...n, className: n.className.replace(/branch-(focus|arriving)/g, '') + ' branch-leaving zoom-outgoing', draggable: false, focusable: false,
            })),
            edges: drawnEdges.filter(e => !keep.has(e.source) || !keep.has(e.target)).map(e => ({ ...e, className: 'branch-leaving zoom-outgoing' })),
          });
        }
      }
      focusHistory.current.push(focusId);
      setPeek(null);
      setShowAll(false);
      setFocusId(node.id);
    }
  }

  function handleDoubleClick(_event: React.MouseEvent, node: Node) {
    if (!onEdit) return;
    cancelNavigation();
    if (peek && node.id === revealId) setPeek(null);
    const target = allNodes.find(item => item.id === node.id);
    if (target) openEditor(target);
  }

  // A child can exist in both layouts at different positions. Keep its old
  // appearance outside React Flow's live node lookup until the camera settles.
  function fadeToOverview(pivot?: string) {
    if (prefersReducedMotion()) return;
    setLeaving({ nodes: flowNodes, edges: drawnEdges, snapshot: { fullView, pivot },
      caption: pivot ? previousCaption(pivot) : undefined });
  }

  // Return to the branch or overview from which this topic was opened.
  function goUp() {
    cancelNavigation();
    if (!focusId) return;
    fadeToOverview(focusId);
    markRead([focusId]);
    setFocusId(focusHistory.current.pop() ?? null);
  }

  function dismissPreview() {
    if (!peek) return;
    cancelNavigation();
    fadePreview();
    setPeek(null);
    selectEdit(null);
  }
  useEffect(() => {
    const map = frame.current;
    if (!peek || editingId) return;
    map?.addEventListener('dismiss-preview', dismissPreview);
    return () => map?.removeEventListener('dismiss-preview', dismissPreview);
  });

  // Click empty space -> up one level (does nothing in the big picture / Show all).
  // Also clear the edit selection and close any open editor.
  function handlePaneClick() {
    cancelNavigation();
    selectEdit(null);
    setEditingId(null);
    if (peek) dismissPreview();
    else goUp();
  }

  function toggleEditMode() {
    cancelNavigation();
    if (peek) setPeek(null);
    selectEdit(null);
    setEditMode(!editMode);
    setHeld(null);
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

  const renderControls = (controls: React.ReactNode) => toolbar && !fullscreen
    ? createPortal(controls, toolbar)
    : <div className="map-controls">{controls}</div>;

  const fitNodes = nodes.filter(n => !n.parentId || n.parentId !== revealId);
  const fitBounds = bounds(fitNodes.map(n => ({ ...positions.get(n.id)!, ...size.get(n.id)! })));
  // Reserve space on first fit for branches wider than the entire overview.
  // Keep a stationary pointer over the parent when its children appear.
  if (!top && !fullView && mapStyle !== 'bubble') {
    const counts = new Map<string, number>();
    for (const {parentId} of allNodes) {
      if (parentId && !rootIds.has(parentId)) counts.set(parentId, (counts.get(parentId) ?? 0) + 1);
    }
    const widest = Math.max(0, ...fitNodes.map(n => counts.get(n.id) ?? 0));
    if (widest && mapStyle === 'linear') fitBounds.width += LINEAR_GAP_X + BOX_WIDTH.detail * .75;
    if (widest && mapStyle === 'tree') {
      const extra = Math.max(0, (widest - 1) * TREE_COLUMN + BOX_WIDTH.detail * .75 - fitBounds.width);
      fitBounds.x -= extra / 2;
      fitBounds.width += extra;
    }
  }

  // Show all on/off. Turning it on from a zoomed-in point goes back out first.
  function toggleShowAll() {
    cancelNavigation();
    fadeToOverview();
    setPeek(null);
    if (focusId) markRead([focusId]);
    setFocusId(null);
    focusHistory.current = [];
    setShowAll(current => !current);
  }

  return (
    <div
      className={`mindmap mindmap-${mapStyle}${compact ? ' mindmap-outline' : ''}${editMode ? ' editing' : ''}`}
      data-preview-open={!!revealId && !editingId || undefined}
      data-preview-motion={glide || undefined}
      style={{ '--branch-duration': BRANCH_MS + 'ms' } as React.CSSProperties}
      data-can-delete={canDelete || undefined} data-show-all={!!fullView} ref={frame}
      onPointerDownCapture={event => {
        if ((event.target as Element).matches('.react-flow__pane')) camera.current?.interrupt();
        window.clearTimeout(pendingExplore.current);
        window.clearTimeout(holdTimer.current);
        suppressClick.current = false;
        const id = (event.target as Element).closest('.react-flow__node')?.getAttribute('data-id');
        if (id && id !== focusId && onEdit && !editMode && event.button === 0 && event.isPrimary) {
          holdTimer.current = window.setTimeout(() => {
            suppressClick.current = true;
            setHeld(id);
            selectEdit(id);
          }, 450);
        }
        dragStart.current = { x: event.clientX, y: event.clientY };
      }}
      onContextMenu={event => { if (held) event.preventDefault(); }}
      /* size, border and colors come from mindmap.css (theme-aware) */
    >
      <dialog ref={deletion} className="delete-topic-dialog" aria-labelledby="delete-topic-question"
        onClose={() => setConfirmation(null)}>
        {deleting && confirmation && <>
          <h2 id="delete-topic-question">Delete “{deleting.label}”{confirmation.descendants > 0 &&
            ' and ' + confirmation.descendants + ' topic' + (confirmation.descendants === 1 ? '' : 's') + ' inside it'}?</h2>
          {changedBranch ? <p role="alert">This branch changed. Cancel and review it again before deleting.</p>
            : confirmation.tasks > 0 && <p>Deleting the last tree also removes {confirmation.tasks} generated action {confirmation.tasks === 1 ? 'item' : 'items'}. Manually added items stay.</p>}
          <div className="edit-actions">
            <button type="button" autoFocus aria-description="Keep this topic and return to the map."
              onClick={() => setConfirmation(null)}>Cancel</button>
            <button type="button" disabled={!!changedBranch} className="edit-delete" aria-description="Remove this topic and its descendants."
              onClick={() => {
                if (tryEdit(state => deleteNode(state, deleting.id, confirmation.signature), deleting.id)) {
                  setEditingId(null);
                  selectEdit(null);
                }
                setConfirmation(null);
              }}>Yes, delete</button>
          </div>
        </>}
      </dialog>
      <MeasureScene scene={flowNodes} frame={frame} onMeasure={setMeasured}
        signature={JSON.stringify([mapStyle, fullView, focusId, nodes.map(n => [n.id, n.parentId, n.label, n.summary])])}/>
      {renderControls(<>
        <div className="style-switch" role="group" aria-label="Map style">
          {(['tree', 'linear', 'bubble'] as const).map(name => (
            <button
              key={name}
              type="button"
              data-shortcut={name}
              aria-description={layoutDescriptions[name]}
              aria-pressed={mapStyle === name}
              onClick={() => { cancelNavigation(); setPeek(null); setMapStyle(name); }}
            >
              <MapAction icon={name} label={name[0].toUpperCase() + name.slice(1)}/>
            </button>
          ))}
        </div>
        {moveConfirmed && destination && allNodes.some(n => n.id === destination) && (
          <button type="button" aria-description="Open the destination branch to see the moved topic." onClick={() => {
            cancelNavigation();
            focusHistory.current.push(focusId);
            setFocusId(destination);
            setDestination(null);
          }}><MapAction icon="locate" label="Show destination"/></button>
        )}
        {history.buttons(!!editingNode && (draft.label !== editingNode.label || draft.summary !== editingNode.summary))}
        {document.fullscreenEnabled && <button type="button" aria-description="Toggle a full-screen view of this map." aria-pressed={fullscreen} onClick={async () => {
          try {
            if (fullscreen) await document.exitFullscreen();
            else await frame.current?.requestFullscreen();
          } catch { setEditMessage('Fullscreen is unavailable in this browser.'); }
        }}><MapAction icon={fullscreen ? "restore" : "fullscreen"} label={fullscreen ? "Exit fullscreen" : "Fullscreen"}/></button>}
        {onEdit && <button type="button" className="show-all-toggle" aria-description="Create a separate tree with a new root topic." onClick={() => {
          const label = window.prompt('Name the new tree');
          if (label?.trim()) tryEdit(state => addNode(state, null, { label }));
        }}><MapAction icon="newTree" label="New tree"/></button>}
        {onEdit && (
          <button
            type="button"
            className="show-all-toggle"
            aria-description={editMode && onEditingChange ? 'Resume map updates. Recording continues while editing.' + (pendingCount ? ' Updates waiting.' : '') : editMode ? 'Return to exploring the map.' : 'Drag topics to rearrange the map. Double-click to edit in either mode.'}
            aria-pressed={editMode}
            data-shortcut="edit" onClick={toggleEditMode}
          >
            <MapAction icon={editMode ? "done" : "edit"} label={editMode ? "Done editing" : "Edit"}/>
          </button>
        )}
        <button
          type="button"
          className="show-all-toggle"
          aria-description={fullView ? 'Return to the overview of roots and main topics.' : 'Expand every branch to show all topics and details.'}
          aria-pressed={fullView}
          data-shortcut="all" onClick={toggleShowAll}
        >
          <MapAction icon={fullView ? "collapse" : "expand"} label={fullView ? "Big picture" : "Show all"}/>
        </button>
      </>)}

      <div className="map-canvas" data-hovering={!!hoverTarget}>
        <div ref={pointerLabel} className="dragged-topic-label" aria-hidden="true" hidden={!preview && !hoverTarget}>
          {(hoverTarget || preview) && allNodes.find(n => n.id === dragSource.current?.id)?.label}
        </div>
        <ReactFlow<Node>
          ariaLabelConfig={{ 'controls.fitView.ariaLabel': 'Fit map', 'controls.zoomIn.ariaLabel': 'Zoom in', 'controls.zoomOut.ariaLabel': 'Zoom out' }}
          zoomOnDoubleClick={false}
          onNodeDoubleClick={handleDoubleClick}
          nodes={previewSource ? [...flowNodes, previewSource] : leaving && !snapshot ? [...flowNodes, ...leaving.nodes.filter(n => !visibleIds.has(n.id))] : flowNodes}
          edgeTypes={edgeTypes}
          edges={leaving && !snapshot ? [...drawnEdges, ...leaving.edges.filter(e => !visibleIds.has(e.source) || !visibleIds.has(e.target))] : drawnEdges}
          nodesDraggable
          autoPanOnNodeDrag={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          onMove={event => { if (event) camera.current?.interrupt(); }}
          autoPanOnNodeFocus={false}
          fitViewOptions={fitOptions}
          minZoom={0.1}
          maxZoom={3}
          defaultEdgeOptions={{ type: sides.edgeType }}
          onNodesChange={handleNodesChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onInit={instance => { flow.current = instance; }}
          onNodeClick={handleNodeClick}
          onPaneClick={handlePaneClick}
        >
          <MapCamera camera={camera} panelOpen={panelOpen} preview={previewTopic} reset={() => {
            setPeek(null); setFitRequest(value => value + 1);
          }} scene={JSON.stringify([mapStyle, top, fullView, fullscreen, fitRequest])}
            content={JSON.stringify(fitNodes.map(n => [n.id, n.parentId, measured[n.id]?.height]))}
            target={fitBounds} />
          {drop?.kind === 'insert' && <ViewportPortal>
            <div aria-hidden="true" className="map-insert-marker" style={{
              left: drop.slot.x, top: drop.slot.y,
              transform: `translate(-50%, -50%) rotate(${drop.slot.angle}rad) scale(${1 / (flow.current?.getZoom() ?? 1)})`,
            }}/>
          </ViewportPortal>}
          {snapshot && leaving && <ViewportPortal>
            <div key={snapshot.pivot ?? String(snapshot.fullView)} className="previous-map zoom-outgoing" data-expanded={snapshot.fullView} aria-hidden="true" inert>
              <svg width="1" height="1" overflow="visible">
                {leaving.edges.map(e => <path key={e.id} className="react-flow__edge-path" d={String(e.data?.path ?? '')}/>)}
              </svg>
              {leaving.nodes.filter(n => n.id !== pivot).map(n =>
                <div key={n.id} className={'react-flow__node react-flow__node-default branch-leaving ' + n.className}
                  style={{ ...n.style, transform: `translate(${n.position.x}px, ${n.position.y}px)` }}>
                  {n.data.label as React.ReactNode}
                </div>)}
            </div>
          </ViewportPortal>}
          <Controls showInteractive={false} fitViewOptions={fitOptions} />
        </ReactFlow>
      </div>
      {focusId && <div className="map-breadcrumb">
          <button type="button" aria-description="Return to the previous map view." data-shortcut="back" onClick={goUp}>← Back</button>
          <span className="path" title={path.join(' › ')}>{path.join(' › ')}</span>
      </div>}
        {(drop || preview || editMessage || (editNotice && moveConfirmed)) && (
            <div className="map-announcement sr-only" role={editMessage ? 'alert' : 'status'}>
              {hoverTarget ? `Release to merge now or hold to open “${allNodes.find(n => n.id === hoverTarget)?.label}” in ${seconds}s.`
                : preview && !drop ? `Dragging “${allNodes.find(n => n.id === preview.source.id)?.label}”. Drop on a topic to merge. Escape cancels.`
                : drop?.kind === 'insert' ? `Insert ${drop.slot.after ? 'after' : 'before'} “${allNodes.find(n => n.id === drop.slot.target)?.label}”.`
                : drop?.kind === 'nest' ? `Release to move inside “${allNodes.find(n => n.id === drop.target)?.label}”.`
                : drop?.kind === 'detach' ? 'Release to create an independent tree.'
                : editMessage
                ? <span className={editingNode ? undefined : "edit-error"}>{editMessage}</span>
                : editNotice && moveConfirmed
                  ? editNotice
                  : null}
            </div>
        )}
        {editingNode && (
          <div className="map-editor-scroll">
            <form
              className="edit-panel nodrag nopan nowheel"
              aria-label={'Edit ' + editingNode.label}
              onSubmit={event => {
                event.preventDefault();
                if (changedElsewhere || !onEdit) return;
                if (tryEdit(state => editNode(state, editingNode.id, draft))) {
                  if (!pinnedEdit) setEditingId(null);
                  setOpenedNode({ ...editingNode, label: draft.label.trim(), summary: draft.summary.trim() });
                }
              }}
            >
              {editMessage && <div className="edit-error">{editMessage}</div>}
              {changedElsewhere && onEdit && <div role="alert">
                This topic changed while you were editing. Copy any wording you want to keep before reloading.
                <p>{editingNode.label} — {editingNode.summary}</p>
                <button type="button" aria-description="Replace your draft with the latest saved wording for this topic." onClick={() => openEditor(editingNode)}>Reload latest topic</button>
              </div>}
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
                <div className="edit-actions">
                  <button type="submit" disabled={!!changedElsewhere || !onEdit} aria-description="Apply the edited title and summary." data-shortcut="save" className="edit-save">Save</button>
                  <button type="button" className="edit-delete" aria-description="Review which topics would be removed." onClick={() => askToDelete(editingNode.id)}>Delete</button>
                  <button type="button" data-shortcut="close" aria-description="Close this editor." onClick={() => setEditingId(null)}>Close</button>
                </div>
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

// Float beside a topic only while the editor fits in clear space. Once docked,
// keep the reservation until the editor closes so a refit cannot cause a loop.
function useLiveEditorPosition(frame: React.RefObject<HTMLDivElement | null>, id?: string) {
  useLayoutEffect(() => {
    const map = frame.current;
    const editor = map?.querySelector<HTMLElement>('.map-editor-scroll');
    const canvas = map?.querySelector<HTMLElement>('.map-canvas');
    if (!id || !map?.closest('.live-shell') || !editor || !canvas) return;
    function position() {
      if (!map || !editor || !canvas || map.dataset.editor === 'dock') return;
      if (map.clientWidth < 660) {
        delete map.dataset.editor;
        return;
      }
      map.dataset.editor = 'float';
      const area = canvas.getBoundingClientRect();
      const boxes = [...canvas.querySelectorAll<HTMLElement>('.react-flow__node, .react-flow__controls')];
      const anchor = boxes.find(node => node.dataset.id === id)?.getBoundingClientRect();
      const { width, height } = editor.getBoundingClientRect();
      if (anchor && height + 16 <= area.height) {
        const top = Math.max(area.top + 8, Math.min(area.bottom - height - 8, anchor.top + (anchor.height - height) / 2));
        for (const left of [anchor.right + 16, anchor.left - width - 16]) {
          if (left < area.left + 8 || left + width > area.right - 8) continue;
          if (boxes.some(node => {
            const rect = node.getBoundingClientRect();
            return rect.right + 6 > left && rect.left - 6 < left + width &&
              rect.bottom + 6 > top && rect.top - 6 < top + height;
          })) continue;
          const origin = map.getBoundingClientRect();
          editor.style.left = left - origin.left + 'px';
          editor.style.top = top - origin.top + 'px';
          return;
        }
      }
      map.dataset.editor = 'dock';
    }
    position();
    const resize = new ResizeObserver(position);
    resize.observe(canvas);
    resize.observe(editor);
    const observer = new MutationObserver(position);
    observer.observe(canvas, { attributes: true, attributeFilter: ['style'], subtree: true });
    return () => {
      resize.disconnect();
      observer.disconnect();
      delete map.dataset.editor;
    };
  }, [frame, id]);
}

// Keep React Flow's measured viewport in the clear space used by Fit map.
// Its pan target can extend underneath the floating UI without changing the
// world origin, zoom or drag coordinates when a panel opens.
function useLiveCanvas(frame: React.RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const map = frame.current;
    const shell = map?.closest<HTMLElement>('.live-shell');
    const canvas = map?.querySelector<HTMLElement>('.map-canvas');
    if (!map || !shell || !canvas || typeof ResizeObserver === 'undefined') return;
    const header = shell.querySelector('.live-nav');
    const update = () => {
      const area = canvas.getBoundingClientRect();
      const page = shell.getBoundingClientRect();
      const top = header?.getBoundingClientRect().bottom || page.top;
      const bleed = Math.max(0, area.top - top, page.right - area.right, page.bottom - area.bottom);
      canvas.style.setProperty('--surface-bleed', Math.ceil(bleed) + 'px');
      canvas.style.setProperty('--surface-top', Math.max(0, area.top - top) + 'px');
      canvas.style.setProperty('--surface-width', page.right - area.left + 'px');
      canvas.style.setProperty('--surface-height', Math.max(area.height, page.bottom - area.top) + 'px');
    };
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    observer.observe(shell);
    observer.observe(map);
    if (header) observer.observe(header);
    update();
    return () => observer.disconnect();
  }, [frame]);
}
