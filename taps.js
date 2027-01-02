// Tap detection from hand landmarks. No DOM, no audio.
//
// Each finger is judged against its own hand: the palm's move, turn and scale
// between two frames are fitted and removed, and what is left of the fingertip's
// motion is measured in hand sizes. A tap is a large enough drop within a fixed
// time, so camera distance and frame rate do not change the rule.

const PALM = [0, 5, 9, 13, 17]; // wrist and knuckles
const TIPS = [4, 8, 12, 16, 20];

const WINDOW_MS = 200; // the drop must happen within this time
const LOST_MS = 250; // an unseen hand is forgotten, and its notes released, after this
const SWEPT_LOST_MS = 350; // the same for a hand that was sweeping: motion blur can hide it for a while
const SETTLE_MS = 100; // no taps this soon after a hand appears or tracking breaks
const MAX_JUMP = 2; // hand sizes a palm may move between frames and still be the same hand: a fast shift, one frame lost
const SAME_HAND = 0.35; // two detections closer than this (hand sizes) are one hand,
const TWO_HANDS = 0.2; // unless there were two a frame ago, and their points are further apart than this on average (test "a swipe that ends over the other hand")
const MAX_MISFIT = 0.2; // palm shape change (hand sizes) that means the landmarks flipped
const RELEASE = 0.65; // lift needed to release, as a share of the tap threshold
const HELD_MS = 150; // a finger that has been down for longer floats up a little, as in a swipe,
const HELD_RELEASE = 0.5; // and is released only when it has risen by this share of how far it went below its resting place,
const SETS_OFF = 2 / 1000; // or whose hand moves sideways faster than this, in hand sizes per ms: blur makes it seem to rise,
const SWEPT_RELEASE = 0.7; // or by this share while its hand sweeps
const RISING = 0.05; // hand sizes that a finger has risen when it may be lifting,
const STILL_RISING = 0.03; // if it rose by this much since the last frame
const PUT_BACK_MS = 600; // a finger that is this long after its tap back where it rested is let go (test "a finger that is put back")
const START_SUPPORT = 0.7; // share of the threshold that a frame next to the start must confirm
const SUPPORT = 0.3; // the same for the frame before the end
const STILL_DOWN = 0.5; // the same for the frame after the end, of a tap that fell between two frames
const COUPLING = 0.65; // a finger dragged along by another drops less than this share of it
const DRAG_LAG_MS = 95; // a drop that starts this long after another finger's is not dragged along by it
const MAX_GAP_MS = 100; // a hand unseen for less than this, about one frame, can still tap
const LEVEL = 0.05; // hand sizes below its highest point at which a finger still counts as not yet moving
const LATE_DRAG_MS = 150; // the same for the drop of a finger that has played, judged by its full depth (test "a neighbour that follows")
const REST_MS = 2500; // a place where a finger rested is remembered this long
const FRESH_REST_MS = 800; // but how deep a tap went is judged only by a rest this recent: a finger let go while still down rests too low
const REST_FRAMES = 4; // consecutive frames that make a rest
const STILL = 0.08; // hand sizes a resting finger may move
const SETTLING_MS = 500; // after a finger has played, the others of its hand may be settling
const BELOW_REST = 0.1; // hand sizes below its resting place that a finger must then go to play, or stay to be down

/**
 * Drop needed for a tap, in hand sizes: 0.4 at sensitivity 1, 0.22 at 5, 0.155 at 10. The steps are
 * finer above 5, because below about 0.15 the noise of a resting hand plays notes.
 */
export const thresholdFor = (sensitivity) =>
  0.4 * 0.25 ** ((Math.min(sensitivity, 5) - 1) / 9) * 0.936 ** Math.max(0, sensitivity - 5);

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** How far apart two frames of a hand are, by all their points: the centres of two hands that meet say too little. */
const apart = (a, b) => mean(a.points.map((p, i) => distance(p, b.points[i])));

