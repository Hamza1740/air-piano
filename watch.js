// Notices when tracking cannot work. No DOM.

const NO_HAND_MS = 2000;
const LOW_MS = 3000;
const LOW_SHOWN_MS = 6000;
const SPEED_MS = 3000; // tracking speed is measured over this time
const MIN_FPS = 15;
const CLEAR_FPS = 18; // higher than MIN_FPS, or the message would flicker near the limit

export class TrackingWatch {
  #frames = []; // times of the tracked frames in the last SPEED_MS
  #since = 0; // nothing before this counts
  #handAt = 0;
  #slow = false;
  #lowSince = Infinity; // since when a wrist has been below the picture
  #lowShown = undefined; // when that was said; it is said once

  restart(now) {
    this.#frames = [];
    this.#since = this.#handAt = now;
    this.#lowSince = Infinity;
  }

  /** Playing begins. */
  start(now) {
    this.restart(now);
    this.#lowShown = undefined;
  }

  /** Call after each tracked frame. `wristLow` says whether a wrist is below the picture. */
  frame(now, handSeen, wristLow = false) {
    // The first frame can take seconds while the graphics card prepares.
    if (this.#frames.length === 0) this.restart(now);
    this.#frames.push(now);
    if (handSeen) this.#handAt = now;
    this.#lowSince = wristLow ? Math.min(this.#lowSince, now) : Infinity;
  }

  problems(now) {
    while (this.#frames.length > 1 && now - this.#frames[0] >= SPEED_MS) this.#frames.shift();
    const limit = this.#slow ? CLEAR_FPS : MIN_FPS;
    this.#slow = now - this.#since >= SPEED_MS && this.#frames.length < (limit * SPEED_MS) / 1000;
    if (now - this.#lowSince >= LOW_MS) this.#lowShown ??= now;
    const low = this.#lowSince < Infinity && now - this.#lowShown < LOW_SHOWN_MS;
    return { low, noHand: now - this.#handAt >= NO_HAND_MS, slow: this.#slow };
  }
}
