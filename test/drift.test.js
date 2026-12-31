// The targets of REQUIREMENTS.md for hands that drift, shift and go missing (R15, R17, R18), on simulated hands
// that follow the movement of a real player or a slow wander. `SEED=7 npm test` uses other random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RECORDED } from './recorded-path.js';
import {
  FIVE, SEED, STAGE, STEP, between, keyName, middleOf, pick, positionOf, randomSource, recorded, run, scoreboard, shares, slow, smooth, still, tapShape, wristFor,
} from './simulation.js';

const STEP_PX = STEP * STAGE.width;
const STILL = [0, 0, 0, 0, 0];

// The recorded hands were 180 px and the noise about 1 px; the rest runs under the standard conditions.
const REAL = { size: 180, noise: 1 };
const PATHS = {
  'no drift': [still, {}],
  'recorded x 0.5': [recorded(0.5), REAL],
  'recorded x 1': [recorded(1), REAL],
  'recorded x 1.2': [recorded(1.2), REAL],
  'slow drift of 70 px': [slow(70), {}],
  'slow drift of 120 px': [slow(120), {}],
  'slow drift of 180 px': [slow(180), {}],
};

/** Shows one hand with its centre at `centre(t)` and returns the events and `keyAt(t)`, the thumb's key then. */
function follow({ random, centre, drops = () => STILL, ms, size = 150, noise = 2, unseen }) {
  const keys = [];
  const events = run({
    random, noise, ms, unseen, hands: [{ size, drops, wrist: wristFor(centre, size) }],
    onFrame: (t, [hand]) => { if (hand) keys.push({ t, name: hand.tips[0].key.name }); },
  });
  return { events, keys, keyAt: (t = Infinity) => keys.findLast((key) => key.t <= t).name };
}

// ---- R18: drift changes nothing ----

test('R18 a hand that drifts keeps its position and row', (t) => {
  const score = scoreboard(t);
  const changesIn = (keys) => keys.filter(({ name }, i) => i && name !== keys[i - 1].name).length;
  RECORDED.forEach((path, i) => {
    // The recorded hand itself, moved to 20 places within a position.
    let changes = 0;
    const ms = path.at(-1)[0], random = randomSource(SEED + i);
    for (let place = 0; place < 20; place++) {
      const centre = (t) => {
        const [, x, y] = path.findLast(([at]) => at <= t) ?? path[0];
        return { x: x + (place / 20 - 0.5) * STEP_PX, y };
      };
      changes += changesIn(follow({ random, centre, ms, ...REAL }).keys);
    }
    score.check('changes per minute, the recorded hands', `path ${i}`, changes / ((20 * ms) / 60_000), 0.5);
  });
  for (const [name, limit, trials, ms] of [
    ['recorded x 0.5', 0.5, 300, 9000], ['recorded x 1', 0.5, 300, 9000], ['recorded x 1.2', 0.5, 600, 9000],
    ['slow drift of 70 px', 0.2, 60, 60_000], ['slow drift of 120 px', 0.2, 60, 60_000], ['slow drift of 180 px', 0.2, 60, 60_000],
  ]) {
    const [path, conditions] = PATHS[name], random = randomSource(SEED);
    let changes = 0;
    for (let i = 0; i < trials; i++) {
      const drift = path(random), x = middleOf(between(random, 5, 12));
      changes += changesIn(follow({ random, ms, ...conditions, centre: (t) => ({ x: x + drift(t).x, y: 500 + drift(t).y }) }).keys);
    }
    score.check(`changes per minute, ${name}`, '', changes / ((trials * ms) / 60_000), limit);
  }
  score.done();
});

/**
 * Plays 16 notes, 450 ms apart, while the hand sways with every tap and drifts, and returns the share of notes
 * that are missing or on another key than the finger should have. With `shifts`, the hand moves one or two steps
 * before notes 5, 9 and 13, and strikes 100 ms after it has stopped.
 */
