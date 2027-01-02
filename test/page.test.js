// The last step of the page (R12): runs the real main.js with a stand-in browser, moves hands in front of the
// stand-in tracker, and checks which note sounds, which key appears and when the note is released.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { frequencyOf, NOTES } from '../keyboard.js';
import { renderNote } from '../synth.js';
import { FINGERS, FIVE, INDEX, LITTLE, MIDDLE, RING, STAGE, STEP, THUMB, freeName, keyName, middleOf, smooth, wristFor } from './simulation.js';

const { width: WIDTH, height: HEIGHT } = STAGE;
const SIZE = 150, RATE = 8000;

// ---- The stand-in browser ----

let landmarks = []; // what the tracker sees
let closed = 0; // camera pictures given back
let answer; // how the page takes the tracker's answers
let worker; // the tracker now running, {takes: ms for a picture, or undefined if it hangs, ended}
let toPage; // hands the page the next camera picture
let recordings = 'missing'; // or 'slow', 'broken'
let boxes = [], names = []; // on screen now: {x, y, w, h} and {name, x, y}
let order = []; // 'sound' and 'drawing', as they happen
const voices = []; // every sound started: {samples, level, startsAt, delay, released, dampedAt, damping, endsAt}, in s but for the delay
const elements = {};
const motion = { matches: false }, touch = { matches: false };
const locks = []; // every time the page asked for the screen to stay on
const documentHandlers = {};
let now = 0; // the time of the video, in ms, by which the sound goes too,
let behind = 0; // so many ms behind it

// The page's own clock, which can be moved on.
const clock = performance.now.bind(performance);
let skipped = 0;
performance.now = () => clock() + skipped;
const pageChecks = () => new Promise((resolve) => setTimeout(resolve, 300)); // it looks for trouble every 250 ms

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
  document: { getElementById: element, createElement: element, hidden: false, addEventListener(type, handler) { documentHandlers[type] = handler; } },
  addEventListener() {},
  matchMedia: (query) => (query.includes('pointer') ? touch : motion),
  requestAnimationFrame() {},
  cancelAnimationFrame() {},
  Path2D: class { moveTo() {} lineTo() {} quadraticCurveTo() {} closePath() {} },
  devicePixelRatio: 1,
  AudioContext: class {
    sampleRate = RATE;
    get currentTime() { return (now - behind) / 1000; }
    resume() {}
    createBuffer(_, length) { return { length, copyToChannel(samples) { this.samples = samples; } }; }
    async decodeAudioData() { throw new Error('broken'); }
  },
  WaveShaperNode: Node,
  ConvolverNode: Node,
  BiquadFilterNode: Node,
  GainNode: class extends Node {
    gain = { cancelScheduledValues() {}, setTargetAtTime: (_, at, seconds) => { Object.assign(this, { dampedAt: at, damping: seconds }); } };
    constructor(_, { gain } = {}) { super(); this.level = gain; }
  },
  AudioBufferSourceNode: class extends Node {
    constructor(_, { buffer }) { super(); this.samples = buffer.samples; }
    get level() { return this.next.next.level; }
    get damping() { return this.next.next.damping; }
    get dampedAt() { return this.next.next.dampedAt; }
    start(at) { Object.assign(this, { released: false, startsAt: at, delay: at * 1000 - now + behind }); voices.push(this); order.push('sound'); }
    stop(at) { this.released = true; this.endsAt = at; }
  },
  MediaStreamTrackProcessor: class {
    readable = { getReader: () => ({ read: () => new Promise((resolve) => { toPage = (value) => resolve({ value }); }) }) };
  },
  Worker: class { // the tracker
    takes = 0;
    constructor() { worker = this; }
    terminate() { this.ended = true; }
    set onmessage(handler) { answer = handler; }
    get onmessage() { return answer; }
    postMessage({ folder, now, picture }) {
      if (this.takes === undefined) return;
      skipped += this.takes;
      this.onmessage({ data: folder ? { ready: true } : { now, landmarks, picture } });
    }
  },
  fetch: () => ({
    missing: Promise.resolve({ ok: false }), slow: new Promise(() => {}), broken: Promise.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
  })[recordings],
});
console.warn = () => {}; // the page says there which recordings are missing
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: {
  getUserMedia: async () => ({ getVideoTracks: () => [cameraTrack], getTracks: () => [cameraTrack] }),
}, audioSession: {}, wakeLock: { request: async () => { const lock = { release() { this.released = true; } }; locks.push(lock); return lock; } } } });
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

