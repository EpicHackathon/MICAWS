type Point = { x: number; y: number };
export type TopicBox = Point & { id: string; width: number; height: number };
export type InsertSlot = Point & { target: string; after: boolean; adjacent?: string; angle: number };

// Use the line between neighboring sibling centers. This follows rows, columns,
// and the angled gaps in bubble view without depending on the layout algorithm.
export function nearestSlot(boxes: TopicBox[], draggedId: string, pointer: Point, zoom: number): InsertSlot | undefined {
  if (boxes.length < 2) return;
  // Remove the moving card before looking for its insertion gap. With only
  // one sibling left, the original pair still supplies the ordering axis.
  const others = boxes.filter(box => box.id !== draggedId);
  if (others.length >= 2) boxes = others;
  let best: InsertSlot | undefined;
  let closest = Infinity;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    if (box.id === draggedId) continue;
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    for (const after of [false, true]) {
      const neighbor = boxes[i + (after ? 1 : -1)];
      const other = neighbor ?? boxes[i + (after ? -1 : 1)];
      const dx = other.x + other.width / 2 - cx, dy = other.y + other.height / 2 - cy;
      const distance = Math.hypot(dx, dy);
      if (!distance) continue;
      const ux = dx / distance * (neighbor ? 1 : -1), uy = dy / distance * (neighbor ? 1 : -1);
      const radius = Math.min(box.width / (2 * Math.abs(ux)), box.height / (2 * Math.abs(uy)));
      const along = (pointer.x - cx) * ux + (pointer.y - cy) * uy;
      const across = Math.abs((pointer.x - cx) * uy - (pointer.y - cy) * ux);
      const reach = neighbor ? Math.max(radius, (distance + radius - Math.min(neighbor.width / (2 * Math.abs(ux)), neighbor.height / (2 * Math.abs(uy)))) / 2) : radius + 18 / zoom;
      if (along < radius * 0.65 || along > reach + 2 / zoom || across > Math.min(32 / zoom, 0.5 * (box.height * Math.abs(ux) + box.width * Math.abs(uy)))) continue;
      // Both approaches to a gap share its midpoint and the same insertion.
      // At a parent boundary, append to the preceding topic's siblings.
      const marker = neighbor ? reach : radius + 6 / zoom;
      const x = cx + marker * ux, y = cy + marker * uy;
      const score = Math.hypot(pointer.x - x, pointer.y - y);
      if (score < closest) {
        closest = score;
        const reverse = neighbor && !after;
        best = {
          target: reverse ? neighbor.id : box.id, after: !!neighbor || after,
          adjacent: reverse ? box.id : neighbor?.id, x, y,
          angle: reverse ? Math.atan2(-uy, -ux) : Math.atan2(uy, ux),
        };
      }
    }
  }
  return best;
}