function wrongInTune(random, path, conditions, shifts) {
  const { size = 150 } = conditions, drift = path(random), x = middleOf(between(random, 5.5, 9.5));
  const notes = [], moves = [];
  let at = 1200, steps = 0;
  for (let i = 0; i < 16; i++) {
    if (shifts && i && i % 4 === 0) {
      const by = pick(random, [1, -1, 2, -2]), ms = between(random, 250, 400);
      moves.push({ at: at - 250, ms, by: by + 0.1 * random.gauss() });
      steps += by;
      at += ms - 150;
    }
    notes.push({ at, f: Math.floor(5 * random.uniform()), steps });
    at += 450;
  }
  const down = (t) => notes.map((note) => tapShape(t - note.at));
  const { events, keyAt } = follow({
    random, ms: at + 300, ...conditions,
    drops: (t) => { const taps = down(t); return FIVE.map((f) => 0.45 * notes.reduce((sum, note, i) => sum + (note.f === f ? taps[i] : 0), 0)); },
    centre: (t) => {
      const taps = down(t);
      return {
        x: x + drift(t).x + taps.reduce((sum, tap, i) => sum + (i % 2 ? -0.05 : 0.05) * size * tap, 0)
          + moves.reduce((sum, move) => sum + move.by * STEP_PX * smooth((t - move.at) / move.ms), 0),
        y: 500 + drift(t).y + 0.1 * size * taps.reduce((sum, tap) => sum + tap, 0),
      };
    },
  });
  const home = positionOf(keyAt(700));
  const wrong = notes.filter((note) => {
    const played = events.find((e) => e.type === 'down' && e.f === note.f && e.at > note.at && e.at < note.at + 350);
    return played?.key.name !== keyName(home + note.steps, false, note.f);
  });
  return wrong.length / notes.length;
}

test('R18 a tune on a drifting hand plays the right keys', (t) => {
  const score = scoreboard(t);
  for (const [name, shifts, limit] of [
    ['recorded x 0.5', false, 1], ['slow drift of 180 px', false, 1], ['recorded x 1', false, 4],
    ['no drift', true, 3], ['recorded x 0.5', true, 5], ['recorded x 1', true, 15], ['slow drift of 180 px', true, 10],
  ]) {
    const { wrong } = shares((random) => ({ wrong: wrongInTune(random, ...PATHS[name], shifts) }), { wrong: limit }, 300);
    score.check(`% of notes wrong, ${name}, ${shifts ? 'with' : 'without'} shifts`, '', wrong, limit);
  }
  score.done();
});

// ---- R18: quick moves shift ----

/** Whether a move of `steps` in `ms`, starting at `start`, changes the position by just that much. */
function arrives({ random, steps, ms, path = still, conditions, start = between(random, 700, 4500), slip = 0.1 }) {
  const drift = path(random), x = middleOf(8.5 - steps / 2 + between(random, -0.5, 0.5));
  const length = steps + slip * random.gauss();
  const { keyAt } = follow({
    random, ms: start + ms + 120, ...conditions,
    centre: (t) => ({ x: x + drift(t).x + length * STEP_PX * smooth((t - start) / ms), y: 500 + drift(t).y }),
  });
  return positionOf(keyAt()) - positionOf(keyAt(start)) === steps;
}

test('R18 a deliberate shift arrives although the hand drifts', (t) => {
  const score = scoreboard(t);
  for (const [name, limit] of [['no drift', 1], ['recorded x 0.5', 2], ['recorded x 1', 5], ['slow drift of 180 px', 5]]) {
    const [path, conditions] = PATHS[name];
    const { elsewhere } = shares((random, i) => ({
      elsewhere: !arrives({ random, path, conditions, steps: [1, -1, 2, -2, 4, -4][i % 6], ms: between(random, 250, 400) }),
    }), { elsewhere: limit }, 1200);
    score.check(`% arriving elsewhere, ${name}`, '', elsewhere, limit);
  }
  score.done();
});

test('R18 a slower move still shifts, and a very slow one does not', (t) => {
  const score = scoreboard(t);
  for (const [steps, ms] of [[1, 500], [2, 1000], [4, 1500]]) {
    const { elsewhere } = shares((random, i) => ({ elsewhere: !arrives({ random, steps: i % 2 ? steps : -steps, ms, start: 1500, slip: 0 }) }), { elsewhere: 1 }, 1000);
    score.check('% arriving elsewhere', `${steps} steps in ${ms} ms`, elsewhere, 1);
  }
  const { moved } = shares((random, i) => ({ moved: !arrives({ random, steps: 0, ms: 2500, start: 1500, slip: 0, path: () => (t) => ({ x: (i % 2 ? 1 : -1) * STEP_PX * smooth((t - 1500) / 2500), y: 0 }) }) }), { moved: 2 }, 1000);
  score.check('% shifting', 'one step in 2500 ms', moved, 2);
  score.done();
});

