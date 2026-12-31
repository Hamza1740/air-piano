// The accuracy targets of REQUIREMENTS.md for finger keys and shifts (R17, R18), on simulated noisy hands.
// `SEED=7 npm test` repeats them with other random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CENTRE, FINGERS, FIVE, INDEX, SEED, STAGE, STEP, between, keyName, middleOf, randomSource, run, scoreboard, shares, smooth, tapShape, wristFor,
} from './simulation.js';

const TRIALS = 1000;
const STEP_PX = STEP * STAGE.width;
const downs = (events) => events.filter((e) => e.type === 'down');
const played = (events) => downs(events).map((e) => e.key.name);
/** Lowers finger `f` in one standard tap that starts at `start`. */
const oneTap = (f, start, depth = 0.45) => (t) => FIVE.map((g) => (g === f ? depth * tapShape(t - start) : 0));
const RAISE = 0.7; // hand sizes, the deliberate raise of R18

// ---- R17: finger keys ----

/** What a quiet, noiseless hand plays when its fingers tap one after another, after a raise of `rise`. */
function playFingers({ position, raised, mirror, x = middleOf(position), y = 420, rise = raised ? RAISE : 0 }) {
  return played(run({
    random: randomSource(SEED), noise: 0, ms: 3700,
    hands: [{
      mirror, drops: (t) => FIVE.map((f) => 0.45 * tapShape(t - 900 - 550 * f)),
      wrist: wristFor((t) => ({ x, y: y - 150 * rise * smooth((t - 500) / 300) }), 150, mirror),
    }],
  }));
}

test('R17 the five fingers play five neighbouring white keys, lowest at the left, in every position', () => {
  const heard = new Set();
  for (let position = 0; position < 18; position++) {
    for (const raised of [false, true]) {
      for (const mirror of [false, true]) {
        const names = playFingers({ position, raised, mirror });
        assert.deepEqual(names, FIVE.map((f) => keyName(position, raised, f, mirror)), `position ${position}, raised ${raised}, mirror ${mirror}`);
        names.forEach((name) => heard.add(name));
      }
    }
  }
  assert.equal(heard.size, 38);
});

test('R17 the range is C3 to C6, sharps when raised, and holds at both edges', () => {
  assert.deepEqual(playFingers({ x: 0.10 * 1280 + 2 }), ['C3', 'D3', 'E3', 'F3', 'G3']);
  assert.deepEqual(playFingers({ x: 0.144 * 1280 - 2 }), ['C3', 'D3', 'E3', 'F3', 'G3']);
  assert.deepEqual(playFingers({ x: 20 }), ['C3', 'D3', 'E3', 'F3', 'G3']);
  assert.deepEqual(playFingers({ x: 1260 }), ['F5', 'G5', 'A5', 'B5', 'C6']);
  assert.deepEqual(playFingers({ x: 1260, raised: true }), ['F#5', 'G#5', 'A#5', 'C6', 'C#6']);
});

test('R17 the row is judged from the height at which the hand plays, wherever that is', () => {
  for (const share of [0.3, 0.5, 0.7, 0.93]) {
    const y = share * STAGE.height;
    assert.equal(playFingers({ position: 8, y, rise: 0.35 })[0], 'D4', `resting at ${share}`);
    assert.equal(playFingers({ position: 8, y, rise: 0.65 })[0], 'D#4', `raised from ${share}`);
  }
});

test('R17 a hand that comes up into the picture before it settles plays the white keys', () => {
  const random = randomSource(SEED);
  for (let i = 0; i < 400; i++) {
    const ms = between(random, 200, 900), from = between(random, 100, 350), f = i % 5;
    const events = run({
      random, ms: ms + 1200,
      hands: [{ wrist: wristFor((t) => ({ x: middleOf(8), y: 450 + from * (1 - smooth(t / ms)) })), drops: oneTap(f, ms + 600) }],
    });
    assert.deepEqual(played(events), [keyName(8, false, f)]);
  }
});