function describe(landmarks, t) {
  const palm = PALM.map((i) => landmarks[i]);
  const centre = {
    x: palm.reduce((sum, p) => sum + p.x, 0) / palm.length,
    y: palm.reduce((sum, p) => sum + p.y, 0) / palm.length,
  };
  // Palm width backs up palm length, which shrinks when the hand points at the camera.
  const size = Math.max(
    distance(landmarks[0], landmarks[9]),
    1.25 * distance(landmarks[5], landmarks[17]),
  );
  return { t, palm, centre, size, points: landmarks, tips: TIPS.map((i) => landmarks[i]) };
}

/** Least-squares move + turn + scale that carries the palm in `from` onto the palm in `to`. */
function fitPalm(from, to) {
  let dot = 0, cross = 0, norm = 0;
  from.palm.forEach((p, i) => {
    const px = p.x - from.centre.x, py = p.y - from.centre.y;
    const qx = to.palm[i].x - to.centre.x, qy = to.palm[i].y - to.centre.y;
    dot += px * qx + py * qy;
    cross += px * qy - py * qx;
    norm += px * px + py * py;
  });
  const a = dot / norm, b = cross / norm;
  const carry = (p) => {
    const x = p.x - from.centre.x, y = p.y - from.centre.y;
    return { x: a * x - b * y + to.centre.x, y: b * x + a * y + to.centre.y };
  };
  return { carry, scale: Math.hypot(a, b), turn: Math.atan2(b, a) };
}

/** How far finger `f` dropped from frame `from` to frame `to` relative to the hand, in hand sizes. */
const dropOf = (fit, from, to, f) => (to.tips[f].y - fit.carry(from.tips[f]).y) / to.size;

/**
 * When the drop of fingertip `f` to `now` began, and its height then, averaged over the frames before that.
 * `history` holds the frames that may belong to the drop, and `drops` how far the finger fell since each.
 */
function startOf(history, drops, now, f) {
  const highest = Math.max(...drops);
  const level = history.filter((_, i) => drops[i] >= highest - LEVEL);
  // Only the palm's move is carried: its turn and scale are noisy, and a fingertip is far from the palm.
  const y = level.reduce((sum, past) => sum + past.tips[f].y - past.centre.y, 0) / level.length;
  return { t: level.at(-1).t, y: now.centre.y + y };
}

/**
 * Lowest height at which fingertip `f` rested lately before it was raised to `start`, carried along with the
 * hand, or undefined. A finger that has just played is on its way back up, and gets no rest there.
 * Rests before `since` do not count.
 */
function restOf(track, now, f, start, since = -Infinity) {
  const heights = track.trail
    .filter((past) => past.t >= Math.max(since, track.armedAt[f] + SETTLE_MS) && past.t <= start.t)
    .map((past) => now.centre.y + past.tips[f].y - past.centre.y);
  let lowest;
  for (let end = REST_FRAMES; end <= heights.length; end++) {
    const run = heights.slice(end - REST_FRAMES, end);
    if (Math.max(...run) - Math.min(...run) > STILL * now.size) continue;
    const rest = run.reduce((sum, y) => sum + y, 0) / REST_FRAMES;
    // Less than this above the rest is noise, not a raised finger.
    if (rest - start.y >= LEVEL * now.size && !(lowest >= rest)) lowest = rest;
  }
  return lowest;
}

function isContinuous(from, to) {
  const { carry, scale, turn } = fitPalm(from, to);
  const misfit = Math.hypot(...from.palm.map((p, i) => distance(carry(p), to.palm[i]))) / Math.sqrt(PALM.length);
  return misfit < MAX_MISFIT * to.size && scale > 0.6 && scale < 1.6 && Math.abs(turn) < 1;
}

export class TapDetector {
  threshold = thresholdFor(5);
  #tracks = [];
  #lastT = -Infinity;
  #nextId = 1;

