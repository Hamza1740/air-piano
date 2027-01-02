// The targets of REQUIREMENTS.md for swipes (R30), on simulated noisy hands. `SEED=7 npm test` uses other random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loudnessOf } from '../synth.js';
import {
  FIVE, INDEX, LITTLE, MIDDLE, RING, SEED, STAGE, STEP, THUMB, between, keyName, middleOf, notesOf, pick, press, randomSource, recorded, run, scoreboard, shares, slow,
  smooth, still, wristFor,
} from './simulation.js';

const STEP_PX = STEP * STAGE.width;
const names = (events) => notesOf(events).map((e) => e.key.name);

/**
 * One finger taps, its hand moves by some keys, and the finger lifts and taps again. The hand sets off `wait` ms after
 * the tap begins. With `back` the finger is lifted before the tap, which puts it back that far below its rest.
 */
function swipe({ random, rate, float = 0, wait = [150, 500], back, ...conditions }) {
  const f = pick(random, FIVE), keys = 1 + Math.floor(10 * random.uniform()), side = pick(random, [-1, 1]);
  const first = side > 0 ? Math.floor(between(random, 0, 18 - keys)) : Math.floor(between(random, keys, 18));
  const down = back === undefined ? 700 : 1500, start = down + between(random, ...wait), ms = (1000 * keys) / rate, stop = start + ms;
  const lift = stop + between(random, 150, 400), again = lift + 350;
  const x = middleOf(first + between(random, -0.3, 0.3)), far = side * (keys + 0.1 * random.gauss()) * STEP_PX;
  const sway = (t) => press(t, down, lift);
  const events = notesOf(run({
    random, ms: again + 500, ...conditions,
    hands: [{
      wrist: wristFor((t) => ({ x: x + far * smooth((t - start) / ms) + 7.5 * sway(t), y: 460 + 15 * sway(t) })),
      drops: (t) => FIVE.map((g) => (g !== f ? 0
        : back !== undefined ? putBack(t, down, 0.3, back) + 0.45 * press(t, again, again + 180)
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
    second: exact ? swiped[1].sounds - start : undefined,
  };
}

/** A finger that is lifted by `lift`, strikes at `down`, and stays `low` below its rest. */
const putBack = (t, down, lift, low) => (lift + low) * smooth((t - down) / 100) - lift * smooth((t - down + 400) / 200);

test('R30 a swipe plays every key it crosses, once and in order', (t) => {
  const score = scoreboard(t);
  const quick = (random) => between(random, 5, 25), slowly = () => 3, setOff = (random) => between(random, 6, 20);
  for (const [name, rate, conditions, limit] of [
    ['5 to 25 keys a second', quick, {}, 2],
    ['the same at 22 fps', quick, { fps: 22 }, 3],
    ['the same at 3 px', quick, { noise: 3 }, 2],
    ['3 keys a second', slowly, {}, 5],
    ['5 to 25 keys a second, 2 % of frames lost, the finger floats up by 0.1', quick, { loss: 0.02, float: 0.1 }, 4],
    ['the same, floating up by 0.15', quick, { loss: 0.02, float: 0.15 }, 10],
    ['setting off with the tap', setOff, { wait: [0, 120] }, 3],
    ['a finger put back at its rest', quick, { back: 0 }, 3], ['a finger put back 0.05 below its rest', quick, { back: 0.05 }, 3],
  ]) {
    const second = [];
    const { inexact, elsewhere, together } = shares((random) => {
      const result = swipe({ random, rate: rate(random), ...conditions });
      if (result.second !== undefined) second.push(result.second);
      return result;
    }, { inexact: limit, elsewhere: 2, together: 100 }, 1000);
    if (conditions.wait) score.check('ms to the second key, on average', name, second.reduce((sum, ms) => sum + ms, 0) / second.length, 200);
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

test('R30 R31 a swipe plays the row in force, starting from the touch of its tap, and moves the hand along', () => {
  const at = (t) => 4 + 3 * smooth((t - 1700) / 350);
  const drops = (t) => FIVE.map((f) => 0.45 * (f === INDEX ? press(t, 1300, 2300) : f === LITTLE ? press(t, 2700, 2900) : 0));
  const events = notesOf(playSlowly({ at, rise: (t) => 0.7 * smooth((t - 800) / 200), drops, ms: 3300 }));
  assert.deepEqual(names(events), [...[4, 5, 6, 7].map((p) => keyName(p, true, INDEX)), keyName(7, true, LITTLE)]);
  const loudness = events.slice(0, 4).map((e) => loudnessOf(e.speed));
  assert.ok(loudness.every((db, i) => i === 0 || Math.abs(db - loudness[i - 1]) <= 1), `${loudness}`);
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

/** A hand that shifts by 1 to 4 steps in 250 to 400 ms, from `start` on, near the middle of the keyboard. */
function shift(random, i, start) {
  const steps = 1 + (i % 4), side = pick(random, [-1, 1]), from = side > 0 ? 4 : 12, ms = between(random, 250, 400);
  return { to: from + side * steps, stop: start + ms, wrist: wristFor((t) => ({ x: middleOf(from + side * steps * smooth((t - start) / ms)), y: 470 })) };
}

test('R30 a shift that begins before the finger lifts, or ends after it strikes, stays silent', (t) => {
  const score = scoreboard(t);
  for (const [hold, lead, limit] of [[80, 50, 5], [80, 100, 5], [80, 150, 10], [250, 50, 3], [400, 50, 3], [250, 100], [250, 150], [400, 100], [400, 150]]) {
    const { extra, wrong } = shares((random, i) => {
      const f = i % 5, down = 1500, lift = down + 100 + hold, { to, stop, wrist } = shift(random, i, lift - lead), again = Math.max(stop, lift + 120) + 500;
      const events = notesOf(run({
        random, ms: again + 500, hands: [{ wrist, drops: (t) => FIVE.map((g) => (g === f ? 0.45 * (press(t, down, lift) + press(t, again, again + 180)) : 0)) }],
      }));
      return { extra: events.filter((e) => e.at < again).length > 1, wrong: events.find((e) => e.at >= again)?.key.name !== keyName(to, false, f) };
    }, { extra: limit ?? 100, wrong: 2 }, 1200);
    const name = `held ${hold} ms, begun ${lead} ms before the lift`;
    if (limit) score.check(`% with extra notes, ${name}`, '', extra, limit);
    else t.diagnostic(`${name}: ${extra.toFixed(1)} % with extra notes (no limit)`);
    score.check('% whose next tap is not the new key', name, wrong, 2);
  }
  for (const [early, limit] of [[200, 20], [150, 5]]) {
    const { extra } = shares((random, i) => {
      const f = i % 5, { stop, wrist } = shift(random, i, 1500), down = stop - early;
      return { extra: notesOf(run({ random, ms: down + 1000, hands: [{ wrist, drops: (t) => FIVE.map((g) => (g === f ? 0.45 * press(t, down, down + 180) : 0)) }] })).length > 1 };
    }, { extra: limit }, 1200);
    score.check(`% with extra notes, struck ${early} ms before the stop`, '', extra, limit);
  }
  score.done();
});

test('R30 a finger pressed while the hand is already moving plays on with the hand', (t) => {
  const { inexact } = shares((random, i) => {
    const f = i % 5, side = pick(random, [-1, 1]), from = side > 0 ? 3 : 14, rate = between(random, 4, 12), start = 1400, down = start + 300, stop = start + 9000 / rate;
    const at = (t) => from + side * rate * (Math.min(stop, Math.max(start, t)) - start) / 1000;
    const events = notesOf(run({
      random, ms: stop + 900, hands: [{ wrist: wristFor((t) => ({ x: middleOf(at(t)), y: 470 })), drops: (t) => FIVE.map((g) => (g === f ? 0.45 * press(t, down, stop + 200) : 0)) }],
    }));
    const heard = names(events), row = Array.from({ length: 10 }, (_, k) => keyName(from + side * k, false, f)), first = row.indexOf(heard[0]);
    // The hand may be between two keys at the press, so the swipe may end one key early. No key on the way is left out.
    return { inexact: Math.abs(from + side * first - at(down)) > 1 || first + heard.length < 9 || heard.join() !== row.slice(first, first + heard.length).join() };
  }, { inexact: 5 }, 600);
  t.diagnostic(`${inexact.toFixed(2)} % not exact`);
  assert.ok(inexact <= 5, `${inexact} % not exact`);
});

test('R31 a hand that is already moving at the press and then speeds up plays on without waiting', (t) => {
  const second = [];
  const { inexact } = shares((random, i) => {
    const f = i % 5, side = pick(random, [-1, 1]), from = side > 0 ? 3 : 14, creep = between(random, 3, 9) / 1000, rate = between(random, 25, 45) / 1000;
    const down = 1500, go = down + between(random, 0, 150), stop = go + 10 / rate;
    const way = (t) => creep * Math.max(0, Math.min(t, go) - down + 250) + rate * Math.max(0, Math.min(t, stop) - go);
    const events = notesOf(run({
      random, ms: stop + 600, hands: [{ wrist: wristFor((t) => ({ x: middleOf(from + side * way(t)), y: 470 })), drops: (t) => FIVE.map((g) => (g === f ? 0.45 * press(t, down, stop + 200) : 0)) }],
    }));
    if (events[1]) second.push(events[1].sounds - down);
    const heard = names(events), row = Array.from({ length: 18 }, (_, k) => keyName(from + side * k, false, f)), first = row.indexOf(heard[0]);
    return { inexact: heard.length < 10 || heard.join() !== row.slice(first, first + heard.length).join() };
  }, { inexact: 5 }, 600);
  const median = second.sort((a, b) => a - b)[second.length >> 1];
  t.diagnostic(`${inexact.toFixed(2)} % not exact, the second key ${median.toFixed(0)} ms after the press`);
  assert.ok(inexact <= 5, `${inexact} % not exact`);
  assert.ok(median <= 200, `${median} ms to the second key`);
});

test('R5 a finger let go while it was still down holds its next note', (t) => {
  const { cut } = shares((random, i) => {
    const f = i % 5, again = 3900; // the hand is lost with the finger down, and the finger rises after it is back
    const events = run({
      random, ms: 5600, unseen: (t) => t > 2000 && t < 2400,
      hands: [{ wrist: wristFor(() => ({ x: middleOf(8), y: 470 })), drops: (t) => FIVE.map((g) => (g === f ? 0.45 * (press(t, 1500, 2750) + press(t, again, again + 1500)) : 0)) }],
    });
    return { cut: events.some((e) => e.type === 'up' && e.at > again && e.at < again + 1400) };
  }, { cut: 2 }, 600);
  t.diagnostic(`${cut.toFixed(2)} % cut short`);
  assert.ok(cut <= 2, `${cut} % cut short`);
});

test('R30 a finger that lifts during a swipe is let go at once, also while another stays down', () => {
  for (let i = 0; i < 40; i++) {
    const drops = (t) => FIVE.map((f) => 0.45 * (f === THUMB ? press(t, 700, 2300) : f === RING ? press(t, 900, 1500) : 0));
    const events = run({ random: randomSource(SEED + i), ms: 2900, hands: [{ drops, wrist: wristFor((t) => ({ x: middleOf(3) + 12 * STEP_PX * smooth((t - 1250) / 900), y: 460 })) }] });
    const up = events.find((e) => e.type === 'up' && e.f === RING);
    assert.ok(up?.at < 1700, `let go ${Math.round(up?.at - 1500)} ms after the lift began`);
  }
});

test('R5 a finger that is put back is let go, and one that stays lower is not', (t) => {
  const score = scoreboard(t);
  for (const lift of [0.3, 0.4]) {
    for (const low of [0, 0.05]) {
      const { extra, silent } = shares((random, i) => {
        const f = i % 5, down = 1700, { stop, wrist } = shift(random, i, down + between(random, 800, 1500)), again = stop + 500;
        const events = notesOf(run({
          random, ms: again + 500, hands: [{ wrist, drops: (t) => FIVE.map((g) => (g === f ? putBack(t, down, lift, low) + 0.45 * press(t, again, again + 180) : 0)) }],
        }));
        return { extra: events.filter((e) => e.at < again).length > 1, silent: !events.some((e) => e.at >= again) };
      }, { extra: 2, silent: 2 }, 1200);
      score.check('% whose next shift plays', `lifted ${lift}, ${low} below rest`, extra, 2);
      score.check('% whose next tap is silent', `lifted ${lift}, ${low} below rest`, silent, 2);
    }
  }
  const { free } = shares((random, i) => ({
    free: run({ random, ms: 4700, hands: [{ wrist: wristFor(() => ({ x: middleOf(8), y: 470 })), drops: (t) => FIVE.map((g) => (g === i % 5 ? putBack(t, 1700, 0.3, 0.15) : 0)) }] })
      .some((e) => e.type === 'up'),
  }), { free: 2 }, 1200);
  score.check('% let go although 0.15 below rest', '', free, 2);
  score.done();
});

test('R30 a swipe that ends over the other hand plays all its keys and holds the last', (t) => {
  const score = scoreboard(t);
  for (const mixed of [false, true]) {
    const { inexact, released } = shares((random, i) => {
      const f = i % 5, first = 3, keys = 5, start = 1500 + between(random, 180, 400), ms = (1000 * keys) / between(random, 6, 20);
      const offset = between(random, -60, 110); // how far the swipe goes past the centre of the other hand
      const events = run({
        random, mixed, ms: start + ms + 400,
        hands: [
          { wrist: wristFor((t) => ({ x: middleOf(first + keys * smooth((t - start) / ms)), y: 470 })), drops: (t) => FIVE.map((g) => (g === f ? 0.45 * smooth((t - 1500) / 100) : 0)) },
          { mirror: true, wrist: wristFor(() => ({ x: middleOf(first + keys) - offset, y: 470 }), 150, true), drops: () => FIVE.map(() => 0) },
        ],
      });
      return {
        inexact: names(events).join() !== Array.from({ length: keys + 1 }, (_, k) => keyName(first + k, false, f)).join(),
        released: events.some((e) => e.type === 'up'),
      };
    }, { inexact: 2, released: 2 }, 1200);
    score.check('% not exact', mixed ? 'hands in random order' : 'hands in one order', inexact, 2);
    score.check('% whose last key is let go', mixed ? 'hands in random order' : 'hands in one order', released, 2);
  }
  score.done();
});

test('R30 one hand that is found twice plays once', (t) => {
  const score = scoreboard(t);
  for (const apart of [0, 15]) {
    const { twice, missed } = shares((random, i) => {
      const f = i % 5, tap = (t) => FIVE.map((g) => (g === f ? 0.45 * press(t, 1500, 1580) : 0));
      const x = 500, found = between(random, 1100, 1450), other = i % 2 === 0; // the other hand leaves, and the first is found again in its place
      const events = notesOf(run({
        random, mixed: true, ms: 2200,
        hands: [
          { wrist: wristFor(() => ({ x, y: 470 })), drops: tap },
          { seen: (t) => t < found, mirror: other, wrist: wristFor(() => ({ x: 900, y: 470 }), 150, other), drops: () => FIVE.map(() => 0) },
          { seen: (t) => t >= found, wrist: wristFor(() => ({ x: x + apart, y: 470 })), drops: tap },
        ],
      }));
      return { twice: events.length > 1, missed: !events.length };
    }, { twice: 1, missed: 5 }, 1200);
    score.check('% played twice', `${apart} px apart`, twice, 1);
    score.check('% missed', `${apart} px apart`, missed, 5);
  }
  score.done();
});
