// Finger keys: which note each finger plays, from where its hand is. No DOM.
import { louderBy } from './synth.js';
import { TapDetector } from './taps.js';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const isBlack = (midi) => NAMES[midi % 12].includes('#');

const KEYS = 22; // in a row

/** The two rows of a piano, from `first` up: the keys named in `letters`, and what raising the hand makes of them. */
function rows(first, letters, raise) {
  const white = Array.from({ length: 60 }, (_, i) => first + i).filter((midi) => letters.includes(NAMES[midi % 12])).slice(0, KEYS);
  return { white, raised: white.map(raise) };
}

export const PIANOS = {
  // Five notes an octave, G2 to A6. No two notes of a row are a semitone or a tritone apart, so whatever a hand
  // plays sounds good. Raising it gives the black key beside each: for E that is F#.
  free: rows(43, 'CDEGA', (midi) => midi + (NAMES[midi % 12] === 'E' ? 2 : 1)),
  full: rows(48, 'CDEFGAB', (midi) => midi + 1), // C3 to C6
};

export const NOTES = [...new Set(Object.values(PIANOS).flatMap(({ white, raised }) => [...white, ...raised]))].sort((a, b) => a - b);
export const frequencyOf = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Places in the window, as shares of its width.
const LEFT = 0.1; // the lowest position begins here, and the highest ends as far from the right edge
const POSITIONS = KEYS - 4; // five neighbouring keys of a row each
const STEP = (1 - 2 * LEFT) / POSITIONS;

// Only a quick move changes the position. Slower movement is drift, however far it goes. Lengths are in steps.
const MOVE_MS = 350; // a hand moves quickly when it gets
const MOVE = 0.65; //   this far from where it was that long ago,
const BEFORE_MS = 120; // which is averaged over this time, against noise
const PACE_MS = 90; // its speed is measured over this time,
const SLOWED = 0.35; // and the move ends below this share of its highest speed
const SWIPE = 0.6; // with a finger down, the hand swipes when it gets this far within MOVE_MS
const CROSSED = 0.55; // it plays the next key this far from the last: over half, against noise, as in ROUND
const SWIPED = 0.15; // and a swipe ends below this share of its highest speed
const TURN_MS = 700; // a swipe that goes on within this time after its end, as at a turn, goes on from the same place

// A swipe begins like a shift with the finger still down. Speeds are in steps, which are keys, per ms.
const FAST = 18 / 1000; // a faster hand swipes at once;
const WAIT_MS = 250; // a slower one only when the finger is still down this long after its downstroke began
const ARRIVING = 2.5 / 1000; // a hand that was faster than this when the downstroke began is arriving: it swipes after it was slower,
const SPURT = 2; //   or when it is fast, and by this factor faster than at the strike,
const ONWARD_MS = 300; //   or when it still moves on with the finger down this long after the downstroke began
const QUICK = 5 / 1000; // a hand faster than this may become a swipe, or go unseen in one,
const REACH = 60 / 1000; // and is then looked for as far away as it gets at this speed

// A hand that is lost in a swipe is taken to go on, and to slow down.
const BLIND_MS = 120; // it must have been unseen for this long,
const BLIND = 10 / 1000; // after moving at least this fast,
const COAST_MS = 200; // and it slows down with this time constant: with a longer one more keys sound past the end of a swipe

const EVEN = 20 / 1000; // a swipe at this speed is as loud as its tap,
const SWELL = 3, SWELL_FACTOR = 2.5; // and one that is faster or slower by this factor is this many dB louder or softer,
const SWELL_STEP = 0.8; // by at most so many from key to key
const ROUND = 0.6; // a move of more than this counts as a step: just over half, so that noise cannot flicker

// The row is judged from the hand's own playing height, in hand sizes above it.
const RAISED = 0.5; // raised this far, a hand plays the sharps
const LOWERED = 0.25; // and back below this, the white keys
const CALM_MS = 300; // a hand that has just appeared has settled when it moved less than CALM hand sizes in this time
const CALM = 0.1;
// How fast the playing height follows a hand in the white row, as time constants. Slowly upwards, so that a
// raise is not swallowed; faster downwards, because a tired hand sinks and must not lag below its height, but
// not so fast that a hand which dips and comes back is taken for a raised one.
const FOLLOW_UP_MS = 4000;
const FOLLOW_DOWN_MS = 3000;

const TURNED = 0.2; // hand sizes by which the knuckles must have swapped sides before the finger order does

