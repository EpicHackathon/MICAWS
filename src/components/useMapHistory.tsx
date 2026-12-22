import { MapAction } from './WorkspaceIcon';
import { useLayoutEffect, useReducer, useRef } from 'react';
import type { MeetingState } from '../shared/meetingSchema';
import type { MeetingEditHandler } from './meetingTypes';

type Layout = {
  roots: Record<string, { x: number; y: number }>;
  angles: Record<string, number>;
};
type Snapshot = { state: MeetingState; layout: Layout };
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

// Each meeting has its own short history. Keep view-only moves out of the
// meeting processor so undoing a drag doesn't trigger a new analysis.
export function useMapHistory(state: MeetingState, apply?: MeetingEditHandler) {
  const [, refresh] = useReducer(n => n + 1, 0);
  const history = useRef({
    current: state, layout: { roots: {}, angles: {} } as Layout,
    past: [] as Snapshot[], future: [] as Snapshot[],
    drag: null as Snapshot | null, revision: 0,
  }).current;

  // Never replay a stale snapshot over new server or transcript content.
  useLayoutEffect(() => {
    if (!same(state, history.current)) {
      history.past = [];
      history.future = [];
      history.drag = null;
      refresh();
    }
    history.current = state;
  }, [state, history]);

  function snapshot() { return { state: history.current, layout: history.layout }; }
  function remember(before: Snapshot) {
    history.past.push(before);
    if (history.past.length > 50) history.past.shift();
    history.future = [];
    refresh();
  }

  const edit: MeetingEditHandler | undefined = apply && (change => {
    const before = history.drag ?? snapshot();
    let result = history.current;
    apply(current => result = change(current));
    if (!same(before.state, result)) {
      remember(before);
      history.drag = null;
    }
    history.current = result;
  });

  function restore(from: Snapshot[], to: Snapshot[]) {
    const target = from.at(-1);
    if (!target || !apply || history.drag) return;
    const current = snapshot();
    if (!same(current.state, target.state)) {
      apply(() => target.state);
      history.current = target.state;
    }
    from.pop();
    to.push(current);
    history.layout = target.layout;
    history.revision++;
    refresh();
  }
  const { past, future } = history;
  return {
    edit, layout: history.layout, revision: history.revision,
    sync(layout: Layout) { history.layout = layout; },
    start() { history.drag = snapshot(); },
    finish(moved: boolean) {
      if (moved && history.drag) remember(history.drag);
      history.drag = null;
    },
    buttons: (dirty = false) => apply && <>
      <button type="button" data-shortcut="undo" disabled={dirty || !past.length}
        aria-description="Reverse the last topic edit, layout move or action item change."
        onClick={() => restore(past, future)}><MapAction icon="undo" label="Undo"/></button>
      <button type="button" data-shortcut="redo" disabled={dirty || !future.length}
        aria-description="Reapply the last change you undid."
        onClick={() => restore(future, past)}><MapAction icon="redo" label="Redo"/></button>
    </>,
    available: !!(past.length || future.length),
  };
}
export type MapHistory = ReturnType<typeof useMapHistory>;
