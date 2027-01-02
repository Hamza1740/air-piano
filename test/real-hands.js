// The player's own hands, recorded while they swept and tapped (R32), and how well a program follows them.
//
// The recordings lie in real-hands/, made by record/shorten.mjs. They show how somebody's hands move. The player has
// agreed that they are published with the project, as test data. Without that folder `RECORDINGS` is empty and the tests say that they were skipped.
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { STEP } from './simulation.js';

export const POINTS = [0, 4, 5, 8, 9, 12, 13, 16, 17, 20]; // the points of a hand that are kept: those that the program reads

/** Parts that only the reviewer looks at, so that nothing is tuned on them. `KEPT=1 npm test` judges them too. */
export const KEPT = process.env.KEPT === '1';
const isKept = (recording, step, t) => ({ first: step === 'medium', second: step === 'slow', third: t >= 8800 })[recording];

const FOLDER = new URL('./real-hands/', import.meta.url);
const PLACES = Array.from({ length: 21 }, (_, i) => POINTS.findIndex((point) => point >= i)); // a point that is left out lies on the next one

/** [name, steps], where a step is {name, piano, stage, frames: {t, hands}[]}, with t in ms from its first beat on. */
export const RECORDINGS = ['first', 'second', 'third'].filter((name) => existsSync(new URL(`${name}.json.gz`, FOLDER))).map((recording) => [
  recording,
  JSON.parse(gunzipSync(readFileSync(new URL(`${recording}.json.gz`, FOLDER)))).map(({ frames, go, ...step }) => ({
    ...step, go,
    frames: frames.map(([time, ...hands]) => ({
      t: time / 10 - go, hands: hands.map((hand) => PLACES.map((i) => ({ x: hand[2 * i] / 1e5, y: hand[2 * i + 1] / 1e5 }))),
    })).filter(({ t }) => KEPT || !isKept(recording, step.name, t)),
  })).filter(({ frames }) => frames.length),
]);

/** Where the centre of a hand is, in keys, how large it is, and how far each fingertip is below the centre, in hand sizes. */
export function measure(hand) {
  const points = hand.map(({ x, y }) => ({ x: ((1 - x) * 16) / 9, y })), palm = [0, 5, 9, 13, 17].map((i) => points[i]); // in picture heights
  const centre = { x: palm.reduce((sum, p) => sum + p.x, 0) / 5, y: palm.reduce((sum, p) => sum + p.y, 0) / 5 };
  const far = (a, b) => Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y);
  const size = Math.max(far(0, 9), 1.25 * far(5, 17));
  return { key: ((centre.x * 9) / 16 - 0.1) / STEP - 0.5, low: [4, 8, 12, 16, 20].map((i) => (points[i].y - centre.y) / size) };
}

const part = (values, share) => values.toSorted((a, b) => a - b)[Math.floor(share * values.length)];
export const TRAVELS = 3 / 1000; // keys per ms: a slower hand has not set off yet, or has arrived

/**
 * The sweeps in `frames` of {t, hand, slides}, where `hand` is what `measure` says of the hand that moves, if it is there,
 * and `slides` how many keys a swipe played. A sweep is {from, to, keys, rate, depth, played}: when it began and ended, how
 * many keys the hand went, how many a second, how deep the finger was down that was deepest, and how many keys played up
 * to `late` ms after it. `faster` is how much faster than in life the hand moves.
 */
export function sweepsIn(frames, { faster = 1, late = 0 } = {}) {
  const seen = frames.filter(({ hand }) => hand), sweeps = [];
  const rest = [0, 1, 2, 3, 4].map((f) => part(seen.map(({ hand }) => hand.low[f]), 0.15));
  const speed = (a, b) => Math.abs(seen[b].hand.key - seen[a].hand.key) / (seen[b].t - seen[a].t);
  for (let i = 0; i < seen.length - 1;) {
    const side = Math.sign(seen[i + 1].hand.key - seen[i].hand.key) || 1, way = (j) => side * seen[j].hand.key;
    let last = i;
    for (let j = i + 1; j < seen.length && way(j) > way(last) - 0.4 && seen[j].t - seen[j - 1].t < 400 / faster; j++) if (way(j) > way(last)) last = j;
    let a = i, b = last;
    while (a < b && speed(a, a + 1) < TRAVELS) a++;
    while (b > a && speed(b - 1, b) < TRAVELS) b--;
    const keys = way(b) - way(a), on = seen.slice(a, b + 1), { t: from } = seen[a], { t: to } = seen[b];
    const fastest = Math.max(...on.slice(1).map((_, k) => speed(a + k, a + k + 1)));
    if (keys >= 5 && fastest < 0.045 * faster) { // faster than that is another hand
      const depth = Math.max(...[1, 2, 3, 4].map((f) => part(on.map(({ hand }) => hand.low[f]), 0.5) - rest[f]));
      const played = frames.filter(({ t }) => t >= from && t <= to + late).reduce((sum, { slides }) => sum + slides, 0);
      sweeps.push({ from, to, keys, rate: (1000 * keys) / (to - from), depth, played });
    }
    i = Math.max(last, i + 1);
  }
  return sweeps;
}
export const isPressed = ({ depth }) => depth >= 0.4;
export const isComplete = ({ keys, played }) => played >= keys - 1.5;

/** Shows the `frames` of a step to `fingerKeys`, `offset` ms later: [{t, hand, events, slides}]. */
export function replay(fingerKeys, { piano, stage }, frames, offset) {
  fingerKeys.piano = piano;
  let last;
  return frames.map(({ t, hands }) => {
    const { events } = fingerKeys.read({ landmarks: hands, video: { width: 1280, height: 720 }, stage, t: t + offset });
    const away = ({ key }) => Math.abs(key - (last ?? key));
    const [hand] = hands.map(measure).sort((a, b) => away(a) - away(b));
    last = hand?.key ?? last;
    return { t, hand, events, slides: events.filter(({ type }) => type === 'slide').length };
  });
}
