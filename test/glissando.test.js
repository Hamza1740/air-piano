// The targets of REQUIREMENTS.md for glissandi (R31), on simulated noisy hands. `SEED=7 npm test` uses other random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loudnessOf } from '../synth.js';
import {
  FIVE, INDEX, SEED, STAGE, STEP, THUMB, between, freeName, keyName, middleOf, notesOf, pick, press, randomSource, run, scoreboard, shares, smooth, wristFor,
} from './simulation.js';

const STEP_PX = STEP * STAGE.width;

/** The share of a sweep that is done after the share `u` of its time. It speeds up and slows down over a fifth each. */
function glide(u) {
  if (u <= 0 || u >= 1) return Math.min(1, Math.max(0, u));
  const top = 1 / 0.8;
  return u < 0.2 ? (top * u * u) / 0.4 : u > 0.8 ? 1 - (top * (1 - u) ** 2) / 0.4 : top * (u - 0.1);
}

/**
 * A finger goes down, its hand sweeps over `keys` keys, and back if `back`, and the finger lifts and taps again.
 * `gap` is how long the hand is unseen in the sweep, `float` how far the finger rises, and `arc` how far the hand does,
 * in pixels. With `bent` the tracker bends the hand for a moment, as it does in a blurred picture: the finger seems to
 * lift and the thumb, or the index finger, to tap. With `twisted` it puts the knuckles in wrong places. `late` is how long after its crossing each key sounds, and `second` when the second one does.
 */
function sweep({ random, i, rate, keys = 18, wait = [0, 120], stay = 0, back, gap, float = 0, arc = 0, bent, twisted, raised = false, ...conditions }) {
  const f = i % 5, piano = i % 2 ? 'free' : 'full', mirror = i % 4 > 1, side = pick(random, [-1, 1]), steps = keys - 1;
  const first = keys === 18 ? (side > 0 ? 0 : 17) : Math.floor(side > 0 ? between(random, 0, 18 - steps) : between(random, steps, 18));
  const down = 1500, start = down + between(random, ...wait), ms = (1000 * steps) / between(random, ...rate);
  const end = start + (back ? 2 * ms + stay : ms), lift = end + between(random, 100, 300), again = lift + 400;
  const place = (t) => glide((t - start) / ms) - (back ? glide((t - start - ms - stay) / ms) : 0);
  const lost = Math.max(down + 150, start + between(random, 0.1, 0.9) * ms);
  const bend = start + between(random, 0.3, 0.7) * ms, other = f === THUMB ? INDEX : THUMB;
  const seemed = (t, g) => (!bent || t < bend ? 0 : g === f && t < bend + 30 ? -0.35 : g === other && t < bend + 70 ? 0.3 : 0);
  const shape = (k, [x, y], t) => (twisted && t >= bend && t < bend + 60 && [5, 9].includes(k) ? [x + 0.5, y + 0.4] : [x, y]);
  const events = notesOf(run({
    random, piano, ms: again + 400, ...conditions, unseen: gap && ((t) => t > lost && t < lost + gap),
    hands: [{
      mirror, shape,
      wrist: wristFor((t) => ({
        x: middleOf(first) + side * steps * STEP_PX * place(t),
        y: 470 - (raised ? 105 * smooth((t - 900) / 250) : 0) - arc * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - start) / (end - start)))),
      }), 150, mirror),
      drops: (t) => FIVE.map((g) => seemed(t, g) + (g !== f ? 0
        : 0.45 * (press(t, down, lift) + press(t, again, again + 180)) - float * smooth((t - start) / 100) * smooth((lift - t) / 100))),
    }],
  }));
  const there = Array.from({ length: keys }, (_, k) => (piano === 'free' ? freeName : keyName)(first + side * k, raised, f, mirror));
  const wanted = back ? [...there, ...there.slice(0, -1).reverse()] : there;
  const swept = events.filter((e) => e.at < again), heard = swept.map((e) => e.key.name), exact = heard.join() === wanted.join();
  const crossed = (k) => { // when the hand is halfway to key k
    let from = start, to = start + ms;
    for (let n = 0; n < 30; n++) steps * place((from + to) / 2) < k - 0.5 ? from = (from + to) / 2 : to = (from + to) / 2;
    return from;
  };
  return {
    inexact: !exact,
    wrong: heard.slice(0, keys).join() !== wanted.join() || heard.length > keys + 2, // not every key in order, or more than two after them
    short: heard.length < keys && heard.join() === wanted.slice(0, heard.length).join(),
    missing: Math.max(0, 1 - heard.length / keys),
    elsewhere: exact && events.find((e) => e.at >= again)?.key.name !== wanted.at(-1),
    together: swept.some((e, k) => k > 0 && e.sounds - swept[k - 1].sounds < 5),
    late: exact && !back ? swept.slice(1).map((e, k) => e.sounds - crossed(k + 1)) : [],
    second: exact ? swept[1].sounds - start : undefined,
    loudness: exact ? swept.map((e) => loudnessOf(e.speed)) : [],
  };
}

