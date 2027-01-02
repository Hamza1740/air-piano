// Simulated noisy hands in front of the page's own finger keys. Shared by the accuracy tests.
import assert from 'node:assert/strict';
import { FingerKeys } from '../keyboard.js';
import { thresholdFor } from '../taps.js';
import { RECORDED } from './recorded-path.js';

export const SEED = Number(process.env.SEED ?? 1);
export const STAGE = { width: 1280, height: 720 };
export const [THUMB, INDEX, MIDDLE, RING, LITTLE] = [0, 1, 2, 3, 4];
export const FIVE = [THUMB, INDEX, MIDDLE, RING, LITTLE];
export const NAMES = ['thumb', 'index', 'middle', 'ring', 'little'];

// A hand with fingers up, wrist at the origin, wrist-to-knuckle length 1, y down.
export const FINGERS = [
  [[-0.25, -0.2], [-0.45, -0.45], [-0.6, -0.65], [-0.75, -0.8]],
  [[-0.27, -0.95], [-0.3, -1.35], [-0.32, -1.6], [-0.33, -1.8]],
  [[0, -1], [0, -1.45], [0, -1.72], [0, -1.95]],
  [[0.2, -0.93], [0.22, -1.33], [0.24, -1.58], [0.25, -1.8]],
  [[0.38, -0.8], [0.44, -1.1], [0.47, -1.28], [0.5, -1.45]],
];
/** Mean of the wrist and the four finger knuckles. */
export const CENTRE = { x: 0.062, y: -0.736 };

export const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** A finger that goes down at `from` and starts to lift at `to`, with depth 1. */
export const press = (t, from, to) => smooth((t - from) / 100) - smooth((t - to) / 120);
/** The standard tap, starting at 0, with depth 1. */
export const tapShape = (t, down = 100) => smooth(t / down) - smooth((t - down - 80) / 120);

export function randomSource(seed) {
  const uniform = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
  return { uniform, gauss };
}

/**
 * Shows hands to the page's finger keys under the standard conditions and returns every event.
 * A hand is {size, mirror, wrist(t), drops(t)}: where its wrist is, in stage pixels, and how far each finger
 * is lowered, in hand sizes. `shape(i, [x, y], t)` can bend it, and it is tracked only while its `seen(t)`, if it has
 * one. No hand is tracked while `unseen(t)`, and no pictures come at all while `paused(t)`. `clock` is how wrong frame
 * times are, in ms. With `mixed` the hands come in random order. `onFrame` gets the true time and the hands as the page
 * would draw them. `piano` is 'free' or 'full'. An event's `sounds` is when its note is heard.
 */
export function run({ random, hands, ms, noise = 2, fps = 28, loss = 0, sensitivity = 5, clock = 0, piano = 'full', mixed, unseen, paused, onFrame }) {
  const { uniform, gauss } = random;
  const fingerKeys = new FingerKeys();
  fingerKeys.threshold = thresholdFor(sensitivity);
  fingerKeys.piano = piano;
  const events = [];
  let t = 0;
  while (t < ms) {
    t += (1000 / fps) * (1 + (uniform() - 0.5) * 0.7);
    if (uniform() < 0.03) continue; // a skipped frame
    if (paused?.(t)) continue;
    const landmarks = hands.filter(({ seen }) => !seen || seen(t)).map(({ size = 150, mirror, wrist, drops, shape = (i, point) => point }) => {
      const { x, y } = wrist(t), lowered = drops(t), side = mirror ? -size : size;
      return [[0, 0], ...FINGERS.flatMap((joints, f) => joints.map(([px, py], j) => [px, py + (j / 3) * lowered[f]]))]
        .map((point, i) => shape(i, point, t))
        // Stored as the tracker reports it: a share of the picture, not mirrored.
        .map(([px, py]) => ({
          x: 1 - (x + side * px + noise * gauss()) / STAGE.width,
          y: (y + size * py + noise * gauss()) / STAGE.height,
        }));
    });
    if (mixed && uniform() < 0.5) landmarks.reverse();
    const read = fingerKeys.read({
      landmarks: uniform() < loss || unseen?.(t) ? [] : landmarks, video: STAGE, stage: STAGE,
      t: clock ? t + (2 * uniform() - 1) * clock : t,
    });
    for (const event of read.events) events.push({ ...event, f: Number(event.finger.split(':')[1]), at: t, sounds: t + (event.delay ?? 0) });
    onFrame?.(t, read.hands);
  }
  return events;
}

/** A wrist path that puts the hand centre at `centre(t)`, in stage pixels. */
export const wristFor = (centre, size = 150, mirror = false) => (t) => {
  const { x, y } = centre(t);
  return { x: x - (mirror ? -size : size) * CENTRE.x, y: y - size * CENTRE.y };
};

// ---- What a finger should play, worked out apart from the page's code ----

const WHITE_KEYS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SHARP_OF = { C: 'C#', D: 'D#', E: 'F', F: 'F#', G: 'G#', A: 'A#', B: 'C' };
export const STEP = 0.8 / 18;
/** The middle of a position (0 is C3 to G3), in stage pixels. Fractions lie between positions. */
export const middleOf = (position) => (0.1 + (position + 0.5) * STEP) * STAGE.width;

