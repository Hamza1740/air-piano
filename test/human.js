// A human hand for the tests (R33): the recorded sweeps made faster, and sweeps built from the habits of the same player.
// All figures come from the recordings of one person on one evening.
import { FingerKeys } from '../keyboard.js';
import { RECORDINGS, TRAVELS, isComplete, isPressed, measure, replay, sweepsIn } from './real-hands.js';
import { CENTRE, FIVE, INDEX, MIDDLE, STAGE, STEP, between, middleOf, notesOf, pick, randomSource, run, smooth, wristFor } from './simulation.js';

const STEP_MS = 5; // how finely the way of a hand is worked out

// What blur does to the tracker, by the speed of the hand in keys a second.
const lossAt = (rate) => Math.min(0.3, 0.006 * Math.max(0, rate - 5)); // share of the pictures after which the hand is lost,
const LOST_MS = [240, 300, 336, 364, 400, 432, 486, 581, 600, 668, 845, 850, 933, 968, 1000, 1000, 1069, 1200, 1267, 1400, 1452, 1564, 1568, 1661, 1700]; // for so long
const bendAt = (rate) => (rate < 5 ? 0 : rate < 10 ? 0.004 : rate < 15 ? 0.014 : rate < 20 ? 0.04 : 0.08); // share with a bent palm
const BENT = [5, 9]; // the knuckles that are then
const BEND = { x: 0.5, y: 0.4 }; // this far from their place, in hand sizes

/** One picture of a hand that is bent. */
function bend(hand) {
  const size = Math.hypot((hand[0].x - hand[9].x) * 16 / 9, hand[0].y - hand[9].y);
  return hand.map(({ x, y }, i) => (BENT.includes(i) ? { x: x - (BEND.x * size * 9) / 16, y: y + BEND.y * size } : { x, y }));
}

/**
 * The frames of a recorded step, {t, hands, whole}, with the hand `faster` while it travels, and seen again at the step's
 * own uneven times. With `losses` it is lost, and with `bends` bent, as much more often as a hand of that speed is.
 * `whole` are the hands without that.
 */
function speedUp(random, frames, { faster, losses, bends }) {
  const keys = frames.map(({ hands: [hand] }) => hand && measure(hand).key), gaps = frames.slice(1).map(({ t }, i) => t - frames[i].t);
  const times = [0];
  gaps.forEach((gap, i) => {
    const speed = Math.abs(keys[i + 1] - keys[i]) / gap;
    times.push(times[i] + (speed > TRAVELS && speed < 0.045 ? gap / faster : gap));
  });
  const seen = [];
  let t = between(random, 0, 30), next = 1, turn = Math.floor(random.uniform() * gaps.length), lostUntil = -1, before;
  while (t < times.at(-1)) {
    while (times[next] < t) next++;
    const a = frames[next - 1].hands, b = frames[next].hands, share = (t - times[next - 1]) / (times[next] - times[next - 1] || 1);
    const same = Math.abs(keys[next] - keys[next - 1]) < 3;
    const whole = !same ? (share < 0.5 ? a : b) : a.slice(0, b.length).map((hand, h) => hand.map(({ x, y }, i) => ({ x: x + (b[h][i].x - x) * share, y: y + (b[h][i].y - y) * share })));
    const key = whole[0] && measure(whole[0]).key, rate = before && whole[0] ? (1000 * Math.abs(key - before.key)) / (t - before.t) : 0;
    before = whole[0] && { key, t };
    const further = (chance) => random.uniform() < chance(rate) - chance(rate / faster);
    if (losses && t > lostUntil && rate < 60 && further(lossAt)) lostUntil = t + pick(random, LOST_MS);
    seen.push({ t, whole, hands: t <= lostUntil ? [] : bends && further(bendAt) ? whole.map(bend) : whole });
    t += gaps[turn = (turn + 1) % gaps.length];
  }
  return seen;
}