/** One steady hand whose landmarks `shape` changes, in hand sizes from the wrist: (landmark index, [x, y], t). */
function shaped({ shape, drops = () => [0, 0, 0, 0, 0], ms, noise = 2, seed = SEED }) {
  const keysAt = [];
  const events = run({
    random: randomSource(seed), ms, noise,
    hands: [{ wrist: wristFor(() => ({ x: middleOf(8), y: 420 })), drops, shape }],
    onFrame: (t, [hand]) => keysAt.push({ t, names: hand?.tips.map((tip) => tip.key.name) }),
  });
  return { events, keysAt };
}

test('R17 crossed or bent fingers keep their keys', () => {
  // Two fingertips swap places; their knuckles do not.
  for (const [a, b] of [[4, 8], [8, 12], [12, 16], [16, 20], [8, 20]]) {
    const [[ax], [bx]] = [a, b].map((i) => FINGERS[i / 4 - 1][3]);
    const shape = (i, [x, y]) => (i === a ? [x + bx - ax, y] : i === b ? [x + ax - bx, y] : [x, y]);
    const { events } = shaped({ shape, ms: 4200, drops: (t) => FIVE.map((f) => 0.45 * tapShape(t - 1000 - 600 * f)) });
    assert.deepEqual(played(events), FIVE.map((f) => keyName(8, false, f)), `fingertips ${a} and ${b}`);
  }
});

test('R17 a hand turned edge-on keeps its order, and one turned over gets the other', () => {
  const thumbFirst = FIVE.map((f) => keyName(8, false, f)), littleFirst = FIVE.map((f) => keyName(8, false, f, true));
  /** Turned about its long axis to `end` half turns in 600 ms. */
  const turning = (end) => (i, [x, y], t) => [CENTRE.x + (x - CENTRE.x) * Math.cos(Math.PI * end * smooth((t - 500) / 600)), y];
  for (let seed = SEED; seed < SEED + 200; seed++) {
    const edgeOn = shaped({ shape: turning(0.5), ms: 3000, seed });
    for (const { names } of edgeOn.keysAt) assert.deepEqual(names, thumbFirst);
    assert.deepEqual(played(edgeOn.events), []);
    const over = shaped({ shape: turning(1), ms: 1300, seed });
    assert.deepEqual(over.keysAt.at(-1).names, littleFirst);
    assert.ok(over.keysAt.filter(({ names }, i, all) => i && String(names) !== String(all[i - 1].names)).length === 1, 'changes once');
  }
  let loud = 0;
  for (let i = 0; i < 6000; i++) if (played(shaped({ shape: turning(1), ms: 1300, seed: SEED + 1_000_003 * (1 + i) }).events).length) loud++;
  assert.ok(loud <= 6, `${loud} of 6000 turns play a note`); // 0.1 %
});

test('R17 the key is fixed when the downstroke begins, and a held note survives a raise', () => {
  const random = randomSource(SEED);
  for (let i = 0; i < 400; i++) {
    const f = i % 5, steps = 1 + (i % 7), raise = i % 3 === 0 ? 110 : 0;
    // Down at 600, raised from 800 to 1100, up at 1300, shifted from 1550 to 1850, and tapped again at 2100.
    const events = run({
      random, ms: 2700,
      hands: [{
        wrist: wristFor((t) => ({ x: middleOf(4) + steps * STEP_PX * smooth((t - 1550) / 300), y: 480 - raise * smooth((t - 800) / 300) })),
        drops: (t) => FIVE.map((g) => (g === f ? 0.45 * (smooth((t - 600) / 100) - smooth((t - 1300) / 120) + tapShape(t - 2100)) : 0)),
      }],
    });
    assert.deepEqual(events.map((e) => [e.type, e.key?.name].join(' ').trim()),
      [`down ${keyName(4, false, f)}`, 'up', `down ${keyName(4 + steps, raise > 0, f)}`, 'up'], `trial ${i}`);
    assert.ok(events[1].at > 1300, `trial ${i}: finger ${f} released at ${events[1].at}, ${steps} steps, raise ${raise}`);
  }
});

