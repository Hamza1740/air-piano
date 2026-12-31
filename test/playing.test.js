// The accuracy targets of REQUIREMENTS.md for taps (R7, R11, R14-R16, R23), measured on simulated noisy hands.
// `SEED=7 npm test` repeats them with other random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loudnessOf } from '../synth.js';
import {
  FIVE, INDEX, LITTLE, MIDDLE, NAMES, RING, SEED, THUMB, keyName, randomSource, run, scoreboard, shares, smooth, tapShape,
} from './simulation.js';

const REST = 500; // ms at rest at the beginning of a trial
const POSITION = 8; // where the hand below is: its centre is at 0.476 of the width and 0.76 of the height

/**
 * Plays one trial under the standard conditions and returns the `down` events, timed from REST, when the
 * first finger starts down. `taps` are {f, depth, delay}. `pace` stretches the time a tap takes, and `also(t)`
 * adds other movement of the five fingers. `key` is the name of the key that would sound, if it is right.
 */
function perform({ random, taps, down = 100, pace = 1, ms, size = 150, also, ...conditions }) {
  const last = Math.max(0, ...taps.map((tap) => tap.delay ?? 0));
  const phase = random.uniform() * 6;
  const drift = (t) => ({ x: 3 * Math.sin(t / 500 + phase), y: 3 * Math.cos(t / 600 + phase) });
  const origin = drift(REST);
  const wrist = (t) => ({ x: 600 + drift(t).x - origin.x, y: 660 + drift(t).y - origin.y });
  const drops = (t) => {
    const lowered = also?.(t - REST) ?? [0, 0, 0, 0, 0];
    for (const { f, depth, delay = 0 } of taps) lowered[f] += depth * tapShape((t - REST - delay) / pace, down);
    return lowered;
  };
  return run({ ...conditions, random, ms: ms ?? REST + last + 500, hands: [{ size, wrist, drops }] })
    .filter((e) => e.type === 'down')
    .map((e) => ({ ...e, at: e.at - REST, key: e.key.name === keyName(POSITION, false, e.f) && e.key.name }));
}

/** Repeats a performance and returns the shares, in %, of missed, extra and late trials. */
function rates(options, limits, trials) {
  const intended = options.taps.filter((tap) => !tap.dragged);
  const lateLimits = limits.late === undefined ? {} : Object.fromEntries(intended.map((_, j) => [`late${j}`, limits.late]));
  const { missed, extra, ...late } = shares((random) => {
    const notes = perform({ ...options, random });
    return {
      missed: intended.some(({ f }) => !notes.some((n) => n.f === f && n.key)),
      extra: notes.some((n, j) => !intended.some(({ f }) => f === n.f) || notes.findIndex((o) => o.f === n.f) !== j),
      ...Object.fromEntries(intended.map(({ f, delay = 0 }, j) => [`late${j}`, !(notes.find((n) => n.f === f)?.at - delay <= 140)])),
    };
  }, { missed: limits.missed ?? 100, extra: limits.extra ?? 100, ...lateLimits }, trials);
  return { missed, extra, late: Math.max(...Object.values(late)) };
}

// ---- R14: neighbours and chords ----

const ONE_NEIGHBOUR = [[RING, LITTLE], [RING, MIDDLE], [LITTLE, RING], [MIDDLE, RING], [MIDDLE, INDEX]];
const oneFollows = (share) => ONE_NEIGHBOUR.map(([f, g]) => [f, { [g]: share }]);

for (const [name, cases, conditions, extra] of [
  ['usual follow', [
    [RING, { [LITTLE]: 0.4, [MIDDLE]: 0.45 }], [LITTLE, { [RING]: 0.45 }], [MIDDLE, { [RING]: 0.4, [INDEX]: 0.25 }],
  ], {}, 2],
  ['one follows 50 %', oneFollows(0.5), {}, 5],
  ['one follows 45 %, 3 px noise', oneFollows(0.45), { noise: 3 }, 8],
  ['one follows 40 %, 100 px hand', oneFollows(0.4), { size: 100 }, 5],
]) {
  test(`R14 a single tap gives one note: ${name}`, (t) => {
    const score = scoreboard(t);
    for (const [f, follow] of cases) {
      for (const depth of [0.45, 0.6]) {
        for (const delay of [0, 30]) {
          const dragged = Object.entries(follow).map(([g, share]) => ({ f: Number(g), depth: depth * share, delay, dragged: true }));
          const result = rates({ ...conditions, taps: [{ f, depth }, ...dragged] }, { missed: 1, extra });
          const label = `${NAMES[f]} dragging ${dragged.map((d) => NAMES[d.f])}, drop ${depth}, lag ${delay}`;
          score.check('% extra', label, result.extra, extra);
          score.check('% missed', label, result.missed, 1);
        }
      }
    }
    score.done();
  });
}

