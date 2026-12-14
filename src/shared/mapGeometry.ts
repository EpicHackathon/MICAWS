export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };

export function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x,
    height: Math.max(...boxes.map(b => b.y + b.height)) - y };
}

const cross = (a: Point, b: Point, c: Point) => (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x);

export function corners(box: Box, padding = 0): Point[] {
  return [box.x-padding, box.x+box.width+padding].flatMap(x =>
    [box.y-padding, box.y+box.height+padding].map(y => ({ x, y })));
}

// A tight convex boundary encloses the cards, the lines and the space between them.
export function hull(points: Point[]): Point[] {
  const sorted = [...points].sort((a,b) => a.x-b.x || a.y-b.y);
  const chain = (items: Point[]) => {
    const side: Point[] = [];
    for (const point of items) {
      while (side.length >= 2 && cross(side[side.length-2], side[side.length-1], point) <= 0) side.pop();
      side.push(point);
    }
    side.pop();
    return side;
  };
  return [...chain(sorted), ...chain(sorted.reverse())];
}

export function clearOffset(moving: Point[], wanted: Point, fixed: Point[][]): Point {
  // Minkowski difference: each polygon contains exactly the translations at
  // which the moving and fixed footprints overlap.
  const forbidden = fixed.map(polygon => hull(polygon.flatMap(p =>
    moving.map(m => ({ x: p.x-m.x, y: p.y-m.y })))));
  const inside = (p: Point) => forbidden.some(poly => poly.every((a,i) =>
    cross(a, poly[(i+1)%poly.length], p) > 1e-6));
  if (!inside(wanted)) return wanted;
  let best = wanted, shortest = Infinity;
  const consider = (p: Point) => {
    const distance = Math.hypot(p.x-wanted.x, p.y-wanted.y);
    if (distance < shortest && !inside(p)) { best = p; shortest = distance; }
  };
  const sides = forbidden.flatMap((poly, group) => poly.map((a,i) => ({ a, b: poly[(i+1)%poly.length], group })));
  for (const [i, { a,b,group }] of sides.entries()) {
    const dx = b.x-a.x, dy = b.y-a.y;
    const t = Math.max(0, Math.min(1, ((wanted.x-a.x)*dx + (wanted.y-a.y)*dy)/(dx*dx+dy*dy)));
    consider({ x: a.x+t*dx, y: a.y+t*dy });
    consider(a);
    for (let j = 0; j < i; j++) {
      const other = sides[j];
      if (other.group === group) continue;
      const c = other.a, d = other.b;
      const denominator = dx*(d.y-c.y)-dy*(d.x-c.x);
      if (Math.abs(denominator) < 1e-9) continue;
      const u = cross(a,c,d)/denominator, v = cross(a,c,b)/denominator;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) consider({ x: a.x+u*dx, y: a.y+u*dy });
    }
  }
  return best;
}

// Lay out descendants first. Enlarge each local ring only until every branch fits.
export function bubbleFamily(id: string, children: (id: string) => string[], sizes: Map<string, {width: number; height: number}>,
  heading = 0, isRoot = true): Map<string, Box> {
  const size = sizes.get(id)!;
  const center = { x: -size.width / 2, y: -size.height / 2, ...size };
  const result = new Map([[id, center]]);
  const kids = children(id);
  if (!kids.length) return result;
  const branches = kids.map((kid, index) => {
    const angle = isRoot ? (index + 0.5) * 2 * Math.PI / kids.length
      : heading + (index - (kids.length - 1) / 2) * Math.min(Math.PI / 2, 2 * Math.PI / (kids.length + 1));
    return { angle, boxes: bubbleFamily(kid, children, sizes, angle, false) };
  });
  let radius = isRoot ? 110 : 52;
  for (;;) {
    const occupied = [center];
    let fits = true;
    for (const branch of branches) {
      const dx = Math.cos(branch.angle) * radius, dy = Math.sin(branch.angle) * radius;
      const moved = Array.from(branch.boxes, ([key, box]) => [key, { ...box, x: box.x + dx, y: box.y + dy }] as const);
      if (moved.some(([, b]) => occupied.some(a => b.x < a.x + a.width + 22 && a.x < b.x + b.width + 22 &&
        b.y < a.y + a.height + 22 && a.y < b.y + b.height + 22))) { fits = false; break; }
      for (const [key, box] of moved) { result.set(key, box); occupied.push(box); }
    }
    if (fits) return result;
    radius += Math.max(8, radius * 0.06);
  }
}