  /**
   * @param hands arrays of 21 {x, y} landmarks, y down, x and y in the same unit
   * @param t milliseconds, increasing
   * @returns {{events: {type: 'down'|'up', finger: string, began?: number, speed?: number}[],
   *            hands: {id: number, centre: {x: number, y: number}, size: number, points: {x: number, y: number}[],
   *                    tips: {finger: string, x: number, y: number, down: boolean, rising: boolean}[]}[]}}
   * A 'down' event says when the downstroke began, and its highest speed so far in hand sizes per second.
   * `rising` says that a finger which is down may be about to lift.
   * A finger is `hand id:0` for the thumb to `hand id:4` for the little finger.
   */
  update(hands, t) {
    const events = [];
    this.#tracks = this.#tracks.filter((track) => {
      if (t - track.last.t <= (track.reach > 0 ? SWEPT_LOST_MS : LOST_MS)) return true;
      this.#releaseAll(track, events);
      return false;
    });

    const wereTwo = this.#tracks.filter((track) => track.last.t === this.#lastT).length === 2;
    const frames = [];
    for (const landmarks of hands) {
      const frame = describe(landmarks, t);
      if (!(frame.size > 0)) continue;
      const isSame = (other) => distance(other.centre, frame.centre) < SAME_HAND * frame.size
        && !(wereTwo && apart(other, frame) >= TWO_HANDS * frame.size);
      if (frames.some(isSame)) continue;
      frames.push(frame);
    }

    // Hands are followed by position: the model's order and left/right labels can swap.
    const pairs = this.#tracks
      .flatMap((track) => frames.map((frame) => ({
        track, frame, gap: apart(track.last, frame),
      })))
      .filter(({ track: { last, reach }, frame }) => distance(last.centre, frame.centre) < MAX_JUMP * frame.size + reach * (t - last.t))
      .sort((a, b) => a.gap - b.gap);
    const matched = new Map();
    for (const { track, frame } of pairs) {
      if (matched.has(frame) || [...matched.values()].includes(track)) continue;
      matched.set(frame, track);
    }

    const seen = [];
    for (const frame of frames) {
      let track = matched.get(frame);
      if (!track) {
        track = {
          id: this.#nextId++,
          history: [], // the frames in which a tap can begin
          trail: [], // the frames in which a finger may have rested
          strokes: [], // downstrokes that played lately: {f, from, depth}
          playedAt: TIPS.map(() => -Infinity),
          depths: TIPS.map(() => 0), // how deep each finger that is down went, from its resting place if that is known
          armedAt: TIPS.map(() => t + SETTLE_MS),
          anchors: TIPS.map(() => null),
          rests: TIPS.map(() => undefined), // where each finger that is down rested before its tap, below the hand's centre
          risen: TIPS.map(() => 0), // how far each finger that is down is above its lowest point, in hand sizes,
          rising: TIPS.map(() => false), // and whether it may be lifting
          lifting: TIPS.map(() => false), // and whether it had risen enough to be let go in the last frame
          metAt: t, // when the hand was last there, also in a picture that bent it
          sweeping: false,
          swiping: false,
          fast: false,
          reach: 0,
        };
        this.#tracks.push(track);
      } else {
        const continuous = isContinuous(track.last, frame);
        // A blurred picture of a sweeping hand bends it. It counts as unseen, so the sweep goes on if the next ones are right.
        if (!continuous && track.sweeping && track.anchors.some(Boolean)) {
          track.metAt = t;
          continue;
        }
        if (!continuous) this.#releaseAll(track, events);
        // Motion that was not seen is never read as a tap, except across one lost frame.
        const unseen = track.last.t !== this.#lastT && t - track.last.t >= MAX_GAP_MS;
        if (!continuous || unseen) {
          track.history = [];
          track.trail = [];
          track.strokes = [];
          track.armedAt.fill(t + SETTLE_MS);
        }
      }
      this.#judge(track, frame, events);
      track.last = frame;
      track.metAt = t;
      const { centre, size, points } = frame;
      const tips = frame.tips.map(({ x, y }, f) => ({ finger: `${track.id}:${f}`, x, y, down: track.anchors[f] !== null, rising: track.rising[f] }));
      seen.push({ id: track.id, centre, size, points, tips });
    }
    this.#lastT = t;
    return { events, hands: seen };
  }

  /**
   * Says how the hand `id` moves with a finger down, until the next frame. While it is `sweeping`, also as it turns, its
   * fingers may float up further. While it is `swiping`, on its way along the keys, none counts as put back. While it
   * sweeps `fast`, no other finger goes down. A hand that moves quickly has a `reach`, the way it can go unseen, in px
   * per ms.
   */
  moves(id, { sweeping, swiping, fast, reach }) {
    Object.assign(this.#tracks.find((track) => track.id === id), { sweeping, swiping, fast, reach });
  }

  #judge(track, frame, events) {
    const { t } = frame;
    // drops[i][f]: drop of finger f from history frame i until now.
    const drops = track.history.map((past) => {
      const fit = fitPalm(past, frame);
      return TIPS.map((_, f) => dropOf(fit, past, frame, f));
    });
    const recent = (i) => t - track.history[i].t <= WINDOW_MS;
    // `deepest` is the largest drop of any finger from that frame on. It is kept, because a dragged finger
    // can reach its lowest point when the tapping finger is already lifting.
    track.history.forEach((past, i) => { past.deepest = Math.max(past.deepest ?? 0, ...drops[i]); });
    // The strongest drop that could have dragged along a finger that starts down in history frame i.
    const strongest = track.history.map((start) =>
      Math.max(...track.history.filter((past) => past.t >= start.t - DRAG_LAG_MS).map((past) => past.deepest)));

    track.strokes = track.strokes.filter(({ from }) => t - from.t <= LATE_DRAG_MS + WINDOW_MS);
    for (const stroke of track.strokes) {
      stroke.depth = Math.max(stroke.depth, dropOf(fitPalm(stroke.from, frame), stroke.from, frame, stroke.f));
    }

    TIPS.forEach((_, f) => {
      const finger = `${track.id}:${f}`;
      const anchor = track.anchors[f]; // the lowest frame since the tap
      if (anchor) {
        const drop = dropOf(fitPalm(anchor, frame), anchor, frame, f);
        const setsOff = Math.abs(frame.centre.x - track.last.centre.x) > SETS_OFF * frame.size * (t - track.last.t);
        const held = t - track.playedAt[f] >= HELD_MS || track.reach > 0 || setsOff;
        const share = track.sweeping ? SWEPT_RELEASE : held ? HELD_RELEASE : 0;
        track.rising[f] = -drop > RISING && -drop > track.risen[f] + STILL_RISING;
        track.risen[f] = Math.max(0, -drop);
        if (drop > 0) {
          track.anchors[f] = frame;
          track.depths[f] += drop;
        }
        const lifts = -drop >= Math.max(RELEASE * this.threshold, share * track.depths[f]);
        // The model bends a hand that sweeps for a frame, so the next frame must confirm a lift.
        const doubted = lifts && track.sweeping && !track.lifting[f] && track.metAt === this.#lastT;
        track.lifting[f] = lifts;
        if ((lifts && !doubted) || this.#isPutBack(track, frame, f)) {
          track.anchors[f] = null;
          track.rising[f] = false;
          track.armedAt[f] = t;
          events.push({ type: 'up', finger });
        }
        return;
      }
      // The start must be backed by a frame beside it, and the end by the frame
      // before now, so a landmark that jumps for one frame is not a tap.
      const tapped = drops.some((drop, i) =>
        i > 0 && recent(i) && track.history[i].t >= track.armedAt[f]
        && drop[f] >= this.threshold
        && drop[f] >= COUPLING * strongest[i]
        && Math.max(drops[i - 1][f], drops[i + 1]?.[f] ?? 0) >= START_SUPPORT * this.threshold
        && drop[f] - drops.at(-1)[f] >= SUPPORT * this.threshold);
      // A quick tap falls between two frames and is already lifting in the next. Unlike a landmark that jumped,
      // the finger is then still well below its start. It is judged as it was one frame ago, at its lowest.
      const lifted = -(drops.at(-1)?.[f] ?? 0);
      const quick = !tapped && lifted > 0 && drops.some((drop, i) =>
        i > 0 && i < drops.length - 1 && recent(i) && track.history[i].t >= track.armedAt[f]
        && drop[f] + lifted >= this.threshold
        && drop[f] + lifted >= COUPLING * strongest[i]
        && Math.max(drops[i - 1][f], drops[i + 1][f]) + lifted >= START_SUPPORT * this.threshold
        && drop[f] >= STILL_DOWN * this.threshold);
      if ((!tapped && !quick) || track.fast) return; // in a sweep a bent hand looks like a tap of the thumb
      const lowest = quick ? track.last : frame;
      const history = quick ? track.history.slice(0, -1) : track.history;
      const fallen = history.map((_, i) => drops[i][f] + (quick ? lifted : 0)); // from each frame to the lowest
      const first = history.findIndex((past, i) => recent(i) && past.t >= track.armedAt[f]);
      const start = startOf(history.slice(first), fallen.slice(first), lowest, f);
      const began = history.findIndex((past) => past.t === start.t);
      const own = fallen.slice(began);

      // A finger that starts down soon after a deeper stroke, and less deep, is dragged along by it.
      const depth = Math.max(...own);
      const dragged = track.strokes.some((stroke) => stroke.f !== f && start.t >= stroke.from.t
        && start.t - stroke.from.t < LATE_DRAG_MS && depth < COUPLING * stroke.depth);
      if (dragged) return;

      // A raised finger that goes back to where it rested, just after another one has played, is settling.
      if (track.playedAt.some((at, g) => g !== f && t - at <= SETTLING_MS)) {
        const rest = restOf(track, lowest, f, start);
        if (lowest.tips[f].y - rest < BELOW_REST * lowest.size) return;
      }

      track.anchors[f] = lowest;
      track.playedAt[f] = t;
      track.lifting[f] = false;
      // A finger lifted before its tap comes back only as far as it rested: the lift does not count.
      const rest = restOf(track, lowest, f, start, start.t - FRESH_REST_MS);
      track.rests[f] = rest === undefined ? undefined : rest - lowest.centre.y;
      track.risen[f] = 0;
      track.depths[f] = rest === undefined ? depth : Math.min(depth, (lowest.tips[f].y - rest) / lowest.size);
      track.strokes.push({ f, from: track.history[began], depth: 0 });
      const speed = Math.max(...own.map((drop, i) =>
        (drop - (own[i + 1] ?? 0)) / ((history[began + i + 1] ?? lowest).t - history[began + i].t)));
      events.push({ type: 'down', finger, began: start.t, speed: 1000 * speed });
    });

    track.trail = track.trail.filter((past) => t - past.t <= REST_MS);
    track.trail.push(frame);
    track.history.push(frame);
    // One frame older than the window is kept to back up the first one inside it.
    while (track.history.length > 1 && t - track.history[1].t > WINDOW_MS) track.history.shift();
  }

  /** Whether finger `f`, which is down, lies where it rested before it was lifted for its tap. */
  #isPutBack({ playedAt, rests, trail, swiping, reach }, frame, f) {
    if (rests[f] === undefined || swiping || reach > 0 || frame.t - playedAt[f] < PUT_BACK_MS || trail.length < REST_FRAMES - 1) return false;
    const lately = [...trail.slice(1 - REST_FRAMES), frame];
    return mean(lately.map(({ tips, centre }) => tips[f].y - centre.y)) - rests[f] < BELOW_REST * frame.size;
  }

  #releaseAll(track, events) {
    track.anchors.forEach((anchor, f) => {
      if (anchor) events.push({ type: 'up', finger: `${track.id}:${f}` });
    });
    track.anchors.fill(null);
    track.rising.fill(false);
  }
}
