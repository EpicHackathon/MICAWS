import assert from 'node:assert/strict';
import test from 'node:test';
import { nearestSlot } from '../src/shared/mapDrop.js';

test('insertion slots follow horizontal, vertical and angled sibling layouts', () => {
  for (const [dx, dy] of [[100, 0], [0, 100], [100, 100]]) {
    const boxes = ['a', 'b', 'c'].map((id, i) => ({ id, x: dx * i, y: dy * i, width: 60, height: 60 }));
    const slot = (offset: number) => nearestSlot(boxes, 'a', { x: 30 + dx * offset, y: 30 + dy * offset }, 1);
    const between = slot(1.5);
    assert.ok(between && ((between.target === 'b' && between.after) || (between.target === 'c' && !between.after)));
    assert.equal(slot(2.34)?.after, true);
    assert.equal(slot(0.66)?.after, false);
    assert.equal(slot(1), undefined, 'The center is available for nesting');
    assert.equal(slot(5), undefined, 'Distant empty canvas is available for detaching');
  }
});