const share = (values, part) => values.toSorted((a, b) => a - b)[Math.floor(part * values.length)];

test('R31 a glissando plays every key once, in order and in time', (t) => {
  const score = scoreboard(t);
  for (const [name, conditions, limit, times] of [
    ['10-25 keys a second', { rate: [10, 25] }, 2],
    ['the same over 6 steps', { rate: [10, 25], keys: 7 }, 2],
    ['25-40 keys a second', { rate: [25, 40] }, 2, [40, 75, 135]],
    ['40-60 keys a second', { rate: [40, 60] }, 2, [45, 75, 100]],
    ['the same at 22 fps', { rate: [40, 60], fps: 22 }, 3],
    ['25-60 keys a second at 3 px', { rate: [25, 60], noise: 3 }, 2],
    ['25-60 keys a second on the raised row', { rate: [25, 60], raised: true }, 2],
    ['150 to 500 ms after the press', { rate: [25, 60], wait: [150, 500] }, 2],
    ['there and back', { rate: [20, 50], back: true }, 2],
    ['there and back with a stop', { rate: [20, 50], back: true, stay: 100 }, 2],
    ['there and back over 5 keys', { rate: [10, 30], back: true, keys: 5 }, 2],
    ['unseen for 70 ms', { rate: [20, 60], gap: 70 }, 5],
    ['5 % of the pictures lost', { rate: [20, 60], loss: 0.05 }, 5],
    ['the finger floats up by 0.15', { rate: [20, 60], float: 0.15 }, 10],
    ['the hand is bent for a moment', { rate: [25, 50], bent: true }, 5],
    ['the same at 10-20 keys a second', { rate: [10, 20], bent: true }, 5],
    ['the palm is twisted for a moment', { rate: [10, 40], twisted: true }, 5],
    ['the hand rises by 100 px on the way', { rate: [20, 60], arc: 100 }, 2],
    ['the hand dips by 60 px on the way', { rate: [20, 60], arc: -60 }, 2],
  ]) {
    const late = [], second = [];
    const { inexact, together } = shares((random, i) => {
      const result = sweep({ random, i, ...conditions });
      late.push(...result.late);
      if (result.second !== undefined) second.push(result.second);
      return result;
    }, { inexact: limit, together: 100 }, 1200);
    t.diagnostic(`${name}: ${(100 - inexact).toFixed(1)} % exact`);
    score.check('% not exact', name, inexact, limit);
    score.check('% with two keys at the same moment', name, together, 0);
    if (!times) continue;
    score.check(`ms late, median, ${name}`, '', share(late, 0.5), times[0]);
    score.check(`ms late, 95 %, ${name}`, '', share(late, 0.95), times[1]);
    score.check(`ms to the second key, median, ${name}`, '', share(second, 0.5), times[2]);
  }
  score.done();
});

test('R31 a glissando goes on while its hand is unseen, and hardly further than the hand', (t) => {
  const score = scoreboard(t);
  for (const [gap, limit] of [[150, 10], [220, 17]]) {
    const { wrong, short } = shares((random, i) => sweep({ random, i, rate: [20, 60], gap }), { wrong: limit, short: 5 }, 1200);
    score.check(`% without every key in order and at most two more, unseen for ${gap} ms`, '', wrong, limit);
    score.check(`% that stop before the last key, unseen for ${gap} ms`, '', short, 5);
  }
  const { missing } = shares((random, i) => sweep({ random, i, rate: [15, 30], gap: 600 }), { missing: 35 }, 1200);
  score.check('% of the keys missing, unseen for 600 ms', '', missing, 35);
  score.done();
});