/** Shows the page `ms` of video at 30 fps, where `handsAt(u)` gives the hands for u from 0 to 1. */
async function show(ms, handsAt, each = () => {}) {
  for (let t = 0; t < ms; t += 1000 / 30) {
    now += 1000 / 30;
    for (const voice of voices.filter(({ endsAt }) => endsAt <= now / 1000)) voice.onended();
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
    const loudness = voices.map(({ level }) => 20 * Math.log10(level));
    assert.ok(loudness.every((db, i) => i === 0 || Math.abs(db - loudness[i - 1]) <= 1), `${loudness}`);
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
  assert.ok(voices.find((v) => v.released).damping <= FADED);
  await show(400, both(still, (u) => ({ y: RAISED, ...tapped(u) })));
  await show(400, both(tapped, () => ({ y: RAISED })));
  assert.deepEqual([sounding().sort(), voices.length], [[left, freeName(12, true, INDEX)].sort(), 4]);
});

const FADED = 0.5 / Math.log(10 ** 1.5); // the slowest damping, as a time constant in s, that takes off 30 dB within 500 ms

test('R31 free play: the keys that a sweep has left fade gently, and at once when the hand is raised', async () => {
  await begin('free');
  const from = { x: middleOf(5) }, held = { ...from, drops: down(INDEX) }, there = { x: middleOf(11), drops: down(INDEX) }, last = freeName(11, false, INDEX);
  await move(from, from, 1200);
  await move(from, held);
  await move(held, there, 250);
  await move(there, there, 200);
  await move(there, { x: there.x });
  await move({ x: there.x }, { x: there.x }, 100);
  assert.deepEqual([voices.length, sounding()], [7, [last]], 'only the last key rings on');
  assert.ok(voices.slice(0, -1).every(({ damping }) => damping > 0.3 && damping < 0.4), `${voices.map(({ damping }) => damping)}`);
  assert.ok(voices.slice(0, -1).every(({ dampedAt }, i) => Math.abs(dampedAt - voices[i + 1].startsAt) < 1e-6), 'each until the next one sounds');
  await move({ x: there.x }, { x: there.x, y: RAISED }, 300);
  assert.ok(voices.every(({ damping }) => damping <= FADED), `${voices.map(({ damping }) => damping)}`);
});

test('R31 the keys of a glissando sound apart when the tracker answers now early, now late', async () => {
  await begin();
  const from = { x: middleOf(1) }, held = { ...from, drops: down(INDEX) }, there = { x: middleOf(17), drops: down(INDEX) };
  const jitter = () => { behind = behind ? 0 : 25; };
  await move(from, from, 1200);
  await move(from, held);
  await move(held, there, 300, jitter);
  await move(there, there, 200, jitter);
  behind = 0;
  assert.equal(voices.length, 17);
  const gaps = voices.slice(1).map(({ startsAt }, i) => 1000 * (startsAt - voices[i].startsAt));
  assert.ok(Math.min(...gaps) >= 9.99, `${gaps.map(Math.round)}`);
});

/** A finger sweeps to the right at 20 keys a second, and after 6 keys its hand is no longer seen. */
async function loseHand(piano) {
  await begin(piano);
  const from = { x: middleOf(1) }, held = { ...from, drops: down(INDEX) }, there = { x: middleOf(7), drops: down(INDEX) };
  await move(from, from, 1200);
  await move(from, held);
  await move(held, there, 300);
  return { seen: voices.length, there };
}

test('R31 a sweep goes on with sound and light while its hand is unseen, and then lets its last key go', async () => {
  const { seen } = await loseHand('full');
  assert.ok(seen >= 6);
  const places = new Map(); // of each lit key
  await show(330, () => [], () => { for (const [i, name] of keysShown().entries()) places.set(name, boxes.filter((b) => b.h > 2 * b.w)[i].x); });
  const heard = voices.map(nameOf);
  assert.ok(heard.length >= seen + 2 && heard.length <= seen + 4, `${seen} keys seen, ${heard.length - seen} unseen`);
  assert.deepEqual(heard, heard.map((_, i) => keyName(1 + i, false, INDEX)), 'no key is left out');
  assert.deepEqual(sounding(), [heard.at(-1)]);
  // Of two keys in one picture only the second is drawn. Each lies one step to the right of the one before.
  const starts = heard.slice(seen).flatMap((name, i) => (places.has(name) ? [places.get(name) - i * STEP * WIDTH] : []));
  assert.ok(starts.length >= 2 && Math.max(...starts) - Math.min(...starts) < 1, `${starts}`);
  await show(500, () => []);
  assert.deepEqual([sounding(), keysShown(), voices.length], [[], [], heard.length], 'the hand never came back');
  assert.equal(elements.panel.hidden, true, 'the page goes on');
});

