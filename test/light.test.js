import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomSource, smooth } from './simulation.js';
import { Calm, Light, colourOf, DIM } from '../light.js';

const luminance = (rgb) => rgb
  .map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test('R22 notes get brighter with pitch, and stand out from a dimmed white wall', () => {
  // What a white wall looks like behind the video's opacity, on the dark page.
  const opacity = Number(readFileSync(new URL('../style.css', import.meta.url), 'utf8').match(/#video \{[^}]*opacity: ([\d.]+)/)[1]);
  const wall = [13, 10, 9].map((dark) => dark + (255 - dark) * opacity);
  assert.equal(opacity, DIM, 'the video looks the same before and while playing');
  assert.ok(opacity > 0.08 && opacity < 0.12);
  for (let i = 0; i <= 51; i++) {
    const colour = colourOf(i / 51);
    assert.ok(contrast(colour, wall) >= 3, `${i}: ${contrast(colour, wall)}`);
    if (i) assert.ok(luminance(colour) > luminance(colourOf((i - 1) / 51)), `${i} is brighter`);
  }
});

test('R21 a short tap leaves an upright spark without a line', () => {
  const canvas = (used) => ({ getContext() {
    return new Proxy({ canvas: this }, { get: (target, name) => target[name] ?? ((...args) => {
      used.push([name, ...args]);
      return { addColorStop() {} };
    }) });
  } });
  for (const size of [100, 150, 200]) {
    for (const length of [40, 86, 150]) {
      const lines = [], soft = [], light = new Light(canvas(lines), canvas(soft));
      light.resize(1280, 720, 1);
      light.press({ finger: 'a', key: { midi: 60, name: 'C4', black: false, pitch: 0.4 }, tip: { x: 600, y: 400 }, size, strength: 0.5, now: 0 });
      light.lift('a', length);
      // Later than the key, which has faded within 300 ms.
      for (const after of [300, 800, 2000]) {
        lines.length = soft.length = 0;
        light.draw([], length + after, false);
        assert.deepEqual(lines.filter(([name]) => /stroke|fill/i.test(name)), [], 'no line');
        const shapes = soft.filter(([name]) => name === 'scale');
        assert.ok(shapes.length > 0, `visible ${after} ms after the release`);
        for (const [, width, height] of shapes) assert.ok(height > width, `${size} px, ${length} ms: ${width} x ${height}`);
      }
    }
  }
});

test('R20 drawn hands are calm when still, and keep up when they move', () => {
  const { gauss } = randomSource(5), calm = new Calm();
  const shown = [], raw = [], late = [];
  for (let i = 0; i < 400; i++) {
    const t = i * 35, moved = i < 300 ? 0 : 1200 * smooth((i - 300) / 60); // still, then 1200 px in 2 s
    const points = Array.from({ length: 21 }, () => ({ x: 100 + moved + 0.7 * gauss(), y: 300 + 0.7 * gauss() }));
    const [hand] = calm.smooth([{ id: 1, points, tips: [4, 8, 12, 16, 20].map((p) => ({ ...points[p] })) }], t);
    assert.equal(hand.tips[1].x, hand.points[8].x);
    if (i < 300) {
      raw.push(points[8].x);
      shown.push(hand.tips[1].x);
    } else if (i > 315 && i < 345) {
      late.push((points[8].x - hand.tips[1].x) / ((1200 * (smooth((i - 299) / 60) - smooth((i - 301) / 60))) / 70)); // ms
    }
  }
  const shake = (values) => values.slice(2).reduce((sum, value, i) => sum + Math.abs(value - 2 * values[i + 1] + values[i]), 0) / (values.length - 2);
  assert.ok(shake(shown) < 0.5 * shake(raw), `${shake(raw)} to ${shake(shown)}`);
  const median = late.sort((a, b) => a - b)[late.length >> 1];
  assert.ok(median <= 5, `${median} ms behind`);
});