export const KEY_GAP_MS = 10; // the keys of a swipe sound at least this far apart

const MEMORY_MS = 1000; // longer than any downstroke that is still to be judged
const LONGEST_FRAME_MS = 45; // when frames are slower than this, a swipe does not wait for the next one
const KEEP_MS = 1100; // a hand that was unseen for up to a second, plus the frames around it, goes on from the keys it had

/**
 * A value that changes only when two tracked frames in a row disagree with it. The change then counts from
 * the first of them, or a finger that strikes as its hand arrives would play the old key.
 */
class Confirmed {
  #past;
  #doubted;

  constructor(value) {
    this.#past = [{ t: -Infinity, value }];
  }

  get now() {
    return this.#past.at(-1).value;
  }

  at(t) {
    return this.#past.findLast((entry) => entry.t <= t).value;
  }

  /** Returns whether `value`, seen at `t`, confirms a change. */
  see(value, t) {
    if (value === this.now) {
      this.#doubted = undefined;
      return false;
    }
    if (this.#doubted === undefined) {
      this.#doubted = t;
      return false;
    }
    this.#past.push({ t: this.#doubted, value });
    this.#doubted = undefined;
    while (this.#past.length > 1 && this.#past[1].t < t - MEMORY_MS) this.#past.shift();
    return true;
  }

  /** Changes at once to `value`, seen at `t`. */
  set(value, t) {
    if (value !== this.now) this.#past.push({ t, value });
    this.#doubted = undefined;
  }
}

const within = (count, place) => Math.min(count - 1, Math.max(0, Math.round(place)));
const nearest = (steps) => within(POSITIONS, steps);

/** The entry of a `trail` of {t, place} from which the hand's speed at its end is measured. */
const beforeEnd = (trail) => trail.findLast((past) => trail.at(-1).t - past.t >= PACE_MS) ?? trail[0];

/** Steps per ms of a hand at the end of its `trail`. */
function paceOf(trail) {
  const { t, place } = trail.at(-1), recent = beforeEnd(trail);
  return Math.abs(place - recent.place) / Math.max(PACE_MS / 3, t - recent.t);
}

/**
 * The position of a hand, moved by its quick moves only. Places are in steps from the middle of the lowest
 * position. The place in the window and the place on the keyboard differ by all the drift so far.
 */
class Position {
  #confirmed;
  #onKeys; // place on the keyboard. It may lie beyond the ends, so that the way back is as long as the way there
  #last; // the latest place in the window
  #trail = []; // {t, place} in the window lately
  #move; // the quick move under way: where it began, in the window and on the keyboard, and its highest speed

  constructor(place) {
    this.#confirmed = new Confirmed(nearest(place));
    this.#onKeys = this.#last = place;
    this.#settle(place);
  }

  at(t) {
    return this.#confirmed.at(t);
  }

  get trail() {
    return this.#trail;
  }

  /** The end of the keyboard that a hand at `place` always plays, in the outer 10 % of the window. */
  static #end = (place) => (place < -0.5 ? 0 : place > POSITIONS - 0.5 ? POSITIONS - 1 : undefined);

  /** Moves are rounded to whole steps, except where they went past an end of the keyboard or were cut short there. */
  #settle(place) {
    const beyond = this.#onKeys < -ROUND || this.#onKeys > POSITIONS - 1 + ROUND;
    if (Position.#end(place) === undefined && !beyond) this.#onKeys = this.#confirmed.now;
  }

  /** The position for the hand at `place` in the window. */
  #wanted(place) {
    const { now } = this.#confirmed;
    return Position.#end(place) ?? (Math.abs(this.#onKeys - now) > ROUND ? nearest(this.#onKeys) : now);
  }

  /** A swipe has brought the hand to `position`. */
  carry(position, place, t) {
    this.#confirmed.set(position, t);
    this.#onKeys = position;
    this.#last = place;
    this.#trail = [];
    this.#move = undefined;
  }

  /** The finger lifted during a swipe. The rest of its `move` is a shift. */
  goOn(move) {
    this.#move = move;
  }

