// The targets of REQUIREMENTS.md for swipes (R30), on simulated noisy hands. `SEED=7 npm test` uses other random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIVE, INDEX, LITTLE, MIDDLE, RING, SEED, STAGE, STEP, THUMB, between, keyName, middleOf, pick, randomSource, recorded, run, scoreboard, shares, slow,
  smooth, still, wristFor,
} from './simulation.js';

const STEP_PX = STEP * STAGE.width;
const notesOf = (events) => events.filter((e) => e.type === 'down' || e.type === 'slide');
const names = (events) => notesOf(events).map((e) => e.key.name);
/** A finger that goes down at `from` and lifts at `to`. */
const press = (t, from, to) => smooth((t - from) / 100) - smooth((t - to) / 120);

/** One finger taps, its hand moves by `steps` keys, and the finger lifts and taps again. */
function swipe({ random, rate, float = 0, ...conditions }) {
  const f = pick(random, FIVE), keys = 1 + Math.floor(10 * random.uniform()), side = pick(random, [-1, 1]);
  const first = side > 0 ? Math.floor(between(random, 0, 18 - keys)) : Math.floor(between(random, keys, 18));
  const down = 700, start = down + between(random, 150, 500), ms = (1000 * keys) / rate, stop = start + ms;
  const lift = stop + between(random, 150, 400), again = lift + 350;
  const x = middleOf(first + between(random, -0.3, 0.3)), far = side * (keys + 0.1 * random.gauss()) * STEP_PX;
  const sway = (t) => press(t, down, lift);
  const events = notesOf(run({
    random, ms: again + 500, ...conditions,
    hands: [{
      wrist: wristFor((t) => ({ x: x + far * smooth((t - start) / ms) + 7.5 * sway(t), y: 460 + 15 * sway(t) })),
      drops: (t) => FIVE.map((g) => (g !== f ? 0
        : 0.45 * (press(t, down, lift) + press(t, again, again + 180)) - float * smooth((t - start) / 100) * smooth((lift - t) / 100))),
    }],
  }));
  const wanted = Array.from({ length: keys + 1 }, (_, i) => keyName(first + side * i, false, f));
  const swiped = events.filter((e) => e.at < again), next = events.find((e) => e.at >= again);
  const exact = names(swiped).join() === wanted.join();
  return {
    inexact: !exact,
    elsewhere: exact && next?.key.name !== wanted.at(-1),
    together: swiped.some((e, i) => i > 0 && e.sounds - swiped[i - 1].sounds < 5),
  };
}

test('R30 a swipe plays every key it crosses, once and in order', (t) => {
  const score = scoreboard(t);
  const quick = (random) => between(random, 5, 25), slowly = () => 3;
  for (const [name, rate, conditions, limit] of [
    ['5 to 25 keys a second', quick, {}, 2],
    ['the same at 22 fps', quick, { fps: 22 }, 3],
    ['the same at 3 px', quick, { noise: 3 }, 2],
    ['3 keys a second', slowly, {}, 5],
    ['5 to 25 keys a second, 2 % of frames lost, the finger floats up by 0.1', quick, { loss: 0.02, float: 0.1 }, 4],
    ['the same, floating up by 0.15', quick, { loss: 0.02, float: 0.15 }, 10],
  ]) {
    const { inexact, elsewhere, together } = shares((random) => swipe({ random, rate: rate(random), ...conditions }), { inexact: limit, elsewhere: 2, together: 100 }, 1000);
    score.check(`% not exact, ${name}`, '', inexact, limit);
    score.check('% whose next tap is another key than the last', name, elsewhere, 2);
    score.check('% with two keys at the same moment', name, together, 0);
  }
  score.done();
});

/** A finger held for `hold` ms on a hand that drifts along `path`. Says whether another key plays. */
function stray({ random, hold, path, ...conditions }) {
  const f = pick(random, FIVE), drift = path(random), x = middleOf(between(random, 3, 14)), { size = 150 } = conditions;
  const sway = (t) => press(t, 700, 800 + hold);
  const events = run({
    random, ms: 1200 + hold, ...conditions,
    hands: [{
      size, drops: (t) => FIVE.map((g) => (g === f ? 0.45 * sway(t) : 0)),
      wrist: wristFor((t) => ({ x: x + drift(t).x + 0.05 * size * sway(t), y: 460 + drift(t).y + 0.1 * size * sway(t) }), size),
    }],
  });
  return { stray: names(events).length > 1 };
}

