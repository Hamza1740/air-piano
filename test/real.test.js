// The player's own sweeps as regression tests (R32), and a human hand that is a little faster (R33).
// `KEPT=1 npm test` also judges the parts that are kept aside for the reviewer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FingerKeys, PIANOS } from '../keyboard.js';
import { fasterSweeps, humanSweep } from './human.js';
import { KEPT, RECORDINGS, isComplete, isPressed, replay, sweepsIn } from './real-hands.js';
import { SEED, scoreboard, shares } from './simulation.js';

const skip = !RECORDINGS.length && 'the recordings in test/real-hands/ are not here';

/** What each step of the recordings plays: {recording, name, frames, slid, struck, sweeps}. */
const replayed = () => RECORDINGS.flatMap(([recording, steps]) => {
  const fingerKeys = new FingerKeys();
  return steps.map((step) => {
    const frames = replay(fingerKeys, step, step.frames, step.go), playing = frames.filter(({ t }) => t >= -500);
    const count = (wanted) => playing.flatMap(({ events }) => events).filter(({ type }) => type === wanted).length;
    return { recording, name: step.name, frames, slid: count('slide'), struck: count('down'), sweeps: sweepsIn(frames.filter(({ t }) => t > -800)) };
  });
});

test('R32 the recorded hands play the keys they sweep over, and no more notes than before', { skip }, (t) => {
  const wrong = [], steps = replayed();
  for (const { recording, name, slid, struck } of steps) {
    // Swept keys at least, and notes struck at most. The end of the third is kept aside, and has its own limits.
    const [least, most] = {
      first: { slow: [75, 17], medium: [66, 9], fast: [33, 10], back: [64, 7], jump: [0, 26], free: [8, 60] },
      second: { slow: [66, 22], medium: [12, 19], fast: [26, 6], back: [17, 28], jump: [19, 17], free: [41, 95] },
      third: { automatic: KEPT ? [54, 5] : [25, 2] },
    }[recording][name];
    t.diagnostic(`${recording} ${name}: ${slid} swept (at least ${least}), ${struck} struck (at most ${most})`);
    if (slid < least || struck > most) wrong.push(`${recording} ${name}: ${slid} swept, ${struck} struck`);
  }
  const pressed = steps.flatMap(({ sweeps }) => sweeps).filter(isPressed), complete = pressed.filter(isComplete).length;
  const played = pressed.reduce((sum, sweep) => sum + sweep.played, 0);
  const [all, mostComplete, mostPlayed] = KEPT ? [48, 38, 348] : [29, 21, 207]; // without what is kept aside: three quarters of the way to the prototype too
  t.diagnostic(`${complete} of ${pressed.length} pressed sweeps complete (at least ${mostComplete}), ${played} keys (at least ${mostPlayed})`);
  if (!KEPT) t.diagnostic('without the parts that are kept aside');
  if (pressed.length !== all || complete < mostComplete || played < mostPlayed) wrong.push('too few complete sweeps');

  const sliding = (recording, name, from, to) => steps.find((step) => step.recording === recording && step.name === name)
    .frames.filter(({ t }) => t >= from && t <= to).flatMap(({ events }) => events).filter(({ type }) => type !== 'up');
  if (steps.find(({ recording, name }) => recording === 'first' && name === 'jump').slid) wrong.push('a swept key in the jumps');
  if (sliding('third', 'automatic', 6500, 7468).length) wrong.push('a note while the hand goes back without a press');
  for (const from of [5564, 6564, 9496, 13296]) {
    if (sliding('second', 'jump', from, from + 450).some(({ type }) => type === 'slide')) wrong.push(`a swept key in the jump at ${from}`);
  }
  assert.deepEqual(wrong, []);
});

test('R31 a sweep that is lost for good hardly runs past the place where the hand stopped', { skip }, (t) => {
  let cuts = 0, past = 0, far = 0, most = 0;
  for (const step of RECORDINGS.flatMap(([, steps]) => steps)) {
    const play = (frames) => replay(new FingerKeys(), step, frames, step.go), whole = play(step.frames);
    for (const sweep of sweepsIn(whole.filter(({ t }) => t > -800)).filter((sweep) => isPressed(sweep) && isComplete(sweep))) {
      const on = whole.filter(({ t }) => t >= sweep.from && t <= sweep.to);
      if (on.some(({ t, hand }, i) => !hand || t - (on[i - 1]?.t ?? t) > 100)) continue; // where the hand went is not known throughout
      const side = Math.sign(on.at(-1).hand.key - on[0].hand.key), { white } = PIANOS[step.piano];
      const last = (frames) => Math.max(...frames.filter(({ t }) => t >= sweep.from - 60 && t <= sweep.to + 450)
        .flatMap(({ events }) => events).filter(({ type }) => type !== 'up').map(({ key }) => side * white.indexOf(key.midi)));
      const near = step.frames.filter(({ t }) => t > sweep.from - 3000 && t < sweep.to + 1500), end = last(play(near));
      for (const [i, { t: cut, hand }] of on.entries()) {
        if (!i || Math.abs(hand.key - on[i - 1].hand.key) < 0.01 * (cut - on[i - 1].t)) continue;
        const extra = last(play(near.map((frame) => (frame.t > cut ? { ...frame, hands: [] } : frame)))) - end;
        cuts++;
        past += extra > 0;
        far += extra > 1;
        most = Math.max(most, extra);
      }
    }
  }
  const [some, two] = [past, far].map((count) => (100 * count) / cuts);
  t.diagnostic(`${cuts} cuts: ${some.toFixed(1)} % run past the last key, ${two.toFixed(1)} % by two keys, ${most} keys at most`);
  assert.ok(cuts > 100 && some <= 20 && two <= 5 && most <= 2);
});

