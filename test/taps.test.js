import test from 'node:test';
import assert from 'node:assert/strict';
import { TapDetector, thresholdFor } from '../taps.js';

// A hand with fingers up, wrist at the origin, wrist-to-knuckle length 1, y down.
const FINGERS = [
  [[-0.25, -0.2], [-0.45, -0.45], [-0.6, -0.65], [-0.75, -0.8]],
  [[-0.27, -0.95], [-0.3, -1.35], [-0.32, -1.6], [-0.33, -1.8]],
  [[0, -1], [0, -1.45], [0, -1.72], [0, -1.95]],
  [[0.2, -0.93], [0.22, -1.33], [0.24, -1.58], [0.25, -1.8]],
  [[0.38, -0.8], [0.44, -1.1], [0.47, -1.28], [0.5, -1.45]],
];

/** 21 landmarks. `drops[f]` lowers fingertip f, in hand sizes. */
function hand({ x = 600, y = 500, size = 150, turn = 0, drops = [], mirror = false, noise = 0, random } = {}) {
  const points = [[0, 0], ...FINGERS.flatMap((joints, f) =>
    joints.map(([px, py], j) => [px, py + (j / 3) * (drops[f] ?? 0)]))];
  const jitter = () => (random ? (random() - 0.5) * 2 * noise : 0);
  return points.map(([px, py]) => {
    const hx = (mirror ? -px : px) + jitter(), hy = py + jitter();
    return {
      x: x + size * (hx * Math.cos(turn) - hy * Math.sin(turn)),
      y: y + size * (hx * Math.sin(turn) + hy * Math.cos(turn)),
    };
  });
}

/** Runs `handsAt(t)` over time and returns every event with its time. */
function play(handsAt, { ms = 1500, fps = 30, sensitivity = 5, detector = new TapDetector() } = {}) {
  detector.threshold = thresholdFor(sensitivity);
  const events = [];
  for (let i = 0; (i * 1000) / fps <= ms; i++) {
    const t = (i * 1000) / fps;
    for (const event of detector.update(handsAt(t), t).events) events.push({ t, ...event });
  }
  return events;
}

const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** A tap: down in 100 ms, held 80 ms, up in 120 ms. */
const tap = (t, start, depth = 0.5) => depth * (smooth((t - start) / 100) - smooth((t - start - 180) / 120));
const downs = (events) => events.filter((e) => e.type === 'down');
const ups = (events) => events.filter((e) => e.type === 'up');
const fingers = (events) => events.map((e) => e.finger.split(':')[1]).sort().join('');

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

for (const fps of [15, 24, 30, 60]) {
  for (const size of [60, 150, 300]) {
    test(`tap: every finger gives one note at ${fps} fps, hand size ${size}`, () => {
      for (let f = 0; f < 5; f++) {
        for (const start of [500, 513, 527, 541, 555]) {
          const events = play((t) => [hand({ size, drops: { [f]: tap(t, start) } })], { fps });
          assert.equal(fingers(downs(events)), String(f), `finger ${f}, start ${start}`);
          assert.equal(ups(events).length, 1);
          assert.ok(downs(events)[0].t - start <= 100 + 1000 / fps, 'fires during the downstroke');
        }
      }
    });
  }
}

test('hover: slow drift and slow curling give no notes', () => {
  assert.deepEqual(play((t) => [hand({
    y: 500 + 15 * Math.sin(t / 300),
    drops: [0, 1, 2, 3, 4].map((f) => 0.05 * Math.sin(t / 150 + f)),
  })], { ms: 5000 }), []);
  assert.deepEqual(play((t) => [hand({ drops: { 1: 0.5 * smooth((t - 300) / 1500) } })], { ms: 2500 }), []);
});

test('sideways move gives no notes', () => {
  for (const speed of [0.3, 1, 2]) {
    assert.deepEqual(play((t) => [hand({ x: 300 + 400 * Math.sin((t / 1000) * speed * Math.PI) })], { ms: 3000 }), []);
  }
});

test('whole-hand move down, turn, and move towards the camera give no notes', () => {
  assert.deepEqual(play((t) => [hand({ y: 300 + 300 * smooth((t - 500) / 150) })]), []);
  assert.deepEqual(play((t) => [hand({ turn: 0.6 * smooth((t - 500) / 200) })]), []);
  assert.deepEqual(play((t) => [hand({ size: 120 + 100 * smooth((t - 500) / 300) })]), []);
});

test('a tap still plays while the hand moves', () => {
  const events = play((t) => [hand({ x: 200 + 0.4 * t, y: 500 - 0.2 * t, drops: { 1: tap(t, 600) } })]);
  assert.equal(fingers(downs(events)), '1');
});