// As a rigid branch travels around a circle, collision status changes only
// where its translated rectangle touches the side of a stationary rectangle.
export function orbitOffset(parent: Point, child: Point, wanted: number, moving: Box[], fixed: Box[]) {
  const radius = Math.hypot(child.x - parent.x, child.y - parent.y);
  const shift = (a: number) => ({ x: parent.x + radius * Math.cos(a) - child.x,
    y: parent.y + radius * Math.sin(a) - child.y });
  const limits = moving.flatMap(m => fixed.map(f => ({
    left: f.x - m.x - m.width - 12, right: f.x + f.width - m.x + 12,
    top: f.y - m.y - m.height - 12, bottom: f.y + f.height - m.y + 12,
  })));
  const valid = (p: Point) => !limits.some(b => p.x > b.left + 1e-6 && p.x < b.right - 1e-6 &&
    p.y > b.top + 1e-6 && p.y < b.bottom - 1e-6);
  if (valid(shift(wanted))) return shift(wanted);
  const candidates: number[] = [];
  for (const b of limits) {
    for (const x of [b.left, b.right]) {
      const a = Math.acos((x + child.x - parent.x) / radius);
      if (Number.isFinite(a)) candidates.push(a, -a);
    }
    for (const y of [b.top, b.bottom]) {
      const a = Math.asin((y + child.y - parent.y) / radius);
      if (Number.isFinite(a)) candidates.push(a, Math.PI - a);
    }
  }
  candidates.sort((a, b) => Math.cos(b - wanted) - Math.cos(a - wanted));
  for (const a of candidates) if (valid(shift(a))) return shift(a);
  return { x: 0, y: 0 };
}

export function segmentsCross(a: Point, b: Point, c: Point, d: Point) {
  const turn = (p: Point, q: Point, r: Point) => {
    const t = (q.x-p.x)*(r.y-p.y) - (q.y-p.y)*(r.x-p.x);
    return Math.abs(t) < 1e-7 ? 0 : Math.sign(t);
  };
  const abC = turn(a,b,c), abD = turn(a,b,d), cdA = turn(c,d,a), cdB = turn(c,d,b);
  if (abC * abD < 0 && cdA * cdB < 0) return true;
  const middle = (p: Point, q: Point, r: Point) =>
    (r.x-p.x)*(r.x-q.x) + (r.y-p.y)*(r.y-q.y) < -1e-7;
  if ((!abC && middle(a,b,c)) || (!abD && middle(a,b,d)) || (!cdA && middle(c,d,a)) || (!cdB && middle(c,d,b))) return true;
  const equal = (p: Point,q: Point) => Math.hypot(p.x-q.x,p.y-q.y) < 1e-7;
  return (equal(a,c) && equal(b,d)) || (equal(a,d) && equal(b,c));
}

// Clip the parametric segment against the open interior of a rectangle.
// Touching a corner or following a side is safe because callers pad obstacles.
export function crossesBox(a: Point, b: Point, box: Box) {
  let enter = 0, leave = 1;
  for (const [axis, length] of [['x', 'width'], ['y', 'height']] as const) {
    const delta = b[axis] - a[axis], min = box[axis], max = min + box[length];
    if (!delta) { if (a[axis] <= min || a[axis] >= max) return false; continue; }
    const first = (min - a[axis]) / delta, last = (max - a[axis]) / delta;
    enter = Math.max(enter, Math.min(first, last));
    leave = Math.min(leave, Math.max(first, last));
  }
  return enter < leave - 1e-9;
}