test('R17 a shift during the downstroke does not change its key', () => {
  const { wrong } = shares((random, i) => {
    const f = i % 5;
    const events = run({
      random, ms: 1300,
      hands: [{ wrist: wristFor((t) => ({ x: middleOf(5) + 3 * STEP_PX * smooth((t - 660) / 200), y: 440 })), drops: oneTap(f, 600) }],
    });
    return { wrong: played(events).some((name) => name !== keyName(5, false, f)) };
  }, { wrong: 1 }, TRIALS);
  assert.ok(wrong <= 1, `${wrong} % play a new key`);
});

test('R15 a hand unseen for up to 250 ms keeps its position and row', () => {
  // It comes back 10 px past the border and only 0.4 hand sizes up: a new hand would play other keys.
  const events = run({
    random: randomSource(SEED), noise: 0.5, ms: 2300,
    hands: [{
      wrist: wristFor((t) => ({ x: middleOf(6) + 24 + (t > 1100 ? 14 : 0), y: 420 - 100 * smooth((t - 500) / 200) + (t > 1100 ? 40 : 0) })),
      drops: oneTap(INDEX, 1600),
    }],
    unseen: (t) => t > 1000 && t < 1140,
  });
  assert.deepEqual(played(events), [keyName(6, true, INDEX)]);
});

// ---- R18: shifts are deliberate ----

/**
 * Share of taps, in %, that play another key than the finger had half a second into the trial. Every second
 * hand raises itself to the sharps in the second before the trial.
 */
function wrongKeys({ size = 150, wander, near, noise, limit }) {
  return shares((random, i) => {
    const f = i % 5, side = random.uniform() < 0.5 ? -1 : 1, start = between(random, 700, 2700), phase = 6 * random.uniform();
    const x = middleOf(1 + Math.floor(16 * random.uniform()) + between(random, -near, near));
    const y = between(random, 0.5, 0.93) * STAGE.height, raised = random.uniform() < 0.5;
    const trial = raised ? 1000 : 0, strike = trial + start;
    let shown;
    const notes = downs(run({
      random, noise, ms: strike + 500,
      hands: [{
        size, drops: oneTap(f, strike),
        wrist: wristFor((t) => ({
          x: x + wander * Math.sin(t / 700 + phase) + side * 0.05 * size * tapShape(t - strike),
          y: y - (raised ? RAISE * size * smooth((t - 600) / 300) : 0) + 0.1 * size * tapShape(t - strike),
        }), size),
      }],
      onFrame: (t, [hand]) => { if (t >= trial + 500) shown ??= hand.tips[f].key.name; },
    })).filter((e) => e.f === f);
    return { wrong: notes.some((e) => e.key.name !== shown) };
  }, { wrong: limit }, TRIALS).wrong;
}

test('R18 a steady or wandering hand keeps its keys', (t) => {
  const score = scoreboard(t);
  for (const noise of [2, 3]) {
    for (const size of [100, 150, 200]) {
      score.check('% wrong, steady hand', `${size} px, noise ${noise}`, wrongKeys({ size, wander: 3, near: 0.5, noise, limit: 1 }), 1);
    }
  }
  score.check('% wrong, wandering 10 px from the middle half', '', wrongKeys({ wander: 10, near: 0.25, noise: 2, limit: 1 }), 1);
  score.check('% wrong, wandering 10 px from anywhere', '', wrongKeys({ wander: 10, near: 0.5, noise: 2, limit: 4 }), 4);
  score.done();
});

test('R18 position and row do not change by themselves', (t) => {
  const score = scoreboard(t);
  for (const noise of [2, 3]) {
    for (const [wander, tapping, limit] of [[5, false, 0.2], [5, true, 0.2], [10, false, 0.5]]) {
      const random = randomSource(SEED);
      let changes = 0;
      for (let place = 0; place < 30; place++) {
        const x = middleOf(5 + place / 30), y = (0.5 + (0.43 * place) / 30) * STAGE.height, raise = place % 2 ? RAISE * 150 : 0, phase = 6 * random.uniform();
        const sway = (t) => (tapping ? tapShape((t % 600) - 100) : 0);
        let before;
        run({
          random, noise, ms: 60_000,
          hands: [{
            drops: (t) => [0, 0.45 * sway(t), 0, 0, 0],
            wrist: wristFor((t) => ({ x: x + wander * Math.sin(t / 700 + phase) + 7.5 * sway(t), y: y - raise * smooth((t - 600) / 300) + wander * Math.cos(t / 900 + phase) + 15 * sway(t) })),
          }],
          onFrame: (t, [hand]) => {
            if (t < 1500) return; // the raise
            const { name } = hand.tips[0].key;
            if (name !== (before ??= name)) changes++;
            before = name;
          },
        });
      }
      score.check(`changes per minute, wandering ${wander} px`, `noise ${noise}, ${tapping ? 'tapping' : 'at rest'}`, changes / 30, limit);
    }
  }
  score.done();
});

