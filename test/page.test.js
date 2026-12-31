// The last step of the page (R12): runs the real main.js with a stand-in browser, moves hands in front of the
// stand-in tracker, and checks which note sounds, which key appears and when the note is released.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { frequencyOf, NOTES } from '../keyboard.js';
import { renderNote } from '../synth.js';
import { FINGERS, FIVE, INDEX, LITTLE, MIDDLE, RING, STAGE, THUMB, freeName, keyName, middleOf, smooth, wristFor } from './simulation.js';

const { width: WIDTH, height: HEIGHT } = STAGE;
const SIZE = 150, RATE = 8000;

// ---- The stand-in browser ----

let landmarks = []; // what the tracker sees
let closed = 0; // camera pictures given back
let answer; // how the page takes the tracker's answers
let toPage; // hands the page the next camera picture
let recordings = 'missing'; // or 'slow', 'broken'
let boxes = [], names = []; // on screen now: {x, y, w, h} and {name, x, y}
let order = []; // 'sound' and 'drawing', as they happen
const voices = []; // every sound started: {samples, level, delay, released, damping}
const elements = {};
const motion = { matches: false };

/** A canvas that remembers its rounded boxes and names, as long as they can be seen. */
const newPen = (canvas) => new Proxy({
  canvas,
  globalAlpha: 1,
  clearRect() { order.push('drawing'); if (canvas === elements.overlay) boxes = [], names = []; },
  roundRect(x, y, w, h) { if (this.globalAlpha > 0) boxes.push({ x, y, w, h }); },
  fillText(name, x, y) { if (this.globalAlpha > 0) names.push({ name, x, y }); },
  createLinearGradient: () => ({ addColorStop() {} }),
  createRadialGradient: () => ({ addColorStop() {} }),
}, { get: (target, name) => target[name] ?? (() => { order.push('drawing'); }) });

const element = (id) => (elements[id] ??= {
  clientWidth: WIDTH, clientHeight: HEIGHT, valueAsNumber: 5, checked: id === 'free',
  handlers: {},
  addEventListener(type, handler) { this.handlers[type] = handler; },
  classList: { toggle() {}, add() {}, remove() {} },
  getContext() { return (this.pen ??= newPen(this)); },
  play: async () => {},
});

class Node {
  connect(next) { return (this.next ??= next); }
}
const cameraTrack = { addEventListener(_, handler) { this.unplug = handler; }, stop() {} };

Object.assign(globalThis, {
  document: { getElementById: element, createElement: element, addEventListener() {} },
  addEventListener() {},
  matchMedia: () => motion,
  requestAnimationFrame() {},
  cancelAnimationFrame() {},
  Path2D: class { moveTo() {} lineTo() {} quadraticCurveTo() {} closePath() {} },
  devicePixelRatio: 1,
  AudioContext: class {
    sampleRate = RATE;
    currentTime = 0;
    resume() {}
    createBuffer(_, length) { return { length, copyToChannel(samples) { this.samples = samples; } }; }
    async decodeAudioData() { throw new Error('broken'); }
  },
  WaveShaperNode: Node,
  ConvolverNode: Node,
  BiquadFilterNode: Node,
  GainNode: class extends Node {
    gain = { setTargetAtTime: (_, at, seconds) => { this.damping = seconds; } };
    constructor(_, { gain } = {}) { super(); this.level = gain; }
  },
  AudioBufferSourceNode: class extends Node {
    constructor(_, { buffer }) { super(); this.samples = buffer.samples; }
    get level() { return this.next.next.level; }
    get damping() { return this.next.next.damping; }
    start(at) { this.released = false; this.delay = at * 1000; voices.push(this); order.push('sound'); }
    stop() { this.released = true; this.onended(); }
  },
  MediaStreamTrackProcessor: class {
    readable = { getReader: () => ({ read: () => new Promise((resolve) => { toPage = (value) => resolve({ value }); }) }) };
  },
  Worker: class { // the tracker, which answers at once
    set onmessage(handler) { answer = handler; }
    get onmessage() { return answer; }
    postMessage({ folder, now, picture }) { this.onmessage({ data: folder ? { ready: true } : { now, landmarks, picture } }); }
  },
  fetch: () => ({
    missing: Promise.resolve({ ok: false }), slow: new Promise(() => {}), broken: Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
  })[recordings],
});
console.warn = () => {}; // the page says there which recordings are missing
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: {
  getUserMedia: async () => ({ getVideoTracks: () => [cameraTrack], getTracks: () => [cameraTrack] }),
} } });
await import('../main.js');
await elements.start.handlers.click();
assert.ok(toPage, elements.message.textContent);
const choose = (piano) => { // as a click on the switch
  for (const name of ['free', 'full']) elements[name].checked = name === piano;
  elements[piano].handlers.change();
};

