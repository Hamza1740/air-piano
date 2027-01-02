// Notices when tracking cannot work. No DOM.

const NO_HAND_MS = 2000;
const LOW_MS = 3000;
const SHOWN_MS = 6000; // what is said once stays this long
const LATE_MS = 45; // half of the pictures taking longer than this to come back make the sound late
const SPEED_MS = 3000; // tracking speed is measured over this time
const MIN_FPS = 15;
const CLEAR_FPS = 18; // higher than MIN_FPS, or the message would flicker near the limit

export class TrackingWatch {
  #frames = []; // the tracked frames in the last SPEED_MS: {now, took}
  #since = 0; // nothing before this counts
  #handAt = 0;
  #slow = false;
  #lowSince = Infinity; // since when a wrist has been below the picture
  #lowShown = undefined; // when that was said; it is said once
  #lateShown = undefined; // the same for slow answers of the tracker

  restart(now) {
    this.#frames = [];
    this.#since = this.#handAt = now;
    this.#lowSince = Infinity;
  }

  /** Playing begins. */
  start(now) {
    this.restart(now);
    this.#lowShown = this.#lateShown = undefined;
  }

  /**
   * Call after each tracked frame. `wristLow` says whether a wrist is below the picture, and `took` how many ms the
   * picture took from its arrival to the answer of the tracker.
   */
  frame(now, handSeen, wristLow = false, took = 0) {
    // The first frame can take seconds while the graphics card prepares.
    if (this.#frames.length === 0) this.restart(now);
    this.#frames.push({ now, took });
    if (handSeen) this.#handAt = now;
    this.#lowSince = wristLow ? Math.min(this.#lowSince, now) : Infinity;
  }

  problems(now) {
    while (this.#frames.length > 1 && now - this.#frames[0].now >= SPEED_MS) this.#frames.shift();
    const limit = this.#slow ? CLEAR_FPS : MIN_FPS;
    this.#slow = now - this.#since >= SPEED_MS && this.#frames.length < (limit * SPEED_MS) / 1000;
    if (now - this.#lowSince >= LOW_MS) this.#lowShown ??= now;
    const low = this.#lowSince < Infinity && now - this.#lowShown < SHOWN_MS;
    const times = this.#frames.map(({ took }) => took).sort((a, b) => a - b);
    const behind = now - this.#since >= SPEED_MS && times[times.length >> 1] > LATE_MS;
    if (behind && !this.#slow) this.#lateShown ??= now;
    return { low, late: !this.#slow && now - this.#lateShown < SHOWN_MS, noHand: now - this.#handAt >= NO_HAND_MS, slow: this.#slow };
  }
}
