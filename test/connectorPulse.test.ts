import assert from 'node:assert/strict';
import test from 'node:test';
import { pulseGain, pulseRoute } from '../src/shared/connectorPulse.js';

const box = { width: 100, height: 60 };
const packet = [{ start: 0, amplitude: 10 }];

test('pulses travel outward and decay across the visible connector, keeping endpoints fixed', () => {
  assert.deepEqual([0, .5, 1].map(pulseGain), [1, .5, 0]);
  const render = pulseRoute([{ x: 0, y: 0 }, { x: 500, y: 0 }], box, box);
  assert.equal(render([], 500), null);
  let previous = Infinity;
  for (const distance of [75, 200, 325]) {
    const time = (distance + 68) / .32;
    const path = render(packet, time)!;
    assert.ok(path.startsWith('M0 0 ') && path.endsWith(' L500 0'));
    const wave = path.split(' L').slice(1, -1).map(pair => pair.split(' ').map(Number));
    assert.equal(wave[0][0], 50 + distance - 68);
    assert.equal(wave.at(-1)![0], 50 + distance + 68);
    const peak = Math.max(...wave.map(([, y]) => Math.abs(y)));
    assert.ok(peak > 0 && peak < previous);
    previous = peak;
  }
  assert.equal(render(packet, 1800), null);
});

test('stepped connectors keep their common trunk and corners aligned', () => {
  function branch(x: number) {
    return pulseRoute([{ x: 0, y: 0 }, { x: 0, y: 70 }, { x, y: 70 }, { x, y: 140 }], box, box,
      [{ x: 200, y: 0 }, { x: 400, y: 0 }]);
  }
  const short = branch(200), long = branch(400);
  for (const time of [400, 900, 1000]) {
    assert.equal(short(packet, time)!.split(' L200 70')[0], long(packet, time)!.split(' L200 70')[0]);
  }
  assert.match(short(packet, 900)!, / L200 70 .* L200 140$/);
  assert.equal(short(packet, 1600), null);
  assert.ok(long(packet, 1600));
});

test('short diagonal links shrink the packet and keep motion perpendicular to the link', () => {
  const node = { width: 50, height: 50 };
  const render = pulseRoute([{ x: 0, y: 0 }, { x: 80, y: 80 }], node, node);
  const sample = (amplitude: number) => render([{ start: 0, amplitude }], 230)!
    .split(' L').slice(1, -1).map(pair => pair.split(' ').map(Number));
  const soft = sample(3), loud = sample(9);
  assert.ok(soft.length > 10);
  assert.ok(soft.every(([x,y]) => x + y >= 50 && x + y <= 110));
  const peak = (points: number[][]) => Math.max(...points.map(([x, y]) => Math.abs(x - y)));
  assert.ok(peak(loud) > 2.9 * peak(soft));
  assert.equal(render(packet, 900), null);
});