// ---- The player ----

/** The landmarks of a hand with its centre at x, y on the screen. `drops[f]` lowers finger f, in hand sizes. */
function hand({ x, y = 460, drops = {}, mirror = false }) {
  const wrist = wristFor(() => ({ x, y }), SIZE, mirror)();
  return [[0, 0], ...FINGERS.flatMap((joints, f) => joints.map(([px, py], j) => [px, py + (j / 3) * (drops[f] ?? 0)]))]
    .map(([px, py]) => ({ x: 1 - (wrist.x + (mirror ? -SIZE : SIZE) * px) / WIDTH, y: (wrist.y + SIZE * py) / HEIGHT }));
}

let now = 0;
/** Shows the page `ms` of video at 30 fps, where `handsAt(u)` gives the hands for u from 0 to 1. */
async function show(ms, handsAt, each = () => {}) {
  for (let t = 0; t < ms; t += 1000 / 30) {
    now += 1000 / 30;
    landmarks = handsAt(Math.min(1, (t + 1000 / 30) / ms)).map(hand);
    order = [];
    toPage({ timestamp: now * 1000, displayWidth: WIDTH, displayHeight: HEIGHT, close() { closed++; } });
    await new Promise(setImmediate);
    each();
  }
}
/** Moves one hand and its fingers from how they are in `from` to how they are in `to`. */
const move = (from, to, ms = 100, each) => show(ms, (u) => {
  const part = (a = 0, b = 0) => a + (b - a) * u;
  return [{
    ...to, x: part(from.x, to.x), y: part(from.y ?? 460, to.y ?? 460),
    drops: FIVE.map((f) => part(from.drops?.[f], to.drops?.[f])),
  }];
}, each);
const down = (...fingers) => Object.fromEntries(fingers.map((f) => [f, 0.45]));
const leave = () => show(400, () => []);

/** Names of the keys on screen. A key is taller than wide; a name's plate is not. */
const keysShown = () => boxes.filter((b) => b.h > 2 * b.w && b.w > 0.11 * SIZE)
  .map((b) => names.find((n) => Math.abs(n.x - b.x - b.w / 2) < 1 && n.y > b.y + b.h)?.name ?? 'nameless');

const STRINGS = NOTES.map((midi) => ({ midi, samples: renderNote(frequencyOf(midi), RATE) }));
const OCTAVE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nameOf = (voice) => {
  const { midi } = STRINGS.find(({ samples }) => samples.every((s, i) => s === voice.samples[i]));
  return OCTAVE[midi % 12] + (Math.floor(midi / 12) - 1);
};
const sounding = () => voices.filter((v) => !v.released).map(nameOf);
const RAISED = 460 - 0.7 * SIZE;

async function begin(piano = 'full') {
  choose(piano);
  await leave();
  await show(2500, () => []); // the last ribbons are gone
  voices.length = 0;
}

// ---- The tests ----

after(() => cameraTrack.unplug()); // or the page's timer keeps a failed run alive

test('every key: a tap sounds and shows that key alone, and lifting the finger releases it', async () => {
  const heard = new Set();
  for (const raised of [false, true]) {
    for (let i = 0; i < 22; i++) {
      const position = Math.min(i, 17), f = i - position, name = keyName(position, raised, f);
      await begin();
      const rest = { x: middleOf(position), y: raised ? RAISED : 460 }, pressed = { ...rest, drops: down(f) };
      await move({ x: rest.x }, { x: rest.x }, 400);
      await move({ x: rest.x }, rest, 200);
      await move(rest, rest, 1000);
      assert.deepEqual([sounding(), keysShown(), names], [[], [], []]);
      await move(rest, pressed);
      await move(pressed, pressed, 300);
      assert.deepEqual([sounding(), keysShown()], [[name], [name]]);
      const [box] = boxes.filter((b) => b.h > 2 * b.w);
      assert.ok(box.w <= 0.2 * SIZE && box.h <= 0.5 * SIZE, 'a key stays small');
      assert.equal(box.w < 0.15 * SIZE, name.includes('#'), 'black keys are narrower');
      await move(pressed, rest);
      await move(rest, rest, 100);
      assert.deepEqual(sounding(), [], `${name} after the lift`);
      await move(rest, rest, 300);
      assert.deepEqual([keysShown(), names], [[], []], `${name} has faded`);
      assert.equal(voices.length, 1, `${name} plays once`);
      heard.add(name);
    }
  }
  assert.equal(heard.size, 38);
});

