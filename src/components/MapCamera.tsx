import { useLayoutEffect, useRef, type RefObject } from 'react';
import { getViewportForBounds, useReactFlow, useStore, type Viewport } from '@xyflow/react';
import { prefersReducedMotion } from '../shared/accessibility';
import type { Box } from '../shared/mapGeometry';

export const BRANCH_MS = 560;
export type Camera = {
  interrupt: () => void;
};
type Point = { x: number; y: number };
type Props = {
  camera: RefObject<Camera | null>;
  scene: string;
  content: string;
  target: Box;
  panelOpen: boolean;
  reset: () => void;
  preview: (id: string | null) => void;
};

const limit = (zoom: number) => Math.max(.1, Math.min(3, zoom));
const transform = (view: Viewport) => `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
function around(view: Viewport, zoom: number, from: Point, to = from) {
  const scale = zoom / view.zoom;
  return { x: to.x - (from.x - view.x) * scale, y: to.y - (from.y - view.y) * scale, zoom };
}

// One owner for map camera motion. React Flow still controls native gestures.
export default function MapCamera({ camera, scene, content, target, panelOpen, reset, preview }: Props) {
  const marker = useRef<HTMLSpanElement>(null);
  const { getViewport, setViewport, viewportInitialized } = useReactFlow();
  const width = useStore(state => state.width);
  const height = useStore(state => state.height);
  const previous = useRef<{ scene: string; content: string; center: Point; dock: boolean } | null>(null);
  const manual = useRef(false);
  const animation = useRef(0);
  const flight = useRef<Animation | null>(null);
  // Rapid consecutive button presses compose against the pending destination.
  const destination = useRef<Viewport | null>(null);
  const afterMotion = useRef<(() => void) | null>(null);
  const handlers = useRef({ reset, preview });
  handlers.current = { reset, preview };
  const stop = () => {
    cancelAnimationFrame(animation.current);
    const active = flight.current;
    if (active) {
      // Hand the exact displayed transform back to React Flow before a gesture
      // or another branch takes over, even between main-thread frames.
      const viewport = (active.effect as KeyframeEffect).target;
      if (viewport?.isConnected) {
        const m = new DOMMatrix(getComputedStyle(viewport).transform);
        void setViewport({ x: m.e, y: m.f, zoom: m.a });
      }
      active.cancel();
      flight.current = null;
    }
    destination.current = null;
  };
  const interrupt = () => { stop(); afterMotion.current = null; manual.current = true; };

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
      const target = destination.current ?? to;
      if (start === undefined) {
        start = now;
        // Let the browser composite branch movement independently of React
        // layout and JS frame delivery. This cubic is the same smoothstep
        // used below for the short manual zoom and panel adjustments.
        const viewport = duration === BRANCH_MS &&
          marker.current?.closest('.react-flow')?.querySelector('.react-flow__viewport');
        if (viewport) {
          const effect = viewport.animate([{ transform: transform(from) }, { transform: transform(target) }],
            { id: 'branch-camera', duration, easing: 'cubic-bezier(.333333,0,.666667,1)', fill: 'both' });
          effect.startTime = document.timeline.currentTime;
          flight.current = effect;
        }
      } else if (flight.current && target !== to) {
        (flight.current.effect as KeyframeEffect).setKeyframes([{ transform: transform(from) }, { transform: transform(target) }]);
      }
      to = target;
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      // Smooth acceleration and braking. Interpolating the whole transform
      // together keeps every world point on a straight screen-space path.
      // A gentler peak keeps more of the movement visible on long returns.
      const k = t * t * (3 - 2 * t);
      if (t >= 1 || prefersReducedMotion()) {
        destination.current = null;
        void setViewport(to);
        flight.current?.cancel();
        flight.current = null;
        if (afterMotion.current) animation.current = requestAnimationFrame(() => {
          afterMotion.current?.();
          afterMotion.current = null;
        });
        return;
      }
      if (!flight.current) void setViewport({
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
    camera.current = { interrupt };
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
      move(next, 150);
    }
    function leave() { afterMotion.current = null; }
    function hover(event: PointerEvent) {
      if (event.buttons || event.pointerType === 'touch') return;
      const selector = '.react-flow__node:not(.branch-leaving)';
      const node = (event.target as Element).closest(selector);
      afterMotion.current = null;
      if (!node) return;
      if (destination.current) {
        const { clientX, clientY } = event;
        afterMotion.current = () => {
          if (node === document.elementFromPoint(clientX, clientY)?.closest(selector))
            handlers.current.preview(node.getAttribute('data-id'));
        };
      } else handlers.current.preview(node.getAttribute('data-id'));
    }
    canvas.addEventListener('pointermove', hover);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('click', controls, true);
    canvas.addEventListener('wheel', interrupt, { passive: true, capture: true });
    return () => {
      stop();
      camera.current = null;
      afterMotion.current = null;
      canvas.removeEventListener('pointermove', hover);
      canvas.removeEventListener('pointerleave', leave);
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
      const adjusted = around(view, zoom, old.center, center);
      // A breadcrumb resize must not jump straight to a flight's endpoint.
      if (destination.current && factor === 1) destination.current = adjusted;
      else move(adjusted, factor === 1 ? 0 : 260);
      return;
    }
    if (!navigation && (manual.current || old?.content === content)) return;
    manual.current = false;
    const fit = getViewportForBounds(target, center.x * 2, center.y * 2, .1, 1, { left: '48px', right: '5%', y: '8%' });
    if (!navigation && destination.current) destination.current = fit;
    else move(fit, !old ? 0 : navigation ? BRANCH_MS : 250);
  }, [scene, content, width, height, panelOpen, viewportInitialized]);
  return <span hidden ref={marker}/>;
}