/** The recorded sweeps, `faster`, six times for each of the `seeds`: how many of the pressed ones are complete, and how many of their keys play, in %. */
export function fasterSweeps({ seeds, ...conditions }) {
  const sweeps = [];
  for (const random of seeds.map(randomSource)) for (const [, steps] of RECORDINGS.flatMap((recording) => Array(6).fill(recording))) {
    const fingerKeys = new FingerKeys();
    let offset = 0;
    for (const step of steps.filter(({ name }) => !/jump|free/.test(name))) {
      const frames = speedUp(random, step.frames, conditions), replayed = replay(fingerKeys, step, frames, offset);
      let last;
      const truth = replayed.map(({ t, slides }, k) => { // where the hand went, also while it was not seen
        const away = ({ key }) => Math.abs(key - (last ?? key)), [hand] = frames[k].whole.map(measure).sort((a, b) => away(a) - away(b));
        last = hand?.key ?? last;
        return { t, slides, hand };
      });
      sweeps.push(...sweepsIn(truth, { faster: conditions.faster, late: 40 }));
      offset += frames.at(-1).t + 3000;
    }
  }
  const pressed = sweeps.filter(isPressed), open = sweeps.filter(({ depth }) => depth < 0.25), sum = (list, value) => list.reduce((total, sweep) => total + value(sweep), 0);
  return {
    count: pressed.length, rate: sum(pressed, ({ rate }) => rate) / pressed.length, complete: (100 * pressed.filter(isComplete).length) / pressed.length,
    keys: (100 * sum(pressed, ({ keys, played }) => Math.min(keys, played))) / sum(pressed, ({ keys }) => keys), unpressed: sum(open, ({ played }) => played) / open.length,
  };
}

/** A value of a habit: nine in ten are above `low`, half above `middle`, and one in ten above `high`. The extremes are left out. */
const habit = (random, low, middle, high) => {
  const u = 2 * random.uniform() - 1;
  return middle + (u < 0 ? u * (middle - low) : u * (high - middle));
};
const some = (random, share) => random.uniform() < share;

/**
 * The way of a hand that sweeps, in keys at each `STEP_MS` from when it sets off: it starts and stops softly, and is slower
 * in the middle. If the finger is pressed on the way, the hand creeps along until then, for `creep` ms.
 */

function wayOf(random, keys, rate, creep) {
  const ms = (1200 * keys) / rate, soft = 0.713; // the rate leaves out the slow ends, and `smooth` is at 80 % after this share
  let start = habit(random, 180, 230, 400) / soft, stop = habit(random, 120, 260, 430) / soft;
  const fit = Math.min(1, ms / (start + stop)), dip = 1 - habit(random, 0.37, 0.63, 0.72), slow = creep && habit(random, 1, 3, 9) / 1000;
  [start, stop] = [start * fit, stop * fit];
  const pace = Array.from({ length: Math.ceil(ms / STEP_MS) }, (_, i) => {
    const t = (i + 0.5) * STEP_MS;
    return smooth(t / start) * smooth((ms - t) / stop) * (1 - dip * Math.sin((Math.PI * t) / ms) ** 4);
  });
  const scale = keys / pace.reduce((sum, v) => sum + v * STEP_MS, 0), way = [0];
  for (let t = 0; t < creep; t += STEP_MS) way.push(way.at(-1) + slow * smooth(t / 80) * STEP_MS);
  const pressedAt = way.length - 1;
  for (const v of pace) way.push(way.at(-1) + Math.max(scale * v, way.length - pressedAt < pace.length / 2 ? slow : 0) * STEP_MS);
  const at = (t) => way[Math.min(way.length - 1, Math.max(0, Math.round(t / STEP_MS)))];
  return { at, ms: (way.length - 1) * STEP_MS, fastest: 1000 * scale * Math.max(...pace) };
}

/**
 * One sweep in free play, `faster` than in life. `quirk`: 'early' lifts on the way, 'over' goes too far and comes back,
 * 'tired' presses less deep, 'edge' ends at the side of the picture, 'return' goes back without a press, and 'again' is
 * lost on the way and tries again at once. Returns how many keys it went with the finger down and how many played,
 * whether any played on the way back, whether another finger struck, and whether the second try was silent, if the hand was
 * seen again in time for it.
 */