test('jitter gives no notes, and does not repeat a held note', () => {
  for (const sensitivity of [5, 10]) {
    const noise = sensitivity === 10 ? 0.015 : 0.03;
    for (let seed = 1; seed <= 20; seed++) {
      const random = seeded(seed);
      assert.deepEqual(play(() => [hand({ noise, random })], { ms: 5000, sensitivity }), [], `seed ${seed}`);
    }
  }
  const random = seeded(99);
  const events = play((t) => [hand({ noise: 0.02, random, drops: { 1: 0.5 * smooth((t - 500) / 100) } })], { ms: 3000 });
  assert.equal(fingers(downs(events)), '1');
});

test('a landmark that jumps for one frame gives no note', () => {
  for (const depth of [0.6, -0.6]) {
    const events = play((t) => [hand({ drops: { 1: Math.abs(t - 700) < 10 ? depth : 0 } })]);
    assert.deepEqual(events, []);
  }
});

test('chord: three fingers together give three notes', () => {
  const events = play((t) => [hand({ drops: { 0: tap(t, 500), 2: tap(t, 510, 0.45), 4: tap(t, 525, 0.4) } })]);
  assert.equal(fingers(downs(events)), '024');
  assert.equal(ups(events).length, 3);
});

test('a neighbour dragged along by a tapping finger does not play', () => {
  const events = play((t) => [hand({ drops: { 3: tap(t, 500, 0.7), 4: tap(t, 500, 0.28) } })]);
  assert.equal(fingers(downs(events)), '3');
});

test('repeated tap: one note per tap', () => {
  for (const fps of [30, 60]) {
    const events = play((t) => [hand({ drops: { 1: [500, 850, 1200, 1550].reduce((sum, s) => sum + tap(t, s), 0) } })], { fps, ms: 2200 });
    assert.deepEqual(events.map((e) => e.type), ['down', 'up', 'down', 'up', 'down', 'up', 'down', 'up']);
  }
});

test('a held finger gives one note until it lifts', () => {
  const events = play((t) => [hand({ drops: { 1: 0.5 * (smooth((t - 500) / 100) - smooth((t - 3000) / 120)) } })], { ms: 3500 });
  assert.deepEqual(events.map((e) => e.type), ['down', 'up']);
  assert.ok(events[1].t > 3000);
});

test('lost tracking releases a held note and does not play when the hand returns', () => {
  const events = play((t) => (t > 700 && t < 1200 ? [] : [hand({ drops: { 1: 0.5 * smooth((t - 500) / 100) } })]), { ms: 2000 });
  assert.deepEqual(events.map((e) => e.type), ['down', 'up']);
  assert.ok(events[1].t < 1000);
});

test('a finger that drops while its hand is unseen gives no note', () => {
  const dropUnseen = (gap) => play((t) => (t > 500 && t < 500 + gap ? [] : [hand({ drops: { 1: t <= 500 ? 0 : 0.5 } })]));
  for (const gap of [100, 200, 600]) assert.deepEqual(dropUnseen(gap), [], `gap ${gap}`);
  // One lost frame may give the note, but never more than one.
  assert.ok(downs(dropUnseen(40)).length <= 1);
});

test('a brief drop-out keeps a held note', () => {
  const events = play((t) => (t > 700 && t < 780 ? [] : [hand({ drops: { 1: 0.5 * smooth((t - 500) / 100) } })]));
  assert.deepEqual(events.map((e) => e.type), ['down']);
});

test('two hands: swapped order neither plays nor releases anything', () => {
  const events = play((t) => {
    const hands = [hand({ x: 300, y: 400, drops: { 1: 0.5 * smooth((t - 500) / 100) } }), hand({ x: 900, y: 600, mirror: true })];
    return Math.floor(t / 100) % 2 ? hands.reverse() : hands;
  });
  assert.deepEqual(events.map((e) => e.type), ['down']);
});

test('left/right flip of one hand gives no notes and leaves none stuck', () => {
  assert.deepEqual(play((t) => [hand({ mirror: t > 700 })]), []);
  const events = play((t) => [hand({ mirror: t > 800, drops: { 1: 0.5 * smooth((t - 500) / 100) } })]);
  assert.deepEqual(events.map((e) => e.type), ['down', 'up']);
});

test('one hand detected twice gives one note', () => {
  const events = play((t) => {
    const drops = { 1: tap(t, 500) };
    return [hand({ drops }), hand({ x: 605, drops })];
  });
  assert.equal(downs(events).length, 1);
});

test('sensitivity changes how small a tap counts', () => {
  const small = (t) => [hand({ drops: { 1: tap(t, 500, 0.18) } })];
  assert.equal(downs(play(small, { sensitivity: 9 })).length, 1);
  assert.equal(downs(play(small, { sensitivity: 3 })).length, 0);
});