test('R14 and R7 chords of adjacent fingers play in full and in time', (t) => {
  const score = scoreboard(t);
  for (const f of [THUMB, INDEX, MIDDLE, RING]) {
    for (const depth of [0.45, 0.6]) {
      for (const share of [0.8, 1]) {
        for (const delay of [0, 30, 60, 100]) {
          const result = rates({ taps: [{ f, depth }, { f: f + 1, depth: depth * share, delay }] }, { missed: delay === 100 ? 5 : 3, extra: 2, late: 5 });
          const label = `${NAMES[f]}+${NAMES[f + 1]}, drop ${depth}, second ${share} as deep, ${delay} ms later`;
          score.check(delay === 100 ? '% missed 100 ms apart' : '% missed', label, result.missed, delay === 100 ? 5 : 3);
          score.check('% extra', label, result.extra, 2);
          score.check('% later than 140 ms', label, result.late, 5);
        }
      }
    }
  }
  score.done();
});

test('R14 and R7 chords with a finger dragged along between them', (t) => {
  const score = scoreboard(t);
  for (const depth of [0.45, 0.6]) {
    for (const delay of [0, 30]) {
      const drag = (f, share) => ({ f, depth: depth * share, delay, dragged: true });
      for (const taps of [
        [{ f: RING, depth }, { f: LITTLE, depth }, drag(MIDDLE, 0.45)],
        [{ f: THUMB, depth }, { f: MIDDLE, depth }, { f: LITTLE, depth }, drag(RING, 0.45), drag(INDEX, 0.25)],
      ]) {
        const result = rates({ taps }, { missed: 3, extra: 2, late: 5 });
        const label = `${taps.length - 1} fingers, drop ${depth}, lag ${delay}`;
        score.check('% missed', label, result.missed, 3);
        score.check('% extra', label, result.extra, 2);
        score.check('% later than 140 ms', label, result.late, 5);
      }
    }
  }
  score.done();
});

test('R14 index, middle and ring one after another all play', (t) => {
  const score = scoreboard(t);
  for (const depth of [0.45, 0.6]) {
    for (const share of [0.8, 1]) {
      for (const gap of [120, 150, 200, 250]) {
        const result = rates({ taps: [{ f: INDEX, depth }, { f: MIDDLE, depth: depth * share, delay: gap }, { f: RING, depth, delay: 2 * gap }] }, { missed: 3, extra: 2 });
        const label = `drop ${depth}, second ${share} as deep, ${gap} ms apart`;
        score.check('% missed', label, result.missed, 3);
        score.check('% extra', label, result.extra, 2);
      }
    }
  }
  score.done();
});

test('R14 a soft note plays soon after a stronger one', (t) => {
  const score = scoreboard(t);
  for (const low of [THUMB, INDEX, MIDDLE, RING]) {
    for (const [f, g] of [[low, low + 1], [low + 1, low]]) {
      for (const [depth, share] of [[0.45, 0.6], [0.45, 0.7], [0.6, 0.5], [0.6, 0.6], [0.6, 0.7]]) {
        for (const delay of [200, 250]) {
          const result = rates({ taps: [{ f, depth }, { f: g, depth: depth * share, delay }] }, { missed: 3, extra: 2 });
          const label = `${NAMES[f]} then ${NAMES[g]}, drop ${depth}, second ${share} as deep, ${delay} ms later`;
          score.check('% missed', label, result.missed, 3);
          score.check('% extra', label, result.extra, 2);
        }
      }
    }
  }
  score.done();
});