export function humanSweep(random, { faster = 1, blur = false, quirk }) {
  const f = pick(random, [INDEX, MIDDLE]), side = pick(random, [-1, 1]), keys = Math.round(habit(random, 6, 8, 10)), size = 150;
  const late = some(random, 13 / 40), creep = late ? between(random, 50, 600) : 0;
  const { at, ms, fastest } = wayOf(random, keys, faster * habit(random, 6.6, 11, 13.7), creep), whole = at(ms);
  const down = 1500, start = late ? down - creep : down + between(random, 50, 400), end = start + ms;
  const early = quirk === 'early' || some(random, 3 / 42), lift = early ? end - between(random, 0.12, 0.35) * ms : end + between(random, 50, 300);
  const over = quirk === 'over' ? habit(random, 0, 0.3, 2.8) : 0, back = quirk === 'return' || quirk === 'again';
  const turn = Math.max(end, lift + 120) + (quirk === 'again' ? between(random, 100, 500) : habit(random, 70, 300, 1500)); // and back
  const go = (t) => at(t - start) * (1 + over / whole) - over * smooth((t - end - 60) / 200) - (back ? at(t - turn) : 0);
  const along = (t) => at(t - start) / whole;
  const depth = quirk === 'tired' ? between(random, 0.3, 0.4) : habit(random, 0.57, 0.72, 1.12), float = habit(random, -0.24, 0, 0.19), neighbour = habit(random, 0.08, 0.3, 0.74);
  const climb = habit(random, -0.23, 0, 0.24) * size, arc = habit(random, 0.07, 0.14, 0.24) * size * (some(random, 0.8) ? 1 : -1);
  const tilt = (habit(random, 11, 19, 39) * pick(random, [-1, 1]) * Math.PI) / 180, grown = habit(random, 1.08, 1.13, 1.23) - 1, fps = between(random, 20, 27);
  const reach = Math.ceil(whole + over), room = Math.max(0, 17 - reach), low = quirk === 'edge' ? room : between(random, 0, room), from = side > 0 ? low : 17 - low;

  let lostUntil = -1, bent = false;
  if (quirk === 'again') lostUntil = start + between(random, 0.3, 0.7) * ms; // it is lost from then on
  const gone = quirk === 'again' ? [lostUntil, lostUntil + pick(random, LOST_MS)] : [];
  const seen = (t) => {
    if (t > gone[0] && t < gone[1]) return false;
    const rate = (1000 * Math.abs(go(t + 15) - go(t - 15))) / 30;
    bent = blur && some(random, bendAt(rate));
    if (blur && t > lostUntil && some(random, lossAt(rate))) lostUntil = t + pick(random, LOST_MS);
    return !blur || t > lostUntil;
  };
  const shape = (i, [x, y], t) => {
    const angle = tilt * along(t), scale = 1 + grown * along(t), dx = (x - CENTRE.x) * scale, dy = (y - CENTRE.y) * scale, twist = bent && BENT.includes(i);
    return [CENTRE.x + dx * Math.cos(angle) - dy * Math.sin(angle) + (twist ? BEND.x : 0), CENTRE.y + dx * Math.sin(angle) + dy * Math.cos(angle) + (twist ? BEND.y : 0)];
  };
  const pressed = (t) => smooth((t - down) / 110) - smooth((t - lift) / 120) + (quirk === 'again' ? smooth((t - turn + 110) / 110) : 0);
  const notes = notesOf(run({
    random, fps, piano: 'free', ms: (back ? turn + ms : Math.max(end, lift)) + 500,
    hands: [{
      seen, shape,
      wrist: wristFor((t) => ({ x: middleOf(from + side * go(t)), y: 440 + climb * along(t) + 4 * arc * along(t) * (1 - along(t)) })),
      drops: (t) => FIVE.map((g) => pressed(t) * (g === f ? depth - float * along(t) : Math.abs(g - f) === 1 ? neighbour * depth : 0)),
    }],
  }));
  const wanted = Math.max(0, Math.round(go(Math.min(lift, end))) - Math.round(go(down))), slid = notes.filter((note) => note.type === 'slide' && note.at <= lift + 100).length;
  return {
    wanted, slid, fastest, short: slid < wanted - 1, over: slid > wanted + 2, back: notes.some(({ at }) => at > lift + 150),
    others: notes.filter(({ type, at }) => type === 'down' && at < lift + 150).length > 1,
    again: gone[1] < turn - 260, silent: !notes.some((note) => note.type === 'down' && note.f === f && note.at > turn - 110),
  };
}