test('R31 a hand that is seen again behind the keys that ran on plays none of them twice', async () => {
  const { seen, there } = await loseHand('free');
  await show(250, () => []);
  const ahead = voices.length;
  assert.ok(ahead > seen);
  await move(there, there, 300);
  assert.equal(voices.length, ahead, 'it waits on the last key');
  await move(there, { ...there, x: middleOf(10) }, 200);
  const heard = voices.map(nameOf);
  assert.deepEqual(heard, heard.map((_, i) => freeName(1 + i, false, INDEX)));
  assert.ok(heard.length >= ahead + 2);
  await move({ ...there, x: middleOf(10) }, { x: middleOf(10) });
  await show(600, () => [{ x: middleOf(10) }]);
  assert.deepEqual(sounding(), [heard.at(-1)], 'the last key rings');
});

test('R31 no note is stuck or runs on when the page is hidden or the camera stops while the hand is unseen', async () => {
  for (const back of [true, false]) {
    await loseHand('full');
    await show(200, () => []);
    const before = voices.length;
    document.hidden = true;
    documentHandlers.visibilitychange();
    now += 5000; // no pictures
    document.hidden = false;
    documentHandlers.visibilitychange();
    await show(100, () => (back ? [{ x: middleOf(9), drops: down(INDEX) }] : []));
    assert.deepEqual([sounding(), voices.length], [[], before]);
  }
  await loseHand('free');
  await show(200, () => []);
  const before = voices.length;
  cameraTrack.unplug();
  assert.deepEqual([sounding(), voices.length], [[], before]);
  await elements.start.handlers.click();
  await show(400, () => []);
  assert.deepEqual([sounding(), voices.length], [[], before]);
});

test('R31 a lift or a release does not silence a key that is still to sound', async () => {
  const { Synth } = await import('../synth.js');
  const synth = await Synth.prepare(new AudioContext(), [60], frequencyOf);
  voices.length = 0;
  synth.play(60, 6, 50);
  synth.release(60);
  assert.ok(voices[0].dampedAt >= voices[0].startsAt && voices[0].endsAt > voices[0].startsAt + 0.5);
  synth.release(60, 0, 0.1);
  assert.equal(voices[0].damping, 0.1, 'a note that fades can still be told to fade faster');
});