test('R18 a deliberate shift arrives in time, and the next tap plays the new key', (t) => {
  const score = scoreboard(t);
  for (const noise of [2, 3]) {
    for (const [steps, rise, ms] of [[1, 0, 200], [-1, 0, 200], [2, 0, 250], [-2, 0, 300], [4, 0, 300], [7, 0, 400], [-7, 0, 400], [0, RAISE, 200], [0, RAISE, 400], [0, -RAISE, 200], [0, -RAISE, 400]]) {
      for (const wait of [0, 50]) {
        const random = randomSource(SEED);
        const START = 1200; // ms: the hand has settled, or has settled and raised itself
        const from = steps < 0 ? 11 : 5, raisedFirst = rise < 0;
        let elsewhere = 0, oldKey = 0;
        const delays = [];
        for (let i = 0; i < TRIALS; i++) {
          const f = i % 5, phase = 6 * random.uniform(), x = middleOf(from + between(random, -0.15, 0.15)), stop = START + ms;
          const y = between(random, 0.5, 0.93) * STAGE.height, up = (u) => RAISE * 150 * smooth(u);
          const wanted = (g) => keyName(from + steps, rise > 0, g);
          let arrived, last;
          const notes = downs(run({
            random, noise, ms: stop + wait + 500,
            hands: [{
              drops: oneTap(f, stop + wait),
              wrist: wristFor((t) => ({
                x: x + steps * STEP_PX * smooth((t - START) / ms) + 3 * Math.sin(t / 500 + phase),
                y: y - (raisedFirst ? up((t - 500) / 300) - up((t - START) / ms) : rise && up((t - START) / ms)),
              })),
            }],
            onFrame: (t, [hand]) => {
              last = hand.tips[0].key.name;
              if (last === wanted(0)) arrived ??= t - stop;
            },
          }));
          if (last !== wanted(0)) elsewhere++;
          delays.push(arrived ?? Infinity);
          if (notes.find((e) => e.f === f)?.key.name !== wanted(f)) oldKey++;
        }
        const label = `${steps} steps, raised by ${rise} in ${ms} ms, noise ${noise}`;
        score.check('% arriving elsewhere', label, (100 * elsewhere) / TRIALS, 1);
        score.check('ms to the change, 95th percentile', label, delays.sort((a, b) => a - b)[0.95 * TRIALS - 1], 60);
        if (wait === 50) score.check(`% not the new key 50 ms after the stop, ${noise} px`, label, (100 * oldKey) / TRIALS, noise === 2 ? 3 : 5);
        else if (noise === 2) score.check('% not the new key at the stop', label, (100 * oldKey) / TRIALS, 10);
      }
    }
  }
  score.done();
});