/** Name of the key of finger `f` of a right hand, thumb on the left, or of its mirror image. */
export function keyName(position, raised, f, mirror = false) {
  const index = position + (mirror ? 4 - f : f);
  const letter = WHITE_KEYS[index % 7], octave = 3 + Math.floor(index / 7);
  return raised ? SHARP_OF[letter] + (letter === 'B' ? octave + 1 : octave) : letter + octave;
}

// Free play: five notes an octave that fit together, and the black key beside each. Middle C is the eighth key.
const FREE_KEYS = ['C', 'D', 'E', 'G', 'A'], BLACK_BESIDE = { C: 'C#', D: 'D#', E: 'F#', G: 'G#', A: 'A#' };
export function freeName(position, raised, f, mirror = false) {
  const index = position + (mirror ? 4 - f : f) + 3; // from C2
  const letter = FREE_KEYS[index % 5];
  return (raised ? BLACK_BESIDE[letter] : letter) + (2 + Math.floor(index / 5));
}

export const notesOf = (events) => events.filter((e) => e.type === 'down' || e.type === 'slide');
export const between = (random, low, high) => low + (high - low) * random.uniform();
export const pick = (random, list) => list[Math.floor(random.uniform() * list.length)];

/** Which position a hand is in whose first finger has the white key `name`, thumb on the left. */
export const positionOf = (name) => Array.from({ length: 18 }, (_, p) => p).find((p) => keyName(p, false, 0) === name);

// ---- Ways to drift. Each gives how far the hand is from its start at `t`, in pixels. ----

export const still = () => () => ({ x: 0, y: 0 });

/** One of the recorded paths, `scale` times its size, forwards or backwards, mirrored or not, to and fro. */
export const recorded = (scale) => (random) => {
  const path = pick(random, RECORDED), backwards = random.uniform() < 0.5, side = random.uniform() < 0.5 ? -1 : 1;
  const length = path.at(-1)[0];
  const at = (t) => {
    let time = t % (2 * length);
    if (time > length) time = 2 * length - time;
    if (backwards) time = length - time;
    const i = Math.max(1, path.findIndex(([ms]) => ms >= time)), [[t0, x0, y0], [t1, x1, y1]] = [path[i - 1], path[i]];
    const u = (time - t0) / (t1 - t0);
    return { x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u };
  };
  const start = at(0);
  return (t) => ({ x: side * scale * (at(t).x - start.x), y: scale * (at(t).y - start.y) });
};

/** A smooth sideways wander that travels `size` pixels from end to end. */
export const slow = (size) => (random) => {
  const waves = [[14, 24, 0.8], [6, 9, 0.15], [3, 4, 0.05]].map(([low, high, share]) => (
    { pace: (2 * Math.PI) / between(random, 1000 * low, 1000 * high), height: (share * size) / 2, phase: 7 * random.uniform() }));
  const at = (t) => waves.reduce((sum, { pace, height, phase }) => sum + height * Math.sin(pace * t + phase), 0);
  const start = at(0);
  return (t) => ({ x: at(t) - start, y: 0 });
};

/**
 * How often, in %, something goes wrong. `trial(random)` returns {what: whether or how much}, and `limits` holds
 * the limit of each. A result near its limit, or over it, is decided by 4200 more trials with three other seeds
 * (R12, "Robust across seeds"), so that the tests do not depend on a lucky or unlucky seed.
 */
export function shares(trial, limits, trials = 400) {
  const sums = Object.fromEntries(Object.keys(limits).map((what) => [what, 0]));
  let total = 0;
  const repeat = (seed, count) => {
    const random = randomSource(seed);
    for (let i = 0; i < count; i++) {
      const bad = trial(random, i);
      for (const what in sums) sums[what] += Number(bad[what]);
    }
    total += count;
  };
  repeat(SEED, trials);
  const close = Object.entries(limits).some(([what, limit]) => {
    const share = sums[what] / total, error = Math.sqrt((Math.max(share, 1 / total) * (1 - share)) / total);
    return 100 * (share + 2 * error) >= limit;
  });
  if (close) for (const other of [1, 2, 3]) repeat(SEED + 1_000_003 * other, 1400);
  return Object.fromEntries(Object.entries(sums).map(([what, sum]) => [what, (100 * sum) / total]));
}

/** Collects percentages, reports the worst, and fails with every case over its limit. */
export function scoreboard(t) {
  const worst = new Map(), over = [];
  return {
    check(what, name, value, limit) {
      if (!(worst.get(what)?.value >= value)) worst.set(what, { value, limit, name });
      if (value > limit) over.push(`${what}: ${value.toFixed(1)} (limit ${limit}) ${name}`);
    },
    done() {
      for (const [what, { value, limit, name }] of worst) t.diagnostic(`worst ${what}: ${value.toFixed(2)} (limit ${limit}) ${name}`);
      assert.equal(over.length, 0, `${over.length} over the limit\n${over.join('\n')}`);
    },
  };
}