test('R14 one finger repeats at 4 and 5 notes a second', (t) => {
  const score = scoreboard(t);
  for (const [gap, limit] of [[250, 2], [200, 5]]) {
    for (const f of FIVE) {
      const taps = [0, 1, 2, 3].map((i) => ({ f, depth: 0.45, delay: i * gap }));
      const { missed, extra } = shares((random) => {
        const notes = perform({ random, taps, pace: gap / 300 });
        const own = notes.filter((n) => n.f === f && n.key).length;
        return { missed: Math.max(0, 4 - own) / 4, extra: notes.length > 4 || own < notes.length };
      }, { missed: limit, extra: 2 });
      score.check(`% of notes missed, ${gap} ms apart`, NAMES[f], missed, limit);
      score.check('% extra', `${NAMES[f]}, ${gap} ms apart`, extra, 2);
    }
  }
  score.done();
});

test('R14 a neighbour that follows 60 to 100 ms late does not play', (t) => {
  const score = scoreboard(t);
  for (const [delay, limit] of [[60, 3], [80, 5], [100, 10]]) {
    for (const [f, g] of ONE_NEIGHBOUR) {
      for (const depth of [0.45, 0.6]) {
        const result = rates({ taps: [{ f, depth }, { f: g, depth: 0.45 * depth, delay, dragged: true }] }, { missed: 1, extra: limit });
        const label = `${NAMES[f]} dragging ${NAMES[g]}, drop ${depth}`;
        score.check(`% extra, ${delay} ms late`, label, result.extra, limit);
        score.check('% missed', label, result.missed, 1);
      }
    }
  }
  score.done();
});

test('R14 raised fingers that settle after another finger strikes do not play', (t) => {
  const score = scoreboard(t);
  for (const lift of [0.15, 0.2, 0.3]) {
    for (const stay of [0, 500, 1500]) {
      for (const lag of [0, 100, 200, 300]) {
        for (const f of FIVE) {
          const strike = 150 + stay; // after they began to rise
          const also = (t) => FIVE.map((g) => lift * (smooth((t - strike - (g === f ? 0 : lag)) / 100) - smooth(t / 150)));
          const result = rates({ also, taps: [{ f, depth: 0.45, delay: strike }] }, { missed: 1, extra: 2 });
          const label = `${NAMES[f]}, raised ${lift} for ${stay} ms, settling after ${lag} ms`;
          score.check('% extra', label, result.extra, 2);
          score.check('% missed', label, result.missed, 1);
        }
      }
    }
  }
  score.done();
});

test('R14 a quick tap plays, even when it falls between two frames', (t) => {
  const score = scoreboard(t);
  for (const [down, up, limit] of [[40, 120, 3], [60, 100, 3], [40, 80, 10]]) {
    for (const depth of [0.35, 0.45]) {
      for (const f of FIVE) {
        const also = (t) => FIVE.map((g) => (g === f ? depth * (smooth(t / down) - smooth((t - down) / up)) : 0));
        const { missed, extra, late } = shares((random) => {
          const notes = perform({ random, taps: [], also, ms: 1200, fps: 27, noise: 1.5, size: 180 });
          const note = notes.find((n) => n.f === f && n.key);
          return { missed: !note, extra: notes.length > 1 || (notes.length === 1 && !note), late: Boolean(note) && note.at > 140 };
        }, { missed: limit, extra: 2, late: 5 });
        const label = `${NAMES[f]}, drop ${depth}`;
        score.check(`% missed, down in ${down} and up in ${up} ms`, label, missed, limit);
        score.check('% extra', `${label}, ${down}/${up} ms`, extra, 2);
        score.check('% later than 140 ms', `${label}, ${down}/${up} ms`, late, 5);
      }
    }
  }
  score.done();
});

test('R14 a fingertip that jumps for one frame seldom plays', (t) => {
  const score = scoreboard(t);
  const { played } = shares((random, i) => {
    const jump = 0.25 + 0.35 * random.uniform(), at = 400 + 200 * random.uniform();
    let jumped;
    const also = (t) => FIVE.map((f) => (f === i % 5 && t >= at && (jumped ??= t) === t ? jump : 0));
    return { played: perform({ random, taps: [], also, ms: 1400 }).length > 0 };
  }, { played: 5 }, 2000);
  score.check('% of jumps that play', '', played, 5);
  score.done();
});

// ---- R7, R11, R15, R16 ----

test('R7 single taps are detected within 110 ms, and half of them within 75 ms', (t) => {
  const score = scoreboard(t);
  const timeOf = (random, f) => perform({ random, taps: [{ f, depth: 0.45 }] }).find((n) => n.f === f)?.at;
  for (const f of FIVE) {
    score.check('% later than 110 ms', NAMES[f], shares((random) => ({ late: !(timeOf(random, f) <= 110) }), { late: 5 }).late, 5);
  }
  score.check('% later than 75 ms', 'all fingers', shares((random, i) => ({ slow: !(timeOf(random, i % 5) <= 75) }), { slow: 50 }, 2000).slow, 50);
  score.done();
});

