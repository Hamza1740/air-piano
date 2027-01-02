import test from 'node:test';
import assert from 'node:assert/strict';
import { TrackingWatch } from '../watch.js';

/** Feeds frames at `fps` from `from` to `to`, and returns what the watch reports at the end. */
function run(watch, from, to, fps, hand) {
  for (let t = from; t < to; t += 1000 / fps) watch.frame(t, hand);
  return watch.problems(to);
}

test('no hand is reported after 2 s and clears when a hand is seen', () => {
  const watch = new TrackingWatch();
  watch.restart(1000);
  assert.equal(run(watch, 1000, 2900, 30, false).noHand, false);
  assert.equal(run(watch, 2900, 3100, 30, false).noHand, true);
  watch.frame(3110, true);
  assert.equal(watch.problems(3110).noHand, false);
});

test('fewer than 15 frames per second over 3 s is reported and clears on recovery', () => {
  const watch = new TrackingWatch();
  watch.restart(0);
  assert.equal(run(watch, 0, 2900, 12, true).slow, false);
  assert.equal(run(watch, 2900, 6000, 12, true).slow, true);
  assert.equal(run(watch, 6000, 9100, 20, true).slow, false);
});

/** The times at which the slow message appears or goes, checked every 250 ms like the page does. */
function slowChanges(random, to, fpsAt) {
  const watch = new TrackingWatch();
  watch.restart(0);
  const changes = [];
  let slow = false, check = 0;
  for (let t = 0; t < to;) {
    t += (1000 / fpsAt(t)) * (1 + (random() - 0.5) * 0.7);
    for (; check < t; check += 250) {
      if (watch.problems(check).slow !== slow) changes.push(check);
      slow = watch.problems(check).slow;
    }
    if (random() >= 0.03) watch.frame(t, true);
  }
  return changes;
}

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

test('the slow message does not flicker at a steady speed', () => {
  const random = seeded(Number(process.env.SEED ?? 1));
  for (let fps = 10; fps <= 25; fps += 0.5) {
    let changes = 0;
    for (let run = 0; run < 10; run++) changes += slowChanges(random, 120_000, () => fps).length;
    assert.ok(changes / 10 <= 2, `${changes / 10} changes in 2 minutes at ${fps} fps`);
  }
});

test('the slow message stays below 18 fps, and goes within 4 s of a rise from 12 to 20', () => {
  const watch = new TrackingWatch();
  watch.restart(0);
  assert.equal(run(watch, 0, 4000, 12, true).slow, true);
  assert.equal(run(watch, 4000, 14_000, 17, true).slow, true);
  assert.equal(run(watch, 14_000, 18_000, 18.5, true).slow, false);
  const random = seeded(Number(process.env.SEED ?? 1));
  let late = 0;
  for (let i = 0; i < 1000; i++) {
    const [shown, gone] = slowChanges(random, 16_000, (t) => (t < 10_000 ? 12 : 20));
    if (!(shown < 10_000 && gone <= 14_000)) late++;
  }
  // Skipped frames can bunch up: about 4 rises in 1000 stay under 18 fps for longer than 4 s.
  assert.ok(late <= 10, `${late} of 1000 rises took longer than 4 s`);
});

test('a slow first frame is not counted, but no frames at all are', () => {
  const watch = new TrackingWatch();
  watch.restart(0);
  assert.deepEqual(watch.problems(3000), { low: false, late: false, noHand: true, slow: true });
  watch.frame(5000, true);
  assert.deepEqual(watch.problems(5000), { low: false, late: false, noHand: false, slow: false });
  assert.deepEqual(watch.problems(8000), { low: false, late: false, noHand: true, slow: true }); // the camera froze
});

test('R16 a wrist below the picture for 3 s is reported once, for 6 s or until it is seen', () => {
  const said = (from, to, low) => {
    const times = [];
    for (let t = from; t < to; t += 40) {
      watch.frame(t, true, low(t));
      if (watch.problems(t).low) times.push(t);
    }
    return times;
  };
  const watch = new TrackingWatch();
  watch.start(0);
  assert.deepEqual(said(0, 2900, () => true), []);
  const shown = said(2920, 20_000, () => true);
  assert.ok(shown[0] < 3100 && shown.at(-1) > 8900 && shown.at(-1) < 9100, `${shown[0]} to ${shown.at(-1)}`);
  assert.deepEqual(said(20_000, 40_000, (t) => t > 22_000), [], 'only once');
  watch.start(40_000);
  assert.equal(said(40_000, 50_000, (t) => t < 45_000).at(-1) < 45_000, true, 'goes when the wrist is seen');
});

test('R16 slow answers of the tracker are reported once, for 6 s, and never while tracking is too slow', () => {
  const said = (from, to, took, every = 40) => {
    const times = [];
    for (let t = from; t < to; t += every) {
      watch.frame(t, true, false, took(t));
      const { late, slow } = watch.problems(t);
      assert.ok(!(late && slow));
      if (late) times.push(t);
    }
    return times;
  };
  const watch = new TrackingWatch();
  watch.start(0);
  assert.deepEqual(said(0, 20_000, (t) => (t % 3 === 0 ? 100 : 18)), [], 'a few late ones do not matter');
  watch.start(20_000);
  assert.deepEqual(said(20_000, 22_900, () => 58), []);
  const shown = said(22_920, 60_000, () => 58);
  assert.ok(shown[0] < 23_100 && shown.at(-1) > 28_900 && shown.at(-1) < 29_100, `${shown[0]} to ${shown.at(-1)}`);
  watch.start(60_000);
  assert.deepEqual(said(60_000, 70_000, () => 80, 90), [], 'too slow');
  assert.ok(said(70_000, 80_000, () => 58).length > 100, 'and afterwards');
});