test('R18 a hand that moves away and back has the same keys, also at the ends of the window', (t) => {
  const score = scoreboard(t);
  const T = 8000; // ms of drift before the first move
  for (const drift of [0, 100]) {
    const { changed } = shares((random, i) => {
      const steps = (1 + (i % 7)) * (i % 2 ? 1 : -1), x = middleOf(between(random, 8.5, 9.5) - steps / 2), stay = between(random, 300, 4000);
      const side = random.uniform() < 0.5 ? -drift : drift;
      const { keyAt } = follow({
        random, ms: T + 1500 + stay,
        centre: (t) => ({ x: x + side * Math.min(1, t / T) + steps * STEP_PX * (smooth((t - T - 300) / 350) - smooth((t - T - 650 - stay) / 350)), y: 500 }),
      });
      return { changed: keyAt() !== keyAt(T + 200) || positionOf(keyAt(T + 850)) - positionOf(keyAt(T + 200)) !== steps };
    }, { changed: 1 }, 1000);
    score.check('% with other keys after coming back', `${drift} px of drift`, changed, 1);
  }
  const { missed, changed } = shares((random, i) => {
    const drift = between(random, -200, 200), x = between(random, 400, 880), edge = i % 2 ? STAGE.width - 80 : 80;
    const out = edge - x - drift;
    const { keyAt } = follow({
      random, ms: 2 * T + 3400,
      centre: (t) => ({ x: x + drift * Math.min(1, t / (2 * T)) + out * (smooth((t - 2 * T - 200) / 600) - smooth((t - 2 * T - 2000) / 600)), y: 500 }),
    });
    return { missed: positionOf(keyAt(2 * T + 1200)) !== (i % 2 ? 17 : 0), changed: keyAt() !== keyAt(2 * T + 100) };
  }, { missed: 1, changed: 1 }, 1000);
  score.check('% not at the end position near an edge', '', missed, 1);
  score.check('% with other keys after coming back', 'from an edge', changed, 1);
  score.done();
});

// ---- R15: a hand that goes missing for a moment ----

test('R15 a hand unseen for up to 1 s goes on from the keys it had', (t) => {
  const score = scoreboard(t);
  for (const gap of [300, 600, 950]) {
    for (const raised of [false, true]) {
      // Back within 0.3 steps and 0.15 hand sizes, or one to three steps further on.
      for (const steps of [0, 1, -3]) {
        const { changed, loud } = shares((random) => {
          const before = middleOf(between(random, 4, 13)), after = before + (steps + between(random, -0.3, 0.3)) * STEP_PX;
          const drop = between(random, -0.15, 0.15) * 150;
          const { events, keyAt } = follow({
            random, ms: 5000, unseen: (t) => t > 3000 && t < 3000 + gap,
            centre: (t) => ({ x: t > 3010 ? after : before, y: 460 - (raised ? 105 * smooth((t - 1200) / 300) : 0) + (t > 3010 ? drop : 0) }),
          });
          const [first, last] = [keyAt(2900), keyAt()];
          const was = [...Array(18).keys()].find((p) => keyName(p, raised, 0) === first);
          return { changed: last !== keyName(was + steps, raised, 0), loud: events.length > 0 };
        }, { changed: 1, loud: 1 }, 400);
        const label = `${gap} ms, ${raised ? 'raised' : 'white'}, ${steps} steps`;
        score.check('% with other keys', label, changed, 1);
        score.check('% with a note', label, loud, 1);
      }
    }
  }
  score.done();
});

test('R15 a hand unseen for longer than 1 s starts again from its place', () => {
  const random = randomSource(SEED);
  for (let i = 0; i < 200; i++) {
    // Drifts by 1.5 steps first, so that its keys are no longer those of its place.
    const { keyAt } = follow({
      random, ms: 10_000, unseen: (t) => t > 8200 && t < 9300,
      centre: (t) => ({ x: middleOf(6) + 1.6 * STEP_PX * Math.min(1, t / 8000), y: 460 }),
    });
    assert.deepEqual([keyAt(8100), keyAt()], [keyName(6, false, 0), keyName(8, false, 0)]);
  }
});

// ---- R17: the row of a hand that sinks ----

test('R17 a hand that dips and comes back plays the white keys, and one that rests lower can be raised', (t) => {
  const score = scoreboard(t);
  for (const dip of [0.3, 0.5, 0.7]) {
    for (const stay of [500, 1500, 2500]) {
      const { sharp } = shares((random) => {
        const y = between(random, 0.5, 0.78) * STAGE.height;
        const { keys } = follow({ random, ms: 3500 + stay, centre: (t) => ({ x: middleOf(8), y: y + dip * 150 * (smooth((t - 2000) / 300) - smooth((t - 2000 - stay) / 300)) }) });
        return { sharp: keys.some(({ name }) => name !== keyName(8, false, 0)) };
      }, { sharp: 1 }, 400);
      score.check('% playing sharps after a dip', `${dip} hand sizes for ${stay} ms`, sharp, 1);
    }
  }
  const { white } = shares((random) => {
    const y = between(random, 0.5, 0.78) * STAGE.height;
    const { keyAt } = follow({ random, ms: 6300, centre: (t) => ({ x: middleOf(8), y: y + 75 * smooth((t - 1500) / 400) - 105 * smooth((t - 5400) / 300) }) });
    return { white: keyAt() !== keyName(8, true, 0) };
  }, { white: 1 }, 1000);
  score.check('% not raised 3.5 s after settling lower', '', white, 1);
  score.done();
});