test('R30 a held note stays alone unless the hand moves quickly', (t) => {
  const score = scoreboard(t), real = { size: 180, noise: 1 };
  for (const [name, path, conditions, holds, limit] of [
    ['still hand', still, {}, [200, 1000, 3000], 0.5], ['recorded x 0.5', recorded(0.5), real, [200, 1000, 3000], 0.5],
    ['slow drift of 180 px', slow(180), {}, [200, 1000, 3000], 0.5], ['recorded x 1', recorded(1), real, [200, 1000, 3000], 1],
    ['recorded x 1.2', recorded(1.2), real, [1000], 6],
  ]) {
    for (const hold of holds) {
      const { stray: share } = shares((random) => stray({ random, hold, path, ...conditions }), { stray: limit }, 600);
      score.check(`% with a stray, ${name}`, `held ${hold} ms`, share, limit);
    }
  }
  // A tap around the end of a shift.
  for (const late of [-60, 0, 50]) {
    for (const hold of [30, 80, 300]) {
      const { stray: share } = shares((random, i) => {
        const f = i % 5, steps = (1 + (i % 4)) * (i % 2 ? 1 : -1), down = 1000, ms = between(random, 250, 400), start = down - late - ms;
        const sway = (t) => press(t, down, down + 100 + hold);
        const events = run({
          random, ms: down + hold + 600,
          hands: [{
            drops: (t) => FIVE.map((g) => (g === f ? 0.45 * sway(t) : 0)),
            wrist: wristFor((t) => ({ x: middleOf(8.5) + steps * STEP_PX * smooth((t - start) / ms) + 7.5 * sway(t), y: 460 + 15 * sway(t) })),
          }],
        });
        return { stray: names(events).length > 1 };
      }, { stray: 1 }, 600);
      score.check('% with a stray, tapping as a shift ends', `${late} ms after the stop, held ${hold} ms`, share, 1);
    }
  }
  score.done();
});

/** What a quiet hand plays: `at(t)` is its place in positions and `rise(t)` how far it is raised, in hand sizes. */
const playSlowly = ({ at, rise = () => 0, drops, ms, ...rest }) => run({
  random: randomSource(SEED), noise: 0.5, ms, ...rest,
  hands: [{ drops, wrist: wristFor((t) => ({ x: middleOf(at(t)), y: 460 - 150 * rise(t) })) }],
});
const only = (f, from, to) => (t) => FIVE.map((g) => (g === f ? 0.45 * press(t, from, to) : 0));

test('R30 turning back plays the keys again, and a swipe ends at the end of the keyboard', () => {
  const there = (t) => 5 + 3 * smooth((t - 1000) / 400) - 3 * smooth((t - 1700) / 400);
  assert.deepEqual(names(playSlowly({ at: there, drops: only(INDEX, 700, 2400), ms: 3000 })),
    [5, 6, 7, 8, 7, 6, 5].map((p) => keyName(p, false, INDEX)));
  const [up, down] = [1, -1].map((side) => names(playSlowly({
    at: (t) => (side > 0 ? 12 : 5) + side * 9 * smooth((t - 1000) / 700), drops: only(MIDDLE, 700, 2100), ms: 2600,
  })));
  assert.deepEqual(up, ['C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6']);
  assert.deepEqual(down, ['C4', 'B3', 'A3', 'G3', 'F3', 'E3', 'D3', 'C3']);
});

test('R30 the finger pressed last leads and the others keep their notes', () => {
  const drops = (t) => FIVE.map((f) => 0.45 * (f === THUMB ? press(t, 700, 2300) : f === RING ? press(t, 900, 1900) : 0));
  const events = playSlowly({ at: (t) => 5 + 2 * smooth((t - 1250) / 300), drops, ms: 2900 });
  assert.deepEqual(events.map((e) => `${e.type} ${e.f} ${e.key?.name ?? ''}`.trim()), [
    `down 0 ${keyName(5, false, THUMB)}`, `down 3 ${keyName(5, false, RING)}`, `slide 3 ${keyName(6, false, RING)}`,
    `slide 3 ${keyName(7, false, RING)}`, 'up 3', 'up 0']);
});