test('no key is on screen while nothing sounds, whatever the hands do', async () => {
  await begin();
  const silent = () => assert.deepEqual([voices.length, keysShown()], [0, []]);
  const a = { x: middleOf(2) }, b = { x: middleOf(12), y: 380 };
  await move(a, a, 500, silent);
  await move(a, b, 400, silent);
  await move(b, a, 1500, silent);
});

test('the key appears in the frame of its note, under the finger, and the note starts before any drawing', async () => {
  await begin();
  const rest = { x: middleOf(5) };
  await move(rest, rest, 1200);
  let frames = 0;
  await move(rest, { ...rest, drops: down(MIDDLE) }, 100, () => {
    if (voices.length === 0 || frames++) return;
    assert.equal(order[0], 'sound');
    assert.deepEqual(keysShown(), [keyName(5, false, MIDDLE)]);
    const [box] = boxes, [tip] = [landmarks[0][12]];
    assert.ok(Math.abs(box.x + box.w / 2 - (1 - tip.x) * WIDTH) < 1);
    assert.ok(box.y > tip.y * HEIGHT && box.y < tip.y * HEIGHT + 0.12 * SIZE);
  });
  assert.ok(frames > 0);
});

test('each finger of a chord releases its own note', async () => {
  await begin();
  const rest = { x: middleOf(6) }, chord = { ...rest, drops: down(THUMB, MIDDLE, LITTLE) };
  const [low, middle, high] = [THUMB, MIDDLE, LITTLE].map((f) => keyName(6, false, f));
  await move(rest, rest, 400);
  await move(rest, chord);
  await move(chord, chord, 100);
  assert.deepEqual([sounding().sort(), keysShown().sort()], [[low, middle, high].sort(), [low, middle, high].sort()]);
  const two = { ...rest, drops: down(THUMB, LITTLE) };
  await move(chord, two);
  await move(two, two, 400);
  assert.deepEqual([sounding().sort(), keysShown().sort()], [[low, high].sort(), [low, high].sort()]);
});

test('a held note and its key stay the same when the hand drifts or is raised', async () => {
  await begin();
  const from = { x: middleOf(3) }, held = { ...from, drops: down(RING) }, moved = { x: middleOf(5), y: RAISED, drops: down(RING) };
  await move(from, from, 400);
  await move(from, held);
  await move(held, held, 100);
  const before = boxes[0].x;
  await move(held, { ...held, x: moved.x }, 4000);
  await move({ ...held, x: moved.x }, moved, 400);
  await move(moved, moved, 900);
  assert.deepEqual([sounding(), keysShown(), voices.length], [[keyName(3, false, RING)], [keyName(3, false, RING)], 1]);
  assert.equal(boxes[0].x, before);
  await move(moved, { ...moved, drops: {} });
  await move({ ...moved, drops: {} }, { ...moved, drops: {} }, 400);
  assert.deepEqual([sounding(), keysShown()], [[], []]);
  await move({ ...moved, drops: {} }, moved);
  assert.deepEqual(sounding(), [keyName(3, true, RING)]);
});

test('R30 a swipe sounds each key it crosses, one after another, and shows and holds the last', async () => {
  for (const side of [1, -1]) {
    await begin();
    const from = { x: middleOf(8) }, held = { ...from, drops: down(INDEX) }, there = { x: middleOf(8 + 5 * side), drops: down(INDEX) };
    const keys = [0, 1, 2, 3, 4, 5].map((i) => keyName(8 + i * side, false, INDEX));
    await move(from, from, 1200);
    await move(from, held);
    await move(held, held, 200);
    await move(held, there, 400);
    await move(there, there, 400);
    assert.deepEqual([voices.map(nameOf), sounding(), keysShown()], [keys, [keys.at(-1)], [keys.at(-1)]]);
    assert.ok(voices.every(({ level }) => level === voices[0].level), 'the touch of the tap');
    await move(there, { x: there.x });
    await move({ x: there.x }, { x: there.x }, 400);
    assert.deepEqual([sounding(), keysShown()], [[], []]);
  }
});

