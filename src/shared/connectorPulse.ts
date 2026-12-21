type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type Pulse = { start: number; amplitude: number };

export function pulseGain(progress: number) {
  return (1 - progress) ** 2 * (1 + 2 * progress);
}

// The existing edge runs center to center. Start timing at the visible card boundary.
function inset(size: Size, dx: number, dy: number) {
  return Math.min(size.width / Math.abs(dx), size.height / Math.abs(dy)) / 2;
}

export function pulseRoute(points: Point[], source: Size, target: Size, turns?: Point[]) {
  if (turns && points.length === 4) {
    const [start, a, b, end] = points;
    const vertical = a.x === b.x;
    const delta = vertical ? b.y - a.y : b.x - a.x;
    const cuts = turns.map(p => vertical ? p.y : p.x)
      .filter(d => d * delta > 0 && Math.abs(d) < Math.abs(delta))
      .sort((x,y) => Math.abs(x) - Math.abs(y));
    points = [start, a, ...cuts.map(d => vertical ? { x: a.x, y: a.y + d } : { x: a.x + d, y: a.y }), b, end];
  }
  let length = 0;
  const spans = points.slice(1).flatMap((end, index) => {
    const start = points[index];
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    if (!distance) return [];
    const dx = (end.x - start.x) / distance, dy = (end.y - start.y) / distance;
    const from = index === 0 ? inset(source, dx, dy) : 0;
    const to = distance - (index === points.length - 2 ? inset(target, dx, dy) : 0);
    const offset = length;
    length += Math.max(0, to - from);
    return [{ start, end, dx, dy, from, to, offset }];
  });

  // Keep a readable wave on short radial links without changing shared trunk timing.
  const width = spans.length === 1 ? Math.min(136, Math.max(54, length)) : 136;
  const speed = width / 425;
  return (pulses: Pulse[], now: number) => {
    if (!pulses.length || (now - pulses[pulses.length - 1].start) * speed > length + width) return null;
    let path = 'M' + points[0].x + ' ' + points[0].y;
    let moving = false;
    for (const { start, end, dx, dy, from, to, offset } of spans) {
      // Oldest packet first would draw backwards. Walk from the parent out.
      for (let i = pulses.length - 1; i >= 0; i--) {
        const pulse = pulses[i];
        const front = (now - pulse.start) * speed;
        if (front - width >= offset + to - from) break;
        const first = Math.max(offset, front - width);
        const last = Math.min(offset + to - from, front);
        if (last <= first) continue;
        moving = true;
        const point = (d: number, height: number) => {
          const along = from + d - offset;
          return ' L' + (start.x + dx * along - dy * height).toFixed(2)
            + ' ' + (start.y + dy * along + dx * height).toFixed(2);
        };
        path += point(first, 0);
        for (let d = first + width / 46; d < last; d += width / 46) {
          const phase = (front - d) / width;
          const envelope = Math.sin(Math.PI * phase) ** 2;
          // Shared right-angle trunks must move together, even for unequal siblings.
          const fade = spans.length === 1 ? pulseGain(d / length)
            : Math.exp(-d / 430) * (end === points.at(-1) ? pulseGain((d - offset) / (to - from)) : 1);
          const corner = Math.min(1, (d - offset) / 12, (offset + to - from - d) / 12);
          path += point(d, pulse.amplitude * envelope * fade * corner * Math.sin(phase * 6 * Math.PI));
        }
        path += point(last, 0);
      }
      path += ' L' + end.x + ' ' + end.y;
    }
    return moving ? path : null;
  };
}