test('R31 one picture in which the finger seems to lift does not end a sweep, after a bent one or at a turn', (t) => {
  const score = scoreboard(t);
  for (const atTurn of [false, true]) {
    const { ended } = shares((random, i) => {
      const f = i % 5, ms = 9000 / between(random, 10, 20), start = 1600, pause = between(random, 200, 600), turn = start + ms + pause;
      const trouble = atTurn ? between(random, start + ms + 100, turn) : start + between(random, 0.3, 0.6) * ms;
      let pictures = 0; // since the trouble began
      const seems = () => pictures === (atTurn ? 1 : 2);
      const events = run({
        random, ms: turn + ms + 200, piano: 'free',
        hands: [{
          seen: (t) => { if (t > trouble) pictures++; return true; },
          shape: (k, [x, y]) => (!atTurn && pictures === 1 && [5, 9].includes(k) ? [x + 0.5, y + 0.4] : [x, y]),
          wrist: wristFor((t) => ({ x: middleOf(4 + 9 * (glide((t - start) / ms) - glide((t - turn) / ms))), y: 470 })),
          drops: (t) => FIVE.map((g) => (g === f ? (seems() ? 0.05 : 0.45) * smooth((t - 1500) / 100) : 0)),
        }],
      });
      return { ended: events.some((e) => e.type === 'up') };
    }, { ended: 5 }, 600);
    score.check(`% in which the finger is let go, ${atTurn ? 'at a turn' : 'after a bent picture'}`, '', ended, 5);
  }
  score.done();
});

test('R31 after a glissando the next tap plays its last key', (t) => {
  const score = scoreboard(t);
  for (const conditions of [{ rate: [20, 60] }, { rate: [20, 50], back: true }]) {
    const { elsewhere } = shares((random, i) => sweep({ random, i, ...conditions }), { elsewhere: 2 }, 1200);
    score.check('% whose next tap is another key than the last', conditions.back ? 'there and back' : 'one way', elsewhere, 2);
  }
  score.done();
});

test('R31 after a glissando that ran on unseen the next tap plays the key under the finger', (t) => {
  const { elsewhere } = shares((random, i) => {
    const f = i % 5, start = 1600, rate = between(random, 14, 21), end = start + 8000 / rate, seed = Math.floor(1e9 * random.uniform());
    const from = end - between(random, 40, 160), to = from + between(random, 130, 340), lift = Math.max(end, to) + 250, again = lift + 450;
    const last = (lost) => notesOf(run({
      random: randomSource(seed), ms: again + 400, unseen: (t) => lost && t > from && t < to,
      hands: [{
        wrist: wristFor((t) => ({ x: middleOf(4 + 8 * glide((t - start) / (end - start))), y: 470 })),
        drops: (t) => FIVE.map((g) => (g === f ? 0.45 * (press(t, 1500, lift) + press(t, again, again + 180)) : 0)),
      }],
    })).find((e) => e.at >= again)?.key.name;
    return { elsewhere: last(true) !== last(false) };
  }, { elsewhere: 5 }, 600);
  const score = scoreboard(t);
  score.check('% whose next tap is another key than without the loss', '', elsewhere, 5);
  score.done();
});

test('R31 a finger that blur makes look shorter when the hand sets off is not let go', (t) => {
  const { ended } = shares((random, i) => {
    const f = i % 5, start = 1500 + between(random, 110, 150), ms = 14000 / between(random, 30, 60);
    const events = run({
      random, ms: start + ms + 100, piano: 'free',
      hands: [{
        wrist: wristFor((t) => ({ x: middleOf(2 + 14 * glide((t - start) / ms)), y: 470 })),
        drops: (t) => FIVE.map((g) => (g === f ? 0.45 * press(t, 1500, 9e9) - (t > start + 30 && t < start + 130 ? 0.15 : 0) : 0)),
      }],
    });
    return { ended: events.some((e) => e.type === 'up' && e.at < start + 0.9 * ms) };
  }, { ended: 5 }, 600);
  const score = scoreboard(t);
  score.check('% in which the finger is let go', '', ended, 5);
  score.done();
});