test('R33 the recorded sweeps, a little faster and lost more often', { skip }, (t) => {
  const score = scoreboard(t);
  // % complete and % of the keys, at least. The first pair is for the whole recordings, as in REQUIREMENTS.md. What is kept
  // aside is easier, so without it any program scores lower: the second pair lies between round 7 and round 8 on the rest.
  for (const [name, conditions, whole, rest, unpressed] of [
    ['as recorded', { faster: 1 }, [80, 83], [77, 79]],
    ['1.25 times as fast', { faster: 1.25 }, [82, 86], [84, 86], 4.5], ['1.5 times as fast', { faster: 1.5 }, [88, 90], [87, 88], 4],
    ['1.25, with further losses', { faster: 1.25, losses: true }, [74, 78], [70, 73], 4.5], ['1.5, with further losses', { faster: 1.5, losses: true }, [65, 70], [65, 70], 4],
    // Bent hands are added here only. What they cost is reported, and has no limit.
    ['1.25, with losses and bent hands', { faster: 1.25, losses: true, bends: true }], ['1.5, with losses and bent hands', { faster: 1.5, losses: true, bends: true }],
  ]) {
    const sample = (count) => fasterSweeps({ seeds: Array.from({ length: count }, (_, n) => SEED + n * 1_000_003), ...conditions });
    const [complete, keys] = (KEPT ? whole : rest) ?? [0, 0];
    let result = sample(3);
    // Three runs scatter by a point or two: near a limit, twelve decide.
    if (result.complete < complete + 2 || result.keys < keys + 2 || result.unpressed > unpressed - 0.5) result = sample(12);
    t.diagnostic(`${name}: ${result.count} sweeps, ${result.rate.toFixed(1)} keys a second, ${result.complete.toFixed(1)} % complete, ${result.keys.toFixed(1)} % of the keys; ${result.unpressed.toFixed(1)} keys without a press`);
    if (!whole) continue;
    score.check(`% not complete, ${name}`, '', 100 - result.complete, 100 - complete);
    score.check(`% of the keys missing, ${name}`, '', 100 - result.keys, 100 - keys);
    if (unpressed) score.check(`keys in a move without a press, ${name}`, '', result.unpressed, unpressed);
  }
  score.done();
});

test('R33 sweeps with the habits of a human hand', (t) => {
  const score = scoreboard(t);
  for (const [name, conditions, short, over, back] of [
    ['as in life', {}, 4], ['1.5 times as fast', { faster: 1.5 }, 9],
    ['blurred', { blur: true }, 39, 1], ['1.25 times as fast, blurred', { faster: 1.25, blur: true }, 45, 2], ['1.5 times as fast, blurred', { faster: 1.5, blur: true }, 48, 2],
    ['lifts early', { quirk: 'early' }, 8], ['goes too far and comes back', { quirk: 'over' }, 8, 10], ['tired', { quirk: 'tired' }, 8], ['at the edge', { quirk: 'edge' }, 8],
    ['goes back without a press', { quirk: 'return' }, 100, 100, 2],
  ]) {
    const result = shares((random) => humanSweep(random, conditions), { short, over: over ?? 100, back: back ?? 100, others: 100 });
    t.diagnostic(`${name}: ${(100 - result.short).toFixed(1)} % complete or one key short, ${result.over.toFixed(1)} % with 3 or more too many, another finger strikes in ${result.others.toFixed(1)} %`);
    score.check(`% two or more keys short, ${name}`, '', result.short, short);
    if (over) score.check(`% with three or more too many, ${name}`, '', result.over, over);
    if (back) score.check(`% with a note on the way back, ${name}`, '', result.back, back);
  }
  let tries = 0, silent = 0;
  shares((random) => {
    const result = humanSweep(random, { quirk: 'again' });
    tries += result.again;
    silent += result.again && result.silent;
    return {};
  }, {}, 400);
  t.diagnostic(`a second try after the hand was lost, and seen again in time: its first key sounds in ${((100 * (tries - silent)) / tries).toFixed(0)} % of ${tries} (no limit)`);
  score.done();
});