test('R30 keys that a swipe crosses in one frame sound apart, before the next frame', async () => {
  await begin();
  const from = { x: middleOf(5) }, held = { ...from, drops: down(INDEX) }, there = { x: middleOf(11), drops: down(INDEX) };
  await move(from, from, 1200);
  await move(from, held);
  await move(held, held, 200);
  await move(held, there, 70); // two frames, three keys each
  await move(there, there, 200);
  assert.deepEqual(voices.map(nameOf), [5, 6, 7, 8, 9, 10, 11].map((p) => keyName(p, false, INDEX)));
  assert.deepEqual(voices.slice(1).map(({ delay }) => Math.round(delay)), [0, 11, 22, 0, 11, 22]);
});

test('R29 free play: a note rings on after the lift, and fades when its own hand changes the row', async () => {
  await begin('free');
  const both = (a, b) => (u) => [{ x: middleOf(3), mirror: true, ...a(u) }, { x: middleOf(12), ...b(u) }];
  const still = () => ({}), tapped = (u) => ({ drops: { [INDEX]: 0.45 * (smooth(3 * u) - smooth(3 * u - 2)) } });
  const [left, right] = [freeName(3, false, INDEX, true), freeName(12, false, INDEX)];
  await show(1200, both(still, still));
  await show(400, both(tapped, tapped));
  await show(600, both(still, still));
  assert.deepEqual([sounding().sort(), keysShown(), names], [[left, right].sort(), [], []]);
  await show(300, both(still, (u) => ({ y: 460 + (RAISED - 460) * smooth(u) })));
  await show(400, both(still, () => ({ y: RAISED })));
  assert.deepEqual(sounding(), [left], 'only the raised hand lets its notes go');
  assert.ok(voices.find((v) => v.released).damping * Math.log(10 ** 1.5) <= 0.5, '30 dB within 500 ms');
  await show(400, both(still, (u) => ({ y: RAISED, ...tapped(u) })));
  await show(400, both(tapped, () => ({ y: RAISED })));
  assert.deepEqual([sounding().sort(), voices.length], [[left, freeName(12, true, INDEX)].sort(), 4]);
});

test('R29 a held note stays when its hand is raised, and is not left ringing in the wrong row', async () => {
  await begin('free');
  const rest = { x: middleOf(8) }, held = { ...rest, drops: down(MIDDLE) }, raised = { ...held, y: RAISED };
  await move(rest, rest, 1200);
  await move(rest, held);
  await move(held, raised, 300);
  await move(raised, raised, 500);
  assert.deepEqual([sounding(), voices.length], [[freeName(8, false, MIDDLE)], 1]);
  await move(raised, { ...raised, drops: {} });
  await move({ ...raised, drops: {} }, { ...raised, drops: {} }, 200);
  assert.deepEqual(sounding(), []);
});

test('R19 free play draws no key and no name, whatever is played', async () => {
  await begin('free');
  const nothing = () => assert.deepEqual([boxes, names], [[], []]);
  const a = { x: middleOf(3) }, chord = { ...a, drops: down(THUMB, MIDDLE, LITTLE) }, b = { x: middleOf(9), drops: down(THUMB, MIDDLE, LITTLE) };
  await move(a, a, 500, nothing);
  await move(a, chord, 100, nothing);
  await move(chord, chord, 300, nothing);
  await move(chord, b, 500, nothing);
  await move(b, { x: b.x, y: RAISED }, 300, nothing);
  assert.ok(voices.length > 6);
});

test('R25 missing, slow and broken recordings stop no note', async () => {
  const { Synth } = await import('../synth.js');
  for (recordings of ['missing', 'slow', 'broken']) {
    const synth = await Synth.prepare(new AudioContext(), [60], frequencyOf);
    voices.length = 0;
    const loading = synth.loadRecordings('samples');
    synth.play(60, 6);
    if (recordings !== 'slow') await loading;
    synth.play(60, 6);
    assert.deepEqual(voices.map(nameOf), ['C4', 'C4']);
  }
});

test('a key held by a finger of each hand sounds until both have lifted', async () => {
  await begin();
  // The left hand's thumb and the right hand's thumb meet on one key.
  const left = { x: middleOf(4), mirror: true }, right = { x: middleOf(8) }, both = keyName(8, false, THUMB);
  assert.equal(keyName(4, false, THUMB, true), both);
  const part = (a, b) => (u) => [{ ...left, drops: { [THUMB]: a(u) } }, { ...right, drops: { [THUMB]: b(u) } }];
  const up = () => 0, held = () => 0.45, falling = (u) => 0.45 * smooth(u), rising = (u) => 0.45 * (1 - smooth(u));
  await show(400, part(up, up));
  await show(100, part(falling, falling));
  await show(100, part(held, held));
  assert.deepEqual([new Set(sounding()), keysShown()], [new Set([both]), [both, both]]);
  await show(100, part(held, rising));
  await show(400, part(held, up));
  assert.deepEqual([sounding(), keysShown()], [[both], [both]]);
  await show(100, part(rising, up));
  await show(400, part(up, up));
  assert.deepEqual([sounding(), keysShown()], [[], []]);
});