test('R15 a lost frame does not normally cost a note', (t) => {
  const score = scoreboard(t);
  for (const [loss, limit] of [[0.02, 5], [0.05, 10]]) {
    for (const f of FIVE) {
      score.check(`% missed, ${100 * loss} % of frames lost`, NAMES[f], rates({ loss, taps: [{ f, depth: 0.45 }] }, { missed: limit }, 1000).missed, limit);
    }
  }
  score.done();
});

test('R15 lost frames cause no notes from a resting hand', () => {
  assert.deepEqual(perform({ random: randomSource(SEED), taps: [], loss: 0.05, ms: 5 * 60_000 }), []);
});

test('R11 a resting hand is quiet at every sensitivity', (t) => {
  const score = scoreboard(t);
  for (const [noise, limit] of [[2, 1], [3, 5]]) {
    for (let sensitivity = 1; sensitivity <= 10; sensitivity++) {
      const notes = perform({ random: randomSource(SEED), taps: [], noise, sensitivity, ms: 10 * 60_000 });
      score.check(`false notes per minute, ${noise} px`, `sensitivity ${sensitivity}`, notes.length / 10, limit);
    }
  }
  score.done();
});

test('R11 a small resting hand is quiet up to sensitivity 5', (t) => {
  const score = scoreboard(t);
  for (let sensitivity = 1; sensitivity <= 5; sensitivity++) {
    const notes = perform({ random: randomSource(SEED), taps: [], size: 100, sensitivity, ms: 10 * 60_000 });
    score.check('false notes per minute, 100 px hand', `sensitivity ${sensitivity}`, notes.length / 10, 1);
  }
  score.done();
});

test('R11 the highest sensitivity plays a drop of 0.2', (t) => {
  const score = scoreboard(t);
  for (const f of FIVE) {
    score.check('% missed', NAMES[f], rates({ sensitivity: 10, taps: [{ f, depth: 0.2 }] }, { missed: 2 }).missed, 2);
  }
  score.done();
});

test('R16 taps at 20 fps with a drop of 0.3 play', (t) => {
  const score = scoreboard(t);
  for (const f of FIVE) {
    score.check('% missed', NAMES[f], rates({ fps: 20, taps: [{ f, depth: 0.3 }] }, { missed: 2 }).missed, 2);
  }
  score.done();
});

// ---- R23: touch ----

/** Loudness in dB of ordinary-depth taps of all fingers whose downstroke takes `down` ms. */
function loudness(down, conditions = {}) {
  const random = randomSource(SEED + down);
  const values = [];
  for (let i = 0; i < 1500; i++) {
    const f = FIVE[i % 5];
    const note = perform({ random, down, taps: [{ f, depth: 0.45 }], ...conditions }).find((n) => n.f === f);
    if (note) values.push(loudnessOf(note.speed));
  }
  return values;
}
const outOfOrder = (loud, soft) => {
  const pairs = Math.min(loud.length, soft.length);
  return (100 * loud.slice(0, pairs).filter((value, i) => !(value > soft[i])).length) / pairs;
};

test('R23 a faster tap plays louder, and even playing sounds even', (t) => {
  const score = scoreboard(t);
  score.check('% hard not louder than soft', 'standard', outOfOrder(loudness(60), loudness(180)), 5);
  for (const conditions of [{ noise: 3 }, { fps: 20 }, { clock: 8 }]) {
    score.check('% hard not louder than soft, worse conditions', JSON.stringify(conditions),
      outOfOrder(loudness(60, conditions), loudness(180, conditions)), 10);
  }
  const ordinary = loudness(100).sort((a, b) => a - b);
  score.check('% ordinary not louder than soft', 'standard', outOfOrder(loudness(100), loudness(180)), 10);
  score.check('dB between the 10th and 90th percentile of ordinary taps', '', ordinary[Math.floor(0.9 * ordinary.length)] - ordinary[Math.floor(0.1 * ordinary.length)], 4);
  score.done();
  const range = loudnessOf(100) - loudnessOf(0);
  assert.ok(range >= 8 && range <= 10, `${range} dB`);
});