  /** Returns whether the position changed. While a finger is `held`, a quick move is a swipe and begins no shift. */
  follow(place, held, t) {
    this.#last = place;
    this.#trail.push({ t, place });
    while (t - this.#trail[0].t > MOVE_MS) this.#trail.shift();
    const before = this.#trail.filter((past) => past.t - this.#trail[0].t < BEFORE_MS);
    const from = before.reduce((sum, past) => sum + past.place, 0) / before.length;
    if (!held && Math.abs(place - from) > MOVE) this.#move ??= { from, onKeys: this.#onKeys, fastest: 0 };
    if (!this.#move) return this.#confirmed.see(this.#confirmed.now, t);

    this.#onKeys = this.#move.onKeys + place - this.#move.from;
    const wanted = this.#wanted(place), arrived = wanted === this.#confirmed.now;
    const pace = paceOf(this.#trail);
    this.#move.fastest = Math.max(this.#move.fastest, pace);
    if (arrived && pace < SLOWED * this.#move.fastest) {
      this.#move = undefined;
      this.#trail = [{ t, place }];
      this.#settle(place);
    }
    return this.#confirmed.see(wanted, t);
  }

  /** The hand was unseen for a while: what it moved meanwhile counts as one quick move. */
  resume(place, t) {
    this.#onKeys += place - this.#last;
    this.#last = place;
    this.#trail = [];
    this.#move = undefined;
    this.#confirmed.set(this.#wanted(place), t);
    this.#settle(place);
  }
}

/** A finger that is down. When its hand moves quickly sideways, it runs along the keys. */
class Stroke {
  pace = 0; // of the hand
  tooFar = 0; // keys by which the last one is beyond the hand, because it ran on while the hand was unseen
  #began;
  #rows; // whether the hand is raised, as a Confirmed
  #trail; // {t, place} of the hand since the downstroke began, or lately
  #arriving; // where the hand was at the strike, and its speed then, if it was already moving
  #move; // the swipe under way: where it began, in the window and on the keyboard, its row, and its highest speed
  #ended; // the swipe before, and when it ended
  #ahead = 0; // the direction in which the keys have run on while the hand was unseen
  #soundedAt;
  #swell = 0; // dB by which the last key was louder than the tap

  /** `index` is the key it plays, counted from the lowest of the row, and `trail` where the hand was until now, `t`. */
  constructor(f, index, speed, { began, trail, rows, t }) {
    Object.assign(this, { f, index, speed });
    this.#began = began;
    this.#rows = rows;
    this.#soundedAt = t;
    const before = trail.filter((past) => past.t <= began);
    this.#trail = trail.slice(Math.max(0, before.length - 1), -1);
    const pace = before.length ? paceOf(before) : 0;
    if (pace > ARRIVING) this.#arriving = { place: before.at(-1).place, pace };
  }

  /** The swipe under way, or undefined. */
  get move() {
    return this.#move;
  }

  /** Whether a swipe has just ended, and the hand may be turning. */
  turning(t) {
    return Boolean(this.#ended) && t - this.#ended.t < TURN_MS;
  }

  /** Another finger led for a while: what the hand did meanwhile is no swipe of this one. */
  rest() {
    this.#trail = [];
    this.#move = this.#ended = undefined;
    this.#ahead = 0;
  }

  /** Begins a swipe if the hand at `place` makes one. `rising` says that the finger may be about to lift. */
  #begin(place, rising, t) {
    let from = this.#trail[0].place;
    if (this.#arriving) {
      if (this.#trail.length < 2) return; // no speed can be measured yet
      if (this.pace <= ARRIVING) {
        this.#trail = [{ t, place }];
        this.#arriving = undefined;
        return;
      }
      const spurts = this.pace > Math.max(FAST, SPURT * this.#arriving.pace);
      if (!spurts && (rising || t - this.#began < ONWARD_MS)) return;
      from = this.#arriving.place;
      this.#arriving = undefined;
    } else {
      const before = this.#trail.slice(0, Math.min(3, Math.ceil(this.#trail.length / 2)));
      const start = before.reduce((sum, past) => sum + past.place, 0) / before.length;
      if (Math.abs(place - start) <= SWIPE || rising) return;
      if (this.pace <= FAST && t - this.#began < WAIT_MS) return;
      if (this.turning(t)) {
        this.#move = { ...this.#ended, fastest: 0 };
        return;
      }
    }
    // The hand may rise on the way: the row is the one in which it set off.
    const setOff = this.#trail.findLast((past) => Math.abs(past.place - from) < CROSSED) ?? this.#trail[0];
    this.#move = { from, index: this.index, raised: this.#rows.at(setOff.t), fastest: 0 };
  }

  /**
   * The keys that the hand crosses by getting to `place`, as {index, raised, speed, delay}, or undefined if this is no
   * swipe. Several keys in one frame are spread over the time until the next one, which is about `ms` away, or longer.
   */
  follow(place, ms, rising, t) {
    this.#trail.push({ t, place });
    while (t - this.#trail[0].t > MOVE_MS) this.#trail.shift();
    this.pace = paceOf(this.#trail);
    if (!this.#move) this.#begin(place, rising, t);
    if (!this.#move) return undefined;

    // The hand did not get as far as its keys: it goes on from the last one, and none is taken back.
    if (this.#ahead * (this.index - this.#onKeys(place)) > 0) {
      this.tooFar += this.index - this.#onKeys(place);
      this.#move.from = this.#move.index + place - this.index;
    }
    this.#ahead = 0;
    const keys = this.#run(place, ms, t);

    this.#move.fastest = Math.max(this.#move.fastest, this.pace);
    if (this.pace < SWIPED * this.#move.fastest) {
      this.#ended = { ...this.#move, t };
      this.#move = undefined;
      this.#trail = [];
    }
    return keys;
  }

  /** The same while the hand is unseen: it goes on the way it was going, slower and slower. */
  followUnseen(ms, t) {
    if (!this.#move || this.pace < BLIND) return [];
    const { t: seenAt, place } = this.#trail.at(-1), away = t - seenAt;
    if (away < BLIND_MS) return [];
    const coast = COAST_MS * Math.min(1, this.pace / this.#move.fastest) ** 2; // a hand that was slowing down is soon there
    const way = this.pace * coast * (1 - Math.exp(-away / coast));
    this.#ahead ||= Math.sign(place - beforeEnd(this.#trail).place);
    return this.#run(place + this.#ahead * way, ms, t).map((key) => ({ ...key, unseen: this.#ahead }));
  }

  /** Where on the keyboard the swipe is with the hand at `place`. */
  #onKeys = (place) => this.#move.index + place - this.#move.from;

  /** The swipe goes on to `place`: the keys it crosses. */
  #run(place, ms, t) {
    const on = this.#onKeys(place), wanted = Math.abs(on - this.index) > CROSSED ? within(KEYS, on) : this.index;
    const crossed = Math.abs(wanted - this.index), side = Math.sign(wanted - this.index);
    const first = Math.max(0, this.#soundedAt + KEY_GAP_MS - t), gap = Math.max(KEY_GAP_MS, ms / crossed);
    const swell = SWELL * Math.max(-1, Math.min(1, Math.log(this.pace / EVEN) / Math.log(SWELL_FACTOR)));
    const keys = Array.from({ length: crossed }, (_, i) => {
      this.#swell += Math.max(-SWELL_STEP, Math.min(SWELL_STEP, swell - this.#swell));
      return { index: this.index + side * (i + 1), raised: this.#move.raised, speed: louderBy(this.speed, this.#swell), delay: first + i * gap };
    });
    this.index = wanted;
    if (crossed) this.#soundedAt = t + keys.at(-1).delay;
    return keys;
  }
}

/** How far a hand is above the height at which it plays the white keys, which it sets itself. */
class PlayingHeight {
  #height;
  #last;
  #arriving = []; // {t, y} since the hand appeared, until it settles

  /** Hand sizes above the playing height. The height does not move while the hand is `raised`. */
  riseOf({ centre: { y }, size }, raised, t) {
    if (this.#arriving) {
      this.#height = y;
      this.#arriving.push({ t, y });
      while (t - this.#arriving[1]?.t >= CALM_MS) this.#arriving.shift();
      const heights = this.#arriving.map((past) => past.y);
      const calm = t - this.#arriving[0].t >= CALM_MS && Math.max(...heights) - Math.min(...heights) < CALM * size;
      if (calm) this.#arriving = undefined;
    }
    const rise = (this.#height - y) / size;
    if (!raised && rise <= RAISED) {
      this.#height += (y - this.#height) * (1 - Math.exp(((this.#last ?? t) - t) / (rise > 0 ? FOLLOW_UP_MS : FOLLOW_DOWN_MS)));
    }
    this.#last = t;
    return rise;
  }
}

/** Where one hand is on the invisible keyboard. */
class Place {
  #position;
  #raised = new Confirmed(false);
  #height = new PlayingHeight();
  #thumbFirst;
  #strokes = []; // the fingers that are down, the one pressed last at the end
  #swept = false; // whether a swipe under way has changed the keys

  constructor(hand, stage, t) {
    this.id = hand.id;
    this.changedAt = this.seenAt = t;
    this.x = hand.centre.x;
    this.#position = new Position(Place.#steps(hand, stage));
    this.#height.riseOf(hand, false, t);
    this.#thumbFirst = new Confirmed(Place.#spread(hand) > 0);
  }

  /** Whole numbers are the middles of positions. */
  static #steps = ({ centre }, { width }) => (centre.x / width - LEFT) / STEP - 0.5;
  /** From the index to the little finger knuckle, in hand sizes: fingertips cross and bend, knuckles do not. */
  static #spread = ({ points, size }) => (points[17].x - points[5].x) / size;

  follow(hand, stage, t) {
    this.seenAt = t;
    this.x = hand.centre.x;
    const place = Place.#steps(hand, stage);
    const raised = this.#height.riseOf(hand, this.#raised.now, t) > (this.#raised.now ? LOWERED : RAISED);
    const spread = Place.#spread(hand);
    const thumbFirst = Math.abs(spread) >= TURNED ? spread > 0 : this.#thumbFirst.now;
    const changes = [
      this.#position.follow(place, this.#strokes.length > 0, t), this.#raised.see(raised, t), this.#thumbFirst.see(thumbFirst, t),
    ];
    if (changes.includes(true)) this.changedAt = t;
  }

  /** Whether the hand plays the raised row. A swipe stays in its row. */
  get raised() {
    return this.#strokes.at(-1)?.move?.raised ?? this.#raised.now;
  }

  /** Finger `f` went down, in a downstroke that began at `began`. */
  press(f, began, speed, t) {
    this.#strokes.push(new Stroke(f, this.index(f, began), speed, { began, trail: this.#position.trail, rows: this.#raised, t }));
  }

  lift(f, t) {
    const lead = this.#strokes.at(-1);
    if (lead?.f === f && lead.move) this.#position.goOn({ ...lead.move, onKeys: lead.move.index - lead.tooFar - this.#slot(f, t) });
    this.#strokes = this.#strokes.filter((stroke) => stroke.f !== f);
    this.#strokes.at(-1)?.rest();
  }

  /** The keys that a swipe crosses in this frame: {f, index, raised, speed, delay}. The finger pressed last leads. */
  swipe(hand, stage, ms, t) {
    const lead = this.#strokes.at(-1), place = Place.#steps(hand, stage);
    const keys = lead?.follow(place, ms, hand.tips[lead.f].rising, t);
    if (!keys) {
      if (this.#swept) this.changedAt = t;
      this.#swept = false;
      return [];
    }
    this.#position.carry(nearest(lead.index - lead.tooFar - this.#slot(lead.f, t)), place, t);
    this.#swept ||= keys.length > 0;
    return keys.map((key) => ({ ...key, f: lead.f }));
  }

  /** The same keys while the hand is unseen: {..., unseen}, with the way from the key before in pixels. */
  swipeUnseen({ width }, ms, t) {
    const lead = this.#strokes.at(-1);
    return (lead?.followUnseen(ms, t) ?? []).map((key) => ({ ...key, f: lead.f, unseen: key.unseen * STEP * width }));
  }

  /** How the hand moves with a finger down, for TapDetector's `moves`. */
  motion({ width }) {
    const lead = this.#strokes.at(-1), pace = lead?.pace ?? 0, swiping = Boolean(lead?.move);
    const swept = swiping || Boolean(lead?.turning(this.seenAt)); // a hand that turns is bent too
    return { sweeping: swept || pace > FAST, swiping, fast: swept && pace > QUICK, reach: pace > QUICK ? REACH * STEP * width : 0 };
  }

  /** The hand is back after it was unseen. Its fingers have a new number now, so none of them is down. */
  resume(hand, stage, t) {
    this.#strokes = [];
    this.#position.resume(Place.#steps(hand, stage), t);
    this.follow(hand, stage, t);
    this.changedAt = t;
  }

  /** Which of the five keys under the hand finger `f` has, thumb first. */
  #slot = (f, t) => (this.#thumbFirst.at(t) ? f : 4 - f);
  /** The key that finger `f` has or had at `t`, counted from the lowest of the row. */
  index = (f, t) => this.#position.at(t) + this.#slot(f, t);
  raisedAt = (t) => this.#raised.at(t);
}

/** The key of `piano` that is `index` keys from the lowest of its row. */
function keyOf(piano, index, raised) {
  const midi = piano[raised ? 'raised' : 'white'][index], low = piano.white[0], high = piano.raised.at(-1);
  return { midi, name: NAMES[midi % 12] + (Math.floor(midi / 12) - 1), black: isBlack(midi), raised, pitch: (midi - low) / (high - low) };
}

/** Maps a normalised landmark to the stage, where the video is mirrored and `object-fit: cover`. */
export function toStage({ x, y }, video, stage) {
  const scale = Math.max(stage.width / video.width, stage.height / video.height);
  return {
    x: stage.width / 2 - (x - 0.5) * video.width * scale,
    y: stage.height / 2 + (y - 0.5) * video.height * scale,
  };
}

const fingerOf = (finger) => finger.split(':').map(Number); // [hand id, finger number]

export class FingerKeys {
  #detector = new TapDetector();
  #places = new Map(); // hand id -> Place
  #piano = PIANOS.free;
  #lastT = 0;

  set threshold(drop) {
    this.#detector.threshold = drop;
  }

  /** 'free' or 'full', from the next tap on. */
  set piano(name) {
    this.#piano = PIANOS[name];
  }

  /** The place of a hand that was lost a moment ago and is back as `hand`, taken from the nearest lost one. */
  #returning(hand, hands, stage, t) {
    for (const [id, { seenAt }] of this.#places) if (t - seenAt > KEEP_MS) this.#places.delete(id);
    const away = ([, { x }]) => Math.abs(x - hand.centre.x);
    const [lost] = [...this.#places].filter(([id]) => !hands.some((seen) => seen.id === id)).sort((a, b) => away(a) - away(b));
    if (!lost) return undefined;
    const [id, place] = lost;
    this.#places.delete(id);
    place.resume(hand, stage, t);
    return place;
  }

  /**
   * One video frame: moves the landmarks to the stage, finds taps, and gives each tap and each finger its key.
   * The page and the tests both go through here, so the tests check the key that sounds.
   * @returns the detector's events, and its hands. Each 'down' has its `key`, {midi, name, black, raised, pitch}, with
   * pitch 0 to 1 over the piano, and the `place` of its hand, a number that lasts while the hand is lost for a moment.
   * One more kind of event is 'slide': a finger that is down swipes on to `key`, which sounds after `delay` ms. If its
   * hand is not seen, and only taken to go on, `unseen` is the way from the key before, in stage pixels.
   * Each hand has its `place` too, whether it is `raised`, `changedAt`, when it appeared or last changed its keys, and
   * a `key` on each fingertip.
   */
  read({ landmarks, video, stage, t }) {
    const onStage = landmarks.map((hand) => hand.map((point) => toStage(point, video, stage)));
    const { events, hands } = this.#detector.update(onStage, t);
    const played = [], ms = Math.min(LONGEST_FRAME_MS, t - this.#lastT);
    this.#lastT = t;
    for (const hand of hands) {
      const place = this.#places.get(hand.id);
      if (!place) this.#places.set(hand.id, this.#returning(hand, hands, stage, t) ?? new Place(hand, stage, t));
      else place.follow(hand, stage, t);
    }
    for (const event of events) {
      const [id, f] = fingerOf(event.finger), place = this.#places.get(id);
      if (event.type === 'up') {
        place?.lift(f, t); // a hand that came back under a new number took the place along
        played.push(event);
      } else {
        place.press(f, event.began, event.speed, t);
        played.push({ ...event, place: place.id, key: keyOf(this.#piano, place.index(f, event.began), place.raisedAt(event.began)) });
      }
    }
    for (const [id, place] of this.#places) {
      const hand = hands.find((seen) => seen.id === id);
      for (const { f, index, raised, ...rest } of hand ? place.swipe(hand, stage, ms, t) : place.swipeUnseen(stage, ms, t)) {
        played.push({ type: 'slide', finger: `${id}:${f}`, place: place.id, key: keyOf(this.#piano, index, raised), ...rest });
      }
      if (hand) this.#detector.moves(id, place.motion(stage));
    }
    return {
      events: played,
      hands: hands.map((hand) => {
        const place = this.#places.get(hand.id);
        return { ...hand, place: place.id, raised: place.raised, changedAt: place.changedAt, tips: hand.tips.map((tip, f) => ({ ...tip, key: keyOf(this.#piano, place.index(f, t), place.raised) })) };
      }),
    };
  }
}
