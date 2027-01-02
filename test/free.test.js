// Free play (R29): whatever the hands do, the notes of a row fit together. `SEED=7 npm test` uses other random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FingerKeys } from '../keyboard.js';
import { FIVE, SEED, STAGE, STEP, between, freeName, middleOf, notesOf, pick, randomSource, run, smooth, tapShape, wristFor } from './simulation.js';

const STEP_PX = STEP * STAGE.width;

test('R29 free play: every position plays its five notes, in both rows', () => {
  const heard = new Map();
  for (let position = 0; position < 18; position++) {
    for (const raised of [false, true]) {
      const events = notesOf(run({
        random: randomSource(SEED), noise: 0, ms: 3700, piano: 'free',
        hands: [{
          drops: (t) => FIVE.map((f) => 0.45 * tapShape(t - 900 - 550 * f)),
          wrist: wristFor((t) => ({ x: middleOf(position), y: 420 - (raised ? 105 * smooth((t - 500) / 300) : 0) })),
        }],
      }));
      assert.deepEqual(events.map((e) => e.key.name), FIVE.map((f) => freeName(position, raised, f)));
      for (const { key } of events) heard.set(key.name, key.midi);
    }
  }
  assert.equal(heard.size, 44);
  assert.deepEqual([heard.get('G2'), heard.get('C4'), heard.get('F#4'), heard.get('A#6')], [43, 60, 66, 94]);
});

test('R29 free play is what a page gets that asks for nothing, and the switch holds from the next tap', () => {
  const keys = new FingerKeys();
  const landmarks = [Array.from({ length: 21 }, (_, i) => ({ x: 0.5 + (i % 5) / 100, y: 0.9 - i / 50 }))];
  const name = (t) => keys.read({ landmarks, video: STAGE, stage: STAGE, t }).hands[0].tips.map((tip) => tip.key.name[0]).join('');
  assert.ok(!/[FB]/.test(name(0)));
  keys.piano = 'full';
  assert.match(name(30), /[FB]/);
});

/** One hand that taps, swipes, shifts and raises itself at random for 20 s. If it `leaves`, it goes away once while raised. */
function improvise(random, home, leaves) {
  const moves = [], taps = [], rows = [];
  let place = home, raised = false, t = 900, away;
  while (t < 19_000) {
    const what = pick(random, ['tap', 'tap', 'tap', 'chord', 'swipe', 'shift', 'row']);
    const by = pick(random, [-3, -2, -1, 1, 2, 3]), to = Math.abs(place + by - home) > 3 ? -by : by;
    if (what === 'tap' || what === 'chord') {
      for (const f of what === 'tap' ? [pick(random, FIVE)] : [0, 2, 4]) taps.push({ f, from: t, to: t + 180 });
      t += between(random, 330, 600);
    } else if (what === 'row') {
      rows.push({ at: t, from: raised });
      raised = !raised;
      t += 900;
      if (raised && leaves && !away) {
        away = { from: t, to: t + between(random, 1200, 4000) };
        rows.push({ at: t + 300, from: raised }); // it comes back at the height of the white keys
        raised = false;
        t = away.to + 600;
      }
    } else {
      const start = what === 'swipe' ? t + 300 : t, ms = between(random, 90, 140) * Math.abs(to) + 100;
      if (what === 'swipe') taps.push({ f: pick(random, FIVE), from: t, to: start + ms + 200 });
      moves.push({ start, ms, to });
      place += to;
      t = start + ms + 600;
    }
  }
  return {
    rows,
    seen: (at) => !(at > away?.from && at < away.to),
    centre: (at) => ({
      x: middleOf(home) + STEP_PX * moves.reduce((sum, { start, ms, to }) => sum + to * smooth((at - start) / ms), 0),
      y: 480 - 105 * rows.reduce((sum, { at: start, from }) => sum + (from ? -1 : 1) * smooth((at - start) / 250), 0),
    }),
    drops: (at) => FIVE.map((f) => 0.45 * taps.reduce((sum, tap) => sum + (tap.f === f ? smooth((at - tap.from) / 100) - smooth((at - tap.to) / 120) : 0), 0)),
    /** The row the hand is in at `at`, or undefined while it changes. */
    rowAt(at) {
      const last = rows.findLast((row) => row.at <= at);
      return !last ? false : at - last.at < 500 ? undefined : !last.from;
    },
  };
}

test('R29 two hands that do anything play only notes that fit, each in its own row', (t) => {
  const random = randomSource(SEED), heard = { white: new Set(), black: new Set() };
  let notes = 0, slides = 0, apart = 0;
  for (let trial = 0; trial < 1000; trial++) {
    const players = [improvise(random, 4, trial % 4 === 0), improvise(random, 13)];
    const sides = new Map(); // tracker's hand number -> player
    const events = run({
      random, ms: 20_000, piano: 'free',
      hands: players.map(({ centre, drops, seen }) => ({ wrist: wristFor(centre), drops, seen })),
      onFrame: (at, hands) => { for (const { id, centre } of hands) if (!sides.has(id)) sides.set(id, players[Number(centre.x > 640)]); },
    });
    for (const event of notesOf(events)) {
      const { rowAt } = sides.get(Number(event.finger.split(':')[0]));
      const row = rowAt(event.began ?? event.at);
      heard[event.key.black ? 'black' : 'white'].add(event.key.midi);
      if (row !== undefined) assert.equal(event.key.black, row, `trial ${trial}, ${event.type} at ${event.at}`);
      notes++;
      if (event.type === 'slide') slides++;
      if (players[0].rowAt(event.at) !== players[1].rowAt(event.at)) apart++;
    }
  }
  t.diagnostic(`${notes} notes, ${slides} of them in swipes, ${apart} with the hands in different rows`);
  assert.ok(notes > 30_000 && slides > 5000 && apart > 5000);
  for (const row of Object.values(heard)) {
    for (const a of row) for (const b of row) assert.ok(![1, 6, 11].includes(Math.abs(a - b) % 12), `${a} and ${b} clash`);
  }
});