test('R18 a hand that sinks or rises slowly stays in its row, and can still be raised', (t) => {
  const score = scoreboard(t);
  for (const noise of [2, 3]) {
    for (const drift of [0.5, -0.5]) {
      const random = randomSource(SEED);
      let changes = 0, unraised = 0, unlowered = 0;
      for (let i = 0; i < 200; i++) {
        const y = between(random, 0.5, 0.93) * STAGE.height, phase = 6 * random.uniform(), stop = between(random, 4000, 12_000);
        // Drifts for 4 to 12 s, then is raised and lowered again.
        const rows = [];
        run({
          random, noise, ms: stop + 2000,
          hands: [{
            drops: () => [0, 0, 0, 0, 0],
            wrist: wristFor((t) => ({
              x: middleOf(8),
              y: y + 150 * ((drift * Math.min(t, stop)) / 12_000 - RAISE * (smooth((t - stop) / 300) - smooth((t - stop - 1000) / 300))) + 5 * Math.cos(t / 900 + phase),
            })),
          }],
          onFrame: (t, [hand]) => rows.push({ t, raised: hand.tips[0].key.name === keyName(8, true, 0) }),
        });
        const at = (from, to) => rows.filter(({ t }) => t >= from && t < to);
        changes += at(0, stop).filter(({ raised }, j, all) => j && raised !== all[j - 1].raised).length;
        if (!at(stop + 360, stop + 1000).every(({ raised }) => raised)) unraised++;
        if (at(stop + 1360, Infinity).some(({ raised }) => raised)) unlowered++;
      }
      const label = `drift ${drift} hand sizes in 12 s, noise ${noise}`;
      score.check('changes per minute while drifting', label, changes / (200 * 8 / 60), 0.2);
      score.check('% not raised 60 ms after the movement', label, unraised / 2, 5);
      score.check('% not lowered 60 ms after the movement', label, unlowered / 2, 5);
    }
  }
  score.done();
});

test('R18 shifting plays no notes', (t) => {
  const score = scoreboard(t);
  for (const [noise, limit] of [[2, 1], [3, 2]]) {
    for (const trail of [0, 0.1]) {
      const { loud } = shares((random, i) => {
        const steps = 1 + (i % 10), climb = ((i % 3) - 1) * 110, ms = between(random, 150, 400);
        const behind = FIVE.map(() => between(random, -trail, trail));
        const moved = (t) => smooth((t - 500) / ms);
        const notes = downs(run({
          random, noise, ms: 1500,
          hands: [{
            wrist: wristFor((t) => ({ x: 300 + steps * STEP_PX * moved(t), y: 400 + climb * moved(t) })),
            drops: (t) => behind.map((b) => b * (smooth((t - 500) / (ms / 2)) - smooth((t - 500 - ms / 2) / (ms / 2)))),
          }],
        }));
        return { loud: notes.length > 0 };
      }, { loud: limit }, TRIALS);
      score.check(`% of shifts with a note, ${noise} px`, `fingers trail ${trail}`, loud, limit);
    }
  }
  score.done();
});

test('R18 two hands play and shift apart from each other', (t) => {
  const score = scoreboard(t);
  for (const shift of [0, 2]) {
    for (const apart of [4, 7]) {
      const random = randomSource(SEED);
      const bad = { wrong: 0, missed: 0, extra: 0 };
      for (let i = 0; i < TRIALS; i++) {
        const left = 2 + Math.floor(5 * random.uniform()), right = left + apart;
        const f = i % 5, g = Math.floor(i / 5) % 5, later = 1000 + 200 * random.uniform();
        const rightX = (t) => middleOf(right) + shift * STEP_PX * smooth((t - 600) / 250);
        const names = played(run({
          random, ms: 1700,
          hands: [
            { mirror: true, wrist: wristFor(() => ({ x: middleOf(left), y: 430 }), 150, true), drops: oneTap(f, 1000) },
            { wrist: wristFor((t) => ({ x: rightX(t), y: 440 })), drops: oneTap(g, later) },
          ],
        }));
        // Both hands may play the same key, so notes are ticked off one by one.
        const wanted = [keyName(left, false, f, true), keyName(right + shift, false, g)];
        for (const name of names) {
          const k = wanted.indexOf(name);
          if (k >= 0) wanted.splice(k, 1);
        }
        const strays = names.length - (2 - wanted.length);
        const swapped = Math.min(strays, wanted.length);
        bad.wrong += swapped;
        bad.missed += wanted.length - swapped;
        bad.extra += strays - swapped;
      }
      for (const [what, count] of Object.entries(bad)) score.check(`% ${what}`, `${apart} keys apart, shifting ${shift}`, (100 * count) / (2 * TRIALS), 1);
    }
  }
  score.done();
});
