import { useLayoutEffect, useRef, type RefObject } from 'react';
import { getViewportForBounds, useReactFlow, useStore, type Viewport } from '@xyflow/react';
import { prefersReducedMotion } from '../shared/accessibility';
import type { Box } from '../shared/mapGeometry';

export type Camera = {
  interrupt: () => void;
  gesture: (event: MouseEvent | TouchEvent, view: Viewport) => void;
};
type Point = { x: number; y: number };
type Props = {
  camera: RefObject<Camera | null>;
  scene: string;
  content: string;
  target: Box;
  panelOpen: boolean;
  reset: () => void;
  reveal: (at: Point, ratio: number) => void;
  preview: (id: string | null) => void;
};

const limit = (zoom: number) => Math.max(.1, Math.min(3, zoom));
function around(view: Viewport, zoom: number, from: Point, to = from) {
  const scale = zoom / view.zoom;
  return { x: to.x - (from.x - view.x) * scale, y: to.y - (from.y - view.y) * scale, zoom };
}

// One owner for map camera motion. React Flow still controls native gestures.
export default function MapCamera({ camera, scene, content, target, panelOpen, reset, reveal, preview }: Props) {
  const marker = useRef<HTMLSpanElement>(null);
  const { getViewport, setViewport, viewportInitialized } = useReactFlow();
  const width = useStore(state => state.width);
  const height = useStore(state => state.height);
  const previous = useRef<{ scene: string; content: string; center: Point; dock: boolean } | null>(null);
  const manual = useRef(false);
  const baseline = useRef(1);
  const animation = useRef(0);
  // Rapid consecutive button presses compose against the pending destination.
  const destination = useRef<Viewport | null>(null);
  const lastZoom = useRef(1);
  const handlers = useRef({ reset, reveal, preview });
  handlers.current = { reset, reveal, preview };
  const stop = () => {
    cancelAnimationFrame(animation.current);
    destination.current = null;
  };
  const interrupt = () => { stop(); manual.current = true; };

  function move(to: Viewport, duration: number) {
    stop();
    const from = getViewport();
    if (!duration || prefersReducedMotion()) {
      void setViewport(to);
      return;
    }
    let start: number | undefined;
    destination.current = to;
    const tick = (now: number) => {
      // Measurement can refine the destination before the first paint.
      // Keep the original starting transform and clock for the entire flight.
      start ??= now;
      to = destination.current ?? to;
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      // Smooth acceleration and braking. Interpolating the whole transform
      // together keeps every world point on a straight screen-space path.
      const k = t * t * t * (10 + t * (6 * t - 15));
      if (t >= 1 || prefersReducedMotion()) {
        destination.current = null;
        void setViewport(to);
        return;
      }
      void setViewport({
        x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k,
        zoom: from.zoom + (to.zoom - from.zoom) * k,
      });
      animation.current = requestAnimationFrame(tick);
    };
    animation.current = requestAnimationFrame(tick);
  }

  useLayoutEffect(() => {
    const canvas = marker.current?.closest<HTMLElement>('.react-flow');
    if (!canvas || !viewportInitialized) return;
    function zoomed(at: Point, view: Viewport) {
      if (Math.abs(view.zoom - lastZoom.current) < .00001) return;
      lastZoom.current = view.zoom;
      handlers.current.reveal(at, view.zoom / baseline.current);
    }
    camera.current = {
      interrupt,
      gesture(event, view) {
        interrupt();
        const box = canvas!.getBoundingClientRect();
        const touches = 'touches' in event ? Array.from(event.touches) : [event];
        if (!touches.length) return;
        const x = touches.reduce((sum,t) => sum + t.clientX, 0) / touches.length - box.left;
        const y = touches.reduce((sum,t) => sum + t.clientY, 0) / touches.length - box.top;
        if (Math.abs(view.zoom - lastZoom.current) < .00001) {
          if (view.zoom > baseline.current * 1.06) handlers.current.reveal({
            x: (box.width / 2 - view.x) / view.zoom, y: (box.height / 2 - view.y) / view.zoom,
          }, view.zoom / baseline.current);
          return;
        }
        zoomed({ x: (x - view.x) / view.zoom, y: (y - view.y) / view.zoom }, view);
      },
    };
    // Intercept before the built-in button queues a second, competing fit.
    function controls(event: MouseEvent) {
      const button = (event.target as Element).closest('.react-flow__controls-button');
      if (!button) return;
      const view = destination.current ?? getViewport();
      interrupt();
      if (button.classList.contains('react-flow__controls-fitview')) {
        event.stopPropagation();
        manual.current = false;
        previous.current = null;
        handlers.current.reset();
        return;
      }
      const center = previous.current?.center;
      if (!center) return;
      const next = around(view, limit(view.zoom * (button.classList.contains('react-flow__controls-zoomin') ? 1.2 : 1 / 1.2)), center);
      event.stopPropagation();
      zoomed({ x: (center.x - view.x) / view.zoom, y: (center.y - view.y) / view.zoom }, next);
      move(next, 150);
    }
    // Allow crossing the gap between a parent and its preview without
    // collapsing the branch under the pointer.
    let exitTimer: number | undefined;
    function leave() {
      if (exitTimer !== undefined) return;
      exitTimer = window.setTimeout(() => {
        exitTimer = undefined;
        handlers.current.preview(null);
      }, 260);
    }
    function hover(event: PointerEvent) {
      if (event.buttons || event.pointerType === 'touch' || destination.current) return;
      const node = (event.target as Element).closest('.react-flow__node:not(.branch-leaving)');
      if (!node) { leave(); return; }
      window.clearTimeout(exitTimer);
      exitTimer = undefined;
      const view = getViewport();
      if (view.zoom <= baseline.current * 1.06) {
        handlers.current.preview(node.getAttribute('data-id'));
        return;
      }
      const box = canvas!.getBoundingClientRect();
      handlers.current.reveal({
        x: (event.clientX - box.left - view.x) / view.zoom,
        y: (event.clientY - box.top - view.y) / view.zoom,
      }, view.zoom / baseline.current);
    }
    canvas.addEventListener('pointermove', hover);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('click', controls, true);
    canvas.addEventListener('wheel', interrupt, { passive: true, capture: true });
    return () => {
      stop();
      camera.current = null;
      canvas.removeEventListener('pointermove', hover);
      canvas.removeEventListener('pointerleave', leave);
      window.clearTimeout(exitTimer);
      canvas.removeEventListener('click', controls, true);
      canvas.removeEventListener('wheel', interrupt, true);
    };
  }, [viewportInitialized, getViewport, setViewport, camera]);

  useLayoutEffect(() => {
    const canvas = marker.current?.closest<HTMLElement>('.react-flow');
    if (!canvas || !viewportInitialized || !width || !height) return;
    const center = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    if (!center.x || !center.y) return;
    const dock = panelOpen;
    const old = previous.current;
    const navigation = old?.scene !== scene;
    previous.current = { center, scene, content, dock };
    const view = destination.current ?? getViewport();
    if (old && !navigation && (old.center.x !== center.x || old.center.y !== center.y)) {
      // Desktop panels consume width. Phone sheets consume height. Ignore
      // height changes from the Edit hint and breadcrumb.
      const factor = center.x !== old.center.x ? center.x / old.center.x
        : dock !== old.dock ? center.y / old.center.y : 1;
      const zoom = limit(view.zoom * factor);
      baseline.current *= zoom / view.zoom;
      lastZoom.current = zoom;
      move(around(view, zoom, old.center, center), factor === 1 ? 0 : 260);
      return;
    }
    if (!navigation && (manual.current || old?.content === content)) return;
    manual.current = false;
    const fit = getViewportForBounds(target, center.x * 2, center.y * 2, .1, 1, { left: '48px', right: '5%', y: '8%' });
    baseline.current = lastZoom.current = fit.zoom;
    if (!navigation && destination.current) destination.current = fit;
    else move(fit, !old ? 0 : navigation ? 560 : 250);
  }, [scene, content, width, height, panelOpen, viewportInitialized]);
  return <span hidden ref={marker}/>;
}