// Most branches take the preferred path. For obstructed edges, search the
// visibility graph of padded node corners for the shortest unobstructed path.
export function routeEdge(preferred: Point[], boxes: Box[], previousPaths: Point[][] = []): Point[] {
  const obstacles = boxes.map(b => ({ x: b.x - 4, y: b.y - 4, width: b.width + 8, height: b.height + 8 }));
  const bends = previousPaths.flatMap(path => path.slice(1, -1));
  const equal = (a: Point, b: Point) => Math.hypot(a.x-b.x, a.y-b.y) < 1e-7;
  const segments = previousPaths.flatMap(path => path.slice(1).map((end, i) => [path[i], end] as const));
  const clear = (a: Point, b: Point) => !obstacles.some(box => crossesBox(a, b, box))
    && !segments.some(([c, d]) => segmentsCross(a, b, c, d))
    && !bends.some(p => equal(a,p) || equal(b,p));
  const end = preferred[preferred.length - 1];
  if (clear(preferred[0], end)) return [preferred[0], end];
  if (preferred.every((p, i) => !i || clear(preferred[i - 1], p))) return preferred;
  const points = [preferred[0], preferred[preferred.length - 1], ...obstacles.flatMap(b =>
    [b.x, b.x + b.width].flatMap(x => [b.y, b.y + b.height].map(y => ({ x, y }))))];
  for (const path of previousPaths) for (const p of path) {
    for (const dx of [-3, 3]) for (const dy of [-3, 3]) points.push({ x: p.x + dx, y: p.y + dy });
  }
  const distance = points.map(() => Infinity), previous = points.map(() => -1);
  const pending = new Set(points.keys());
  distance[0] = 0;
  while (pending.size) {
    let i = -1;
    for (const j of pending) if (i < 0 || distance[j] < distance[i]) i = j;
    if (!Number.isFinite(distance[i]) || i === 1) break;
    pending.delete(i);
    for (const j of pending) {
      const cost = distance[i] + Math.hypot(points[j].x - points[i].x, points[j].y - points[i].y);
      if (cost < distance[j] && clear(points[i], points[j])) { distance[j] = cost; previous[j] = i; }
    }
  }
  if (previous[1] < 0) return [];
  const path: Point[] = [];
  for (let i = 1; i >= 0; i = previous[i]) path.unshift(points[i]);
  return path;
}

// A routed layout can run out of room when existing lines surround another
// attachment point. Give each branch a disjoint angular sector in that case.
// All descendants lie beyond the incoming spoke, leaving that spoke clear.
export function sectorLayout(root: string, children: (id: string) => string[],
  sizes: Map<string, { width: number; height: number }>, style: 'tree' | 'linear' | 'bubble') {
  function place(id: string, heading: number, span: number): Map<string, Box> {
    const size = sizes.get(id)!;
    const rootBox = { x: -size.width / 2, y: -size.height / 2, ...size };
    const placed = new Map([[id, rootBox]]);
    const kids = children(id);
    const step = span / kids.length;
    for (const [index, kid] of kids.entries()) {
      const angle = heading - span / 2 + (index + .5) * step;
      const wedge = Math.min(step, 2*Math.PI/3);
      const branch = place(kid, angle, wedge);
      const u = { x: Math.cos(angle), y: Math.sin(angle) };
      const parentExtent = (Math.abs(u.x)*size.width + Math.abs(u.y)*size.height)/2;
      let radius = 0;
      for (const box of branch.values()) for (const p of corners(box, 12)) {
        const forward = u.x*p.x + u.y*p.y, across = u.x*p.y - u.y*p.x;
        radius = Math.max(radius, parentExtent-forward, Math.abs(across)/Math.tan(wedge/2)-forward);
      }
      for (const [key, box] of branch) placed.set(key, { ...box, x: box.x+u.x*radius, y: box.y+u.y*radius });
    }
    return placed;
  }
  return place(root, style === 'tree' ? Math.PI/2 : 0, style === 'bubble' ? 2*Math.PI : 2*Math.PI/3);
}