test('R29 black keys that a hand left ringing fade when it comes back on the white ones', async () => {
  await begin('free');
  const left = { x: middleOf(3), mirror: true }, right = { x: middleOf(12) }, tapped = (u) => ({ drops: { [INDEX]: 0.45 * (smooth(3 * u) - smooth(3 * u - 2)) } });
  await show(1200, () => [left, right]);
  await show(300, (u) => [{ ...left, y: 460 + (RAISED - 460) * smooth(u) }, right]);
  await show(300, () => [{ ...left, y: RAISED }, right]);
  await show(400, (u) => [{ ...left, y: RAISED, ...tapped(u) }, { ...right, ...tapped(u) }]);
  await show(300, () => [{ ...left, y: RAISED }, right]);
  await show(1500, () => [right]);
  const [black, white] = [freeName(3, true, INDEX, true), freeName(12, false, INDEX)];
  assert.deepEqual(sounding().sort(), [black, white].sort());
  await show(100, () => [left, right]);
  assert.deepEqual(sounding(), [white], 'the other hand keeps its note');
  assert.ok(voices.find((v) => v.released).damping <= FADED);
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

test('R16 the page says to plug the device in when the tracker answers late', async () => {
  await begin();
  const rest = { x: middleOf(5) }, slower = { takes: 60 };
  await move(rest, rest, 400);
  await pageChecks();
  assert.equal(elements.trouble.textContent, '');
  Object.assign(worker, slower);
  await move(rest, rest, 2200);
  await pageChecks();
  worker.takes = 0;
  assert.equal(elements.trouble.textContent, 'The sound comes a little late. Close other programs, and plug the device in if it runs on battery.');
});

test('R9 a tracker that hangs or dies is ended, and a retry plays again with a new one', async () => {
  const rest = { x: middleOf(5) }, pressed = { ...rest, drops: down(INDEX) };
  const play = async () => {
    await begin();
    await move(rest, rest, 400);
    await move(rest, pressed);
    assert.deepEqual(sounding(), [keyName(5, false, INDEX)]);
  };
  const stopped = () => assert.deepEqual([sounding(), elements.message.textContent, elements.panel.hidden, worker.ended], [[], 'Hand tracking stopped working. Try again.', false, true]);
  await play();
  worker.takes = undefined;
  await move(pressed, pressed, 60);
  skipped += 2500;
  await pageChecks();
  assert.equal(worker.ended, undefined, 'it still has time');
  Object.assign(document, { hidden: true });
  skipped += 60_000;
  await pageChecks();
  Object.assign(document, { hidden: false });
  documentHandlers.visibilitychange();
  await pageChecks();
  assert.equal(worker.ended, undefined, 'a hidden page does not count');
  skipped += 3000;
  await pageChecks();
  stopped();
  // Dying is noticed at once.
  await elements.start.handlers.click();
  await play();
  worker.onerror({});
  stopped();
  // The first picture may take longer.
  await elements.start.handlers.click();
  worker.takes = undefined;
  await move(rest, rest, 60);
  skipped += 9000;
  await pageChecks();
  assert.equal(worker.ended, undefined);
  // Unplugging the camera meanwhile leaves no busy tracker behind.
  cameraTrack.unplug();
  await elements.start.handlers.click();
  await play();
});

test('R9 a browser that gives a page no camera pictures of its own, such as Firefox, plays from the video', async () => {
  const { MediaStreamTrackProcessor } = globalThis, rest = { x: middleOf(5) };
  cameraTrack.unplug();
  delete globalThis.MediaStreamTrackProcessor;
  globalThis.VideoFrame = class { displayWidth = WIDTH; displayHeight = HEIGHT; close() { closed++; } };
  elements.video.requestVideoFrameCallback = (callback) => { toPage = () => callback(now); };
  await elements.start.handlers.click();
  await begin();
  await move(rest, rest, 400);
  await move(rest, { ...rest, drops: down(INDEX) });
  assert.deepEqual(sounding(), [keyName(5, false, INDEX)]);

  // Pictures that cannot be read at all stop the page with a message.
  cameraTrack.unplug();
  const { error } = console;
  console.error = () => {};
  elements.video.requestVideoFrameCallback = () => { throw new TypeError('no pictures'); };
  await elements.start.handlers.click();
  await new Promise(setImmediate);
  console.error = error;
  assert.match(elements.message.textContent, /pictures could not be read/);
  assert.equal(elements.panel.hidden, false);

  Object.assign(globalThis, { MediaStreamTrackProcessor });
  await elements.start.handlers.click();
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

test('a phone is asked to lie on its side, its screen stays on, and its silent switch does not mute the piano', async () => {
  const stage = elements.stage, { clientWidth, clientHeight } = stage;
  if (!elements.panel.hidden) await elements.start.handlers.click();
  await pageChecks();
  assert.doesNotMatch(elements.trouble.textContent, /on its side/);
  Object.assign(stage, { clientWidth: 390, clientHeight: 844 });
  await pageChecks();
  assert.doesNotMatch(elements.trouble.textContent, /on its side/, 'a narrow window of a laptop');
  touch.matches = true;
  await pageChecks();
  assert.match(elements.trouble.textContent, /^Turn your phone on its side\./);
  Object.assign(stage, { clientWidth: 844, clientHeight: 390 });
  await pageChecks();
  assert.doesNotMatch(elements.trouble.textContent, /on its side/);
  Object.assign(stage, { clientWidth, clientHeight });
  touch.matches = false;
  assert.equal(navigator.audioSession.type, 'playback');

  const count = locks.length;
  documentHandlers.visibilitychange(); // the page is seen again: the browser had let the screen go
  await pageChecks();
  assert.equal(locks.length, count + 1);
  cameraTrack.unplug();
  assert.ok(locks.at(-1).released, 'the screen may turn off once nobody plays');
});