test('R31 the loudness follows the speed of the hand, by small steps', () => {
  const random = randomSource(SEED), change = {};
  for (const rate of [10, 20, 40]) {
    let sum = 0, count = 0;
    for (let i = 0; i < 400; i++) {
      const { loudness } = sweep({ random, i, rate: [rate, rate] });
      if (!loudness.length) continue;
      sum += loudness[9] - loudness[0];
      count++;
      for (const [k, db] of loudness.entries()) {
        assert.ok(db >= -9 && db <= 0, 'within the range of R23');
        if (k) assert.ok(Math.abs(db - loudness[k - 1]) <= 1 + 1e-9, `${db - loudness[k - 1]} dB from one key to the next`);
      }
    }
    change[rate] = sum / count;
  }
  assert.ok(change[10] < 0 && change[20] > change[10] && change[40] >= 2, JSON.stringify(change));
});

test('R31 a hand that appears instead of a lost one sets off no run of notes', (t) => {
  const score = scoreboard(t), lost = 1900;
  for (const moving of [false, true]) {
    const { more } = shares((random, i) => {
      const f = i % 5, gap = pick(random, [70, 150, 220]), other = i % 2 === 0, seed = Math.floor(1e9 * random.uniform());
      const after = (appears) => notesOf(run({
        random: randomSource(seed), ms: 3000, unseen: (t) => !appears && t > lost,
        hands: [
          { seen: (t) => t < lost, wrist: wristFor((t) => ({ x: 300 + (moving ? 1.5 * Math.max(0, t - 1700) : 0), y: 470 })), drops: (t) => FIVE.map((g) => (g === f ? 0.45 * smooth((t - 1500) / 100) : 0)) },
          { seen: (t) => t > lost + gap, mirror: other, wrist: wristFor(() => ({ x: 900, y: 470 }), 150, other), drops: () => FIVE.map(() => (other ? 0.45 : 0)) },
        ],
      })).filter((e) => e.at > lost).map((e) => `${e.type} ${e.key.name}`);
      const alone = after(false); // a sweep goes on unseen for a while
      return { more: (!moving && alone.length > 0) || after(true).some((note) => !alone.includes(note)) };
    }, { more: 1 }, 600);
    score.check('% in which the other hand adds a note', moving ? 'the lost hand was sweeping' : 'the lost hand was still', more, 1);
  }
  score.done();
});

test('R31 a glissando keeps its row, and a stop of 0.6 s at the turn keeps its place', () => {
  const only = (from, to) => (t) => FIVE.map((f) => (f === INDEX ? 0.45 * press(t, from, to) : 0));
  const names = ({ at, rise, drops, ms }) => notesOf(run({
    random: randomSource(SEED), noise: 0.5, ms, hands: [{ drops, wrist: wristFor((t) => ({ x: middleOf(at(t)), y: 460 - 150 * rise(t) })) }],
  })).map((e) => e.key.name);
  const there = [5, 6, 7, 8, 9, 10], sweepTo = (t) => 5 + 5 * smooth((t - 1700) / 250);
  assert.deepEqual(names({ at: (t) => sweepTo(t) - 5 * smooth((t - 2550) / 250), rise: () => 0, drops: only(1500, 3100), ms: 3500 }),
    [...there, ...there.slice(0, -1).reverse()].map((p) => keyName(p, false, INDEX)));
  // Raised for a while and lowered long after the press: the row in which the sweep began counts, not that of the press.
  const rise = (t) => 0.7 * (smooth((t - 2000) / 200) - smooth((t - 4000) / 200));
  assert.deepEqual(names({ at: (t) => 5 + 5 * smooth((t - 3400) / 250), rise, drops: only(1000, 5200), ms: 5600 }),
    [keyName(5, false, INDEX), ...there.slice(1).map((p) => keyName(p, true, INDEX))]);
});