test('R30 a swipe plays the row in force, with the touch of its tap, and moves the hand along', () => {
  const at = (t) => 4 + 3 * smooth((t - 1700) / 350);
  const drops = (t) => FIVE.map((f) => 0.45 * (f === INDEX ? press(t, 1300, 2300) : f === LITTLE ? press(t, 2700, 2900) : 0));
  const events = notesOf(playSlowly({ at, rise: (t) => 0.7 * smooth((t - 800) / 200), drops, ms: 3300 }));
  assert.deepEqual(names(events), [...[4, 5, 6, 7].map((p) => keyName(p, true, INDEX)), keyName(7, true, LITTLE)]);
  assert.equal(new Set(events.slice(0, 4).map((e) => e.speed)).size, 1);
});

test('R30 bending a held finger sideways is no swipe', () => {
  const events = run({
    random: randomSource(SEED), ms: 2000,
    hands: [{
      wrist: wristFor(() => ({ x: middleOf(6), y: 460 })), drops: only(INDEX, 700, 1700),
      shape: (i, [x, y], t) => (i >= 6 && i <= 8 ? [x + 0.2 * (i - 5) * smooth((t - 1000) / 150), y] : [x, y]),
    }],
  });
  assert.deepEqual(names(events), [keyName(6, false, INDEX)]);
});

test('R12 R17 a hand lost with a finger down lets its note go, and its later shifts are silent', () => {
  for (const [name, lost, far] of [
    ['jumps away', {}, 350], ['back far away after 100 ms', { unseen: (t) => t > 1300 && t < 1400 }, 350],
    ['back 3 keys away after 200 ms', { unseen: (t) => t > 1300 && t < 1500 }, 3 * STEP_PX],
    ['no pictures for 300 ms', { paused: (t) => t > 1300 && t < 1600 }, 0], ['no pictures for 1200 ms', { paused: (t) => t > 1300 && t < 2500 }, 0],
  ]) {
    for (let i = 0; i < 40; i++) {
      const events = run({
        random: randomSource(SEED + i), ms: 4600, ...lost,
        hands: [{
          drops: only(INDEX, 700, 2700),
          wrist: wristFor((t) => ({ x: middleOf(4) + (t > 1300 ? far : 0) + 3 * STEP_PX * smooth((t - 3500) / 300), y: 460 })),
        }],
      });
      const down = new Set();
      for (const { type, finger } of events) type === 'up' ? down.delete(finger) : down.add(finger);
      assert.equal(down.size, 0, `${name}: a finger stayed down`);
      assert.deepEqual(names(events.filter((e) => e.at > 3400)), [], `${name}: a silent shift played`);
    }
  }
});

test('R6 R30 a finger lifted before a held note is released when it is back at rest', (t) => {
  const score = scoreboard(t);
  for (const lift of [0.3, 0.4]) {
    for (const low of [0.15, 0.25]) {
      const { stuck, stray, silent } = shares((random, i) => {
        const f = i % 5, held = i % 2 ? 120 : 300, side = pick(random, [-1, 1]);
        const events = run({
          random, ms: 4300,
          hands: [{
            drops: (t) => FIVE.map((g) => (g !== f ? 0 : 0.45 * press(t, 3300, 3480)
              - lift * (smooth((t - 900) / 200) - smooth((t - 1200) / 100)) + low * (smooth((t - 1200) / 100) - smooth((t - 1300 - held) / 120)))),
            wrist: wristFor((t) => ({ x: middleOf(8) + 3 * side * STEP_PX * smooth((t - 2300) / 300), y: 460 })),
          }],
        });
        return {
          stuck: !events.some((e) => e.type === 'up' && e.at < 2200), stray: events.some((e) => e.type === 'slide'),
          silent: !events.some((e) => e.type === 'down' && e.at > 3200),
        };
      }, { stuck: 2, stray: 2, silent: 5 }, 300);
      const name = `lifted ${lift}, ${low} below rest`;
      score.check('% not released', name, stuck, 2);
      score.check('% whose next shift plays', name, stray, 2);
      score.check('% whose next tap is silent', name, silent, 5);
    }
  }
  score.done();
});
