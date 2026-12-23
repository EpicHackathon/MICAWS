import React, { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { BaseEdge } from '@xyflow/react';
import { prefersReducedMotion } from '../shared/accessibility';
import { pulseRoute, type Pulse } from '../shared/connectorPulse';

type Draw = (pulses: Pulse[], now: number) => void;
const Listeners = createContext<Set<Draw> | null>(null);

// One audio sample and one clock for the entire map, outside React's render loop.
export function ConnectorAudio({ analyser, children }: { analyser?: AnalyserNode; children: React.ReactNode }) {
  const listeners = useMemo(() => new Set<Draw>(), []);
  useLayoutEffect(() => {
    if (!analyser) return;
    const samples = new Uint8Array(analyser.fftSize);
    const pulses: Pulse[] = [];
    let frame = 0;
    let previous = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - previous < 30 || !listeners.size) return;
      previous = now;
      analyser.getByteTimeDomainData(samples);
      let power = 0;
      for (const value of samples) power += ((value - 128) / 128) ** 2;
      const level = Math.sqrt(power / samples.length);
      const latest = pulses.at(-1);
      if (level > 0.008) {
        const amplitude = Math.min(12, 34 * Math.sqrt(level - 0.008));
        if (!latest || now - latest.start >= 720) pulses.push({ start: now, amplitude });
        else if (now - latest.start < 100) latest.amplitude = Math.max(latest.amplitude, amplitude);
      }
      if (!pulses.length) return;
      while (pulses.length && now - pulses[0].start > 12000) pulses.shift();
      listeners.forEach(draw => draw(pulses, now));
    };
    function stop() {
      cancelAnimationFrame(frame);
      pulses.length = 0;
      listeners.forEach(draw => draw([], 0));
    }
    function sync() {
      stop();
      if (!document.hidden && !prefersReducedMotion() && document.documentElement.dataset.a11yDisablepulses !== 'true') {
        frame = requestAnimationFrame(tick);
      }
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributeFilter: ['data-a11y-reducemotion', 'data-a11y-disablepulses'] });
    media.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      observer.disconnect();
      media.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      stop();
    };
  }, [analyser, listeners]);
  return <Listeners.Provider value={analyser ? listeners : null}>{children}</Listeners.Provider>;
}

export function RoutedEdge({ id, data }: { id: string; data?: Record<string, unknown> }) {
  const listeners = useContext(Listeners);
  const group = useRef<SVGGElement>(null);
  const path = String(data?.path ?? '');
  const previous = useRef(path);
  const motion = useRef<Animation | null>(null);
  // Override the painted waveform only while a Bubble preview moves its
  // endpoints. Audio continues underneath and resumes at the current phase.
  useLayoutEffect(() => {
    const line = group.current?.querySelector<SVGPathElement>('.react-flow__edge-path');
    const from = previous.current;
    previous.current = path;
    const active = motion.current?.playState === 'running';
    const start = active && line ? getComputedStyle(line).d : `path("${from}")`;
    motion.current?.cancel();
    if (!line || !data?.glide || from === path || prefersReducedMotion()) return;
    motion.current = line.animate([{ d: start }, { d: `path("${path}")` }],
      { id: 'bubble-route', duration: 220, easing: 'ease-in-out' });
  }, [path, data?.glide]);
  const source = data?.sourceSize as { width: number; height: number };
  const target = data?.targetSize as typeof source;
  const turns = data?.turns as { x: number; y: number }[] | undefined;
  useLayoutEffect(() => {
    const line = group.current?.querySelector<SVGPathElement>('.react-flow__edge-path');
    if (!listeners || !line || !path || !source || !target) return;
    const points = data?.points as { x: number; y: number }[];
    const render = pulseRoute(points, source, target, turns);
    let animated: string | null = null;
    const draw: Draw = (pulses, now) => {
      const next = pulses.length ? render(pulses, now) : null;
      if (next || animated) {
        animated = next;
        line.setAttribute('d', next ?? path);
        line.toggleAttribute('data-pulse', !!next);
      }
    };
    listeners.add(draw);
    return () => {
      listeners.delete(draw);
      line.removeAttribute('data-pulse');
      if (animated && line.getAttribute('d') === animated) line.setAttribute('d', path);
    };
  }, [listeners, path, source?.width, source?.height, target?.width, target?.height, turns, id]);
  return <g ref={group} className={listeners ? 'audio-connectors' : undefined}><BaseEdge id={id} path={path}/></g>;
}