test('R24 names show when a hand appears and after a shift, and go within 800 ms', async () => {
  await begin();
  const a = { x: middleOf(5) }, b = { x: middleOf(7) };
  const at = (position) => FIVE.map((f) => keyName(position, false, f)).sort();
  const shown = () => names.map(({ name }) => name).sort();
  await move(a, a, 200);
  assert.deepEqual([shown(), keysShown()], [at(5), []]);
  await move(a, a, 700);
  assert.deepEqual(shown(), []);
  await move(a, b, 200);
  await move(b, b, 100);
  assert.deepEqual([shown(), keysShown()], [at(7), []]);
  await move(b, b, 800);
  assert.deepEqual(shown(), []);
});

test('R27 with reduced motion a key neither sinks nor fades', async () => {
  await begin();
  motion.matches = true;
  const rest = { x: middleOf(5) }, pressed = { ...rest, drops: down(INDEX) };
  const tops = new Set();
  await move(rest, rest, 1200);
  await move(rest, pressed);
  await move(pressed, pressed, 300, () => tops.add(boxes[0].y));
  assert.equal(tops.size, 1);
  await move(pressed, rest, 100, () => assert.equal(keysShown().length, sounding().length));
  assert.deepEqual([sounding(), keysShown()], [[], []]);
  motion.matches = false;
});

test('R23 the page passes the touch on: a fast tap sounds louder than a slow one', async () => {
  const rest = { x: middleOf(5) }, pressed = { ...rest, drops: down(INDEX) };
  const levels = [];
  for (const ms of [60, 180]) {
    await begin();
    await move(rest, rest, 1200);
    await move(rest, pressed, ms);
    await move(pressed, pressed, 200);
    assert.equal(voices.length, 1);
    levels.push(voices[0].level);
  }
  const [fast, slow] = levels;
  assert.ok(fast > 1.4 * slow, `${fast} and ${slow}`); // 3 dB
});

test('R11 the sensitivity slider changes how small a tap plays', async () => {
  const rest = { x: middleOf(5) }, pressed = { ...rest, drops: { [INDEX]: 0.28 } };
  const notesAt = async (sensitivity) => {
    elements.sensitivity.valueAsNumber = sensitivity;
    elements.sensitivity.handlers.input();
    await begin();
    await move(rest, rest, 1200);
    await move(rest, pressed);
    await move(pressed, pressed, 200);
    return voices.length;
  };
  const notes = [];
  for (const sensitivity of [1, 5, 10, 5]) notes.push(await notesAt(sensitivity));
  assert.deepEqual(notes, [0, 1, 1, 1]);
});

test('a held note is released when its hand jumps away', async () => {
  await begin();
  const rest = { x: middleOf(3) }, pressed = { ...rest, drops: down(INDEX) };
  await move(rest, rest, 400);
  await move(rest, pressed);
  assert.deepEqual(sounding(), [keyName(3, false, INDEX)]);
  await move({ x: middleOf(12) }, { x: middleOf(12) }, 800);
  assert.deepEqual([sounding(), keysShown()], [[], []]);
});

test('an error in one picture still gives the picture back to the camera, and playing goes on', async () => {
  await begin();
  const rest = { x: middleOf(5) };
  await move(rest, rest, 400);
  const before = closed;
  landmarks = [null];
  assert.throws(() => answer({ data: { now: (now += 33), landmarks, picture: { displayWidth: WIDTH, displayHeight: HEIGHT, close() { closed++; } } } }), TypeError);
  assert.equal(closed, before + 1);
  await move(rest, { ...rest, drops: down(INDEX) });
  assert.deepEqual(sounding(), [keyName(5, false, INDEX)]);
});

test('a held note is released when the hand is lost, and when the camera is unplugged', async () => {
  const rest = { x: middleOf(5) }, pressed = { ...rest, drops: down(INDEX) };
  for (const end of [async () => { await leave(); await show(400, () => []); }, () => cameraTrack.unplug()]) {
    await begin();
    await move(rest, rest, 400);
    await move(rest, pressed);
    assert.deepEqual(sounding(), [keyName(5, false, INDEX)]);
    await end();
    assert.deepEqual([sounding(), keysShown()], [[], []]);
  }
});
