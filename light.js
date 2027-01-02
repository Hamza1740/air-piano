// Everything seen while playing: the dimmed picture, hands of light, and the light of each note: a bloom at the
// fingertip and a ribbon that rises from it. The full piano also shows small lit keys. Two canvases share the work.
// Soft light goes on `glow`, which is a quarter of the size and is blown up: that blurs it for free. Thin lines and
// names go on `sharp`, the one on the page.
//
// The picture is painted here too, because a <video> under a canvas makes the browser show the page twice for each
// camera frame, and the graphics card is then missing for hand tracking: 15 % fewer tracked frames.

const GLOW_SCALE = 0.25;
export const DIM = 0.1; // of the video's brightness. #video in style.css has the same, for the time before playing
const PALE = [203, 222, 228]; // the hands: cool and neutral, so that the notes stand out
const WARM = [255, 250, 240]; // the heart of a light
const FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];

// Sizes in hand sizes.
const WHITE = { width: 0.18, height: 0.46 };
const BLACK = { width: 0.12, height: 0.33 };
const SINK = 0.04;

const SINK_MS = 90;
const KEY_FADE_MS = 280;
const RIBBON_FADE_MS = 2400;
const RIBBONS = 12;
const FLASH_MS = 130; // how fast a bloom settles after the strike
const EMBER_MS = 1100;
const KNOT_MS = 900; // the bright places of a swipe
const SWELL_MS = 400; // the fingertip lights swell after a shift
const TINT = 0.4; // share of its key's colour in the light of a resting fingertip
const SPARK = 0.3; // hand sizes: a note too short for a ribbon of this length leaves a spark
const RISE = 0.25 / 1000; // window heights per ms
const NAMES_MS = 780, NAMES_FADE_MS = 250;

// Embers to candlelight, from the lowest note of the piano (0) to the highest (1).
const EMBERS = [[224, 95, 60], [232, 138, 52], [246, 190, 85], [255, 241, 207]];
export function colourOf(pitch) {
  const place = pitch * (EMBERS.length - 1);
  const i = Math.min(EMBERS.length - 2, Math.floor(place));
  return EMBERS[i].map((channel, c) => channel + (EMBERS[i + 1][c] - channel) * (place - i));
}
const css = ([r, g, b], alpha = 1) => `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)} / ${alpha.toFixed(3)})`;
const mix = (from, to, share) => from.map((channel, c) => channel + (to[c] - channel) * share);
const between = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

const CALM_HZ = 1; // how strongly a still point of a hand is held: a cutoff frequency,
const RELEASE = 0.5; // which rises by this for every pixel per second

/**
 * Takes the shake out of hands that are drawn: a filter that holds a still point and lets go as it speeds up (the
 * "1 euro filter"). Notes are never decided by its points, because it is a few ms behind.
 */
export class Calm {
  #hands = new Map(); // hand id -> {t, points: [{raw, speed, value} for x and y]}

  /** The `hands` of FingerKeys at `t`, with calm points and fingertips. */
  smooth(hands, t) {
    const last = this.#hands;
    this.#hands = new Map();
    return hands.map((hand) => {
      const before = last.get(hand.id), seconds = before && (t - before.t) / 1000;
      const share = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * seconds)); // of the way to the new value
      const follow = (raw, past) => {
        if (!(seconds > 0 && seconds < 0.2)) return { raw, speed: 0, value: raw };
        const speed = past.speed + share(1) * ((raw - past.raw) / seconds - past.speed);
        return { raw, speed, value: past.value + share(CALM_HZ + RELEASE * Math.abs(speed)) * (raw - past.value) };
      };
      const points = hand.points.map(({ x, y }, i) => [follow(x, before?.points[i][0]), follow(y, before?.points[i][1])]);
      this.#hands.set(hand.id, { t, points });
      const calm = points.map(([x, y]) => ({ x: x.value, y: y.value }));
      return { ...hand, points: calm, tips: hand.tips.map((tip, f) => ({ ...tip, ...calm[FINGERS[f][3]] })) };
    });
  }
}
export class Light {
  full = false; // whether keys and their names are shown
  #sharp;
  #glow;
  #width = 0;
  #height = 0;
  // {finger, key, colour, x, y, size, strength, at, liftedAt, trail, struck}, oldest first. `trail` is where the
  // fingertip was, {x, y, at, colour}, and `struck` where the note and those it was swiped to sounded.
  #notes = [];

  constructor(sharp, glow) {
    this.#sharp = sharp.getContext('2d');
    this.#glow = glow.getContext('2d');
  }

  resize(width, height, density) {
    this.#width = width;
    this.#height = height;
    for (const [pen, scale] of [[this.#sharp, density], [this.#glow, GLOW_SCALE]]) {
      pen.canvas.width = Math.round(width * scale);
      pen.canvas.height = Math.round(height * scale);
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      pen.lineCap = pen.lineJoin = 'round';
    }
    this.#sharp.font = '600 14px system-ui, sans-serif';
    this.#sharp.textAlign = 'center';
    this.#sharp.textBaseline = 'middle';
  }

  /** A finger struck `key` with its tip at `tip`, `strength` 0 to 1. */
  press({ finger, key, tip, size, strength, now }) {
    const colour = colourOf(key.pitch), place = { x: tip.x, y: tip.y, at: now, colour };
    this.#notes.push({ finger, key, colour, x: tip.x, y: tip.y, size, strength, at: now, trail: [place], struck: [place] });
  }

  /**
   * The finger, now at `tip`, swiped on to `key`, the first of the `left` keys that it still has to cross in this frame.
   * A finger that is not seen has no `tip`, and is taken to be `unseen` pixels further to the side for each key.
   */
  slide({ finger, key, tip, unseen, left, now }) {
    const note = this.#held(finger), colour = colourOf(key.pitch);
    if (!note) return;
    const last = note.trail.at(-1), { x, y } = tip ?? { x: last.x + left * unseen, y: last.y };
    Object.assign(note, { key, colour, x, y, at: now });
    const place = { x: last.x + (x - last.x) / left, y: last.y + (y - last.y) / left, at: now, colour };
    note.trail.push(place);
    note.struck.push(place);
    while (note.struck.length > 2 && now - note.struck[1].at > RIBBON_FADE_MS) note.struck.splice(1, 1);
  }

  #held = (finger) => this.#notes.find((note) => note.finger === finger && note.liftedAt === undefined);

  lift(finger, now) {
    const note = this.#held(finger);
    if (!note) return;
    note.liftedAt = now;
    note.trail.push({ ...note.trail.at(-1), at: now });
  }

  clear() {
    this.#notes = [];
    this.draw([], 0, false);
  }

  /**
   * Draws `hands` and the notes as they are at `now`, over the camera `picture` if there is one. With `still`, nothing
   * fades, sinks or rises.
   */
  draw(hands, now, still, picture) {
    this.#sharp.clearRect(0, 0, this.#width, this.#height);
    this.#glow.clearRect(0, 0, this.#width, this.#height);
    this.#notes = this.#notes.filter(({ liftedAt }) => liftedAt === undefined || (!still && now - liftedAt < RIBBON_FADE_MS));

    const held = new Map(this.#notes.filter((note) => note.liftedAt === undefined).map((note) => [note.finger, note]));
    for (const { tips } of hands) {
      for (const tip of tips) {
        const note = held.get(tip.finger);
        if (note) this.#lead(note, tip, now);
      }
    }
    for (const note of this.#notes.slice(-RIBBONS)) if (!still || note.struck.length > 1) this.#ribbon(note, now, still);
    for (const note of this.#notes) {
      this.#bloom(note, now, still);
      if (!still) for (const mark of note.struck.slice(1)) this.#embers(mark, note.size, note.strength, now);
    }
    for (const hand of hands) this.#hand(hand, held, now, still);

    const plates = []; // where names already are, so that none covers another
    if (this.full) for (const note of this.#notes) {
      const shown = note.liftedAt === undefined ? 1 : 1 - (now - note.liftedAt) / KEY_FADE_MS;
      if (shown > 0) this.#key(note, shown, still ? 1 : ease((now - note.at) / SINK_MS), plates);
    }
    this.#sharp.globalAlpha = 1;
    for (const { size, tips } of hands) for (const tip of tips) this.#tip(tip, size, held.get(tip.finger));
    if (this.full) for (const { changedAt, size, tips } of hands) {
      const age = now - changedAt;
      if (age >= NAMES_MS) continue;
      const shown = still ? 1 : Math.min(1, (NAMES_MS - age) / NAMES_FADE_MS);
      for (const tip of tips) if (!tip.down) this.#name(tip.key.name, tip.x, tip.y - 0.12 * size - 12, shown, -1, plates);
    }
    this.#behind(picture);
  }

  /** The fingertip that plays `note` is at `tip` now. In the full piano its key stays where it was struck. */
  #lead(note, { x, y }, now) {
    const { trail } = note, speed = RISE * this.#height, last = trail.at(-1), past = trail.at(-2);
    // The smoke of a tap follows its finger lazily, or the tap itself would bend it.
    const share = note.struck.length > 1 ? 1 : 1 - Math.exp((last.at - now) / 200);
    const place = { x: last.x + (x - last.x) * share, y: last.y + (y - last.y) * share, at: now, colour: note.colour };
    // Places closer than this look the same as one.
    if (past && Math.hypot(place.x - past.x, place.y - past.y + speed * (now - past.at)) < 10) trail.pop();
    trail.push(place);
    while (trail.length > 2 && trail[1].y - speed * (now - trail[1].at) < -40) trail.shift();
    if (!this.full) Object.assign(note, { x, y });
  }

  /** Puts the soft light behind what is on `sharp`, and the video behind both, mirrored and cropped to fit. */
  #behind(picture) {
    const pen = this.#sharp;
    pen.save();
    pen.globalCompositeOperation = 'destination-over';
    pen.globalAlpha = 1;
    pen.drawImage(this.#glow.canvas, 0, 0, this.#width, this.#height);
    if (picture) {
      // keyboard.js toStage() has the same fit and flip; change them together.
      const scale = Math.max(this.#width / picture.displayWidth, this.#height / picture.displayHeight);
      const width = picture.displayWidth * scale, height = picture.displayHeight * scale;
      pen.globalAlpha = DIM;
      pen.translate(this.#width / 2, this.#height / 2);
      pen.scale(-1, 1);
      pen.drawImage(picture, -width / 2, -height / 2, width, height);
    }
    pen.restore();
  }

  #hand({ points, size, tips, changedAt }, held, now, still) {
    const glow = this.#glow, sharp = this.#sharp;
    // The body: broad, faint strokes on top of each other read as one soft shape. It is a single path, because
    // separate strokes would add up where they cross.
    const body = new Path2D();
    for (const finger of FINGERS) curve(body, [points[0], ...finger.map((i) => points[i])]);
    // What it plays shines through the hand.
    const playing = tips.map((tip) => held.get(tip.finger)).filter(Boolean);
    const shine = playing.reduce((tint, note) => mix(tint, note.colour, 0.45), PALE);
    const age = now - changedAt, swell = !still && age < SWELL_MS ? Math.sin((Math.PI * age) / SWELL_MS) : 0;
    glow.strokeStyle = css(shine, playing.length ? 0.036 : 0.026);
    for (const width of [0.42, 0.35, 0.29, 0.23, 0.18, 0.13, 0.08]) {
      glow.lineWidth = width * size;
      glow.stroke(body);
    }

    FINGERS.forEach((finger, f) => {
      const tip = tips[f], root = points[finger[0]], note = held.get(tip.finger);
      const light = note ? mix(note.colour, WARM, 0.25) : tip.key ? mix(PALE, colourOf(tip.key.pitch), TINT) : PALE;
      // A fine thread of light, faint at the wrist and bright at the fingertip.
      const thread = new Path2D();
      curve(thread, [points[0], ...finger.map((i) => points[i])]);
      const along = sharp.createLinearGradient(points[0].x, points[0].y, tip.x, tip.y);
      const reach = Math.hypot(root.x - points[0].x, root.y - points[0].y) / (Math.hypot(tip.x - points[0].x, tip.y - points[0].y) || 1);
      along.addColorStop(0, css(PALE, 0));
      along.addColorStop(Math.min(0.9, reach), css(PALE, 0.3));
      along.addColorStop(1, css(light, note ? 1 : 0.85));
      sharp.strokeStyle = along;
      sharp.lineWidth = Math.max(1.25, 0.011 * size);
      sharp.stroke(thread);

      if (!note) halo(glow, tip.x, tip.y, (0.2 + 0.14 * swell) * size, light, 0.6 + 0.4 * swell);
    });
  }

  /** The light at a fingertip: a point, larger while it holds a note, or a ring while the hand is raised. */
  #tip({ x, y, key }, size, note) {
    const pen = this.#sharp, ring = key?.raised && !note;
    const light = css(note ? mix(note.colour, WARM, 0.75) : key ? mix([240, 247, 249], colourOf(key.pitch), TINT) : [240, 247, 249]);
    pen.beginPath();
    pen.arc(x, y, (note ? 0.032 : ring ? 0.036 : 0.022) * size, 0, 2 * Math.PI);
    if (ring) {
      pen.lineWidth = Math.max(1.5, 0.012 * size);
      pen.strokeStyle = light;
      pen.stroke();
    } else {
      pen.fillStyle = light;
      pen.fill();
    }
  }

  /** A small piece of lit glass. White keys glow through; black ones are dark, narrower, shorter and bevelled. */
  #key({ key, colour, x, y, size, strength }, shown, sunk, plates) {
    const pen = this.#sharp, shape = key.black ? BLACK : WHITE;
    const width = shape.width * size, height = shape.height * size;
    const left = x - width / 2, top = y + (0.05 + SINK * sunk) * size;
    const round = [2, 2, 0.24 * width, 0.24 * width];
    const lit = 0.7 + 0.3 * strength;
    halo(this.#glow, x, top + 0.3 * height, 0.75 * height, colour, (key.black ? 0.3 : 0.45) * lit * shown);

    pen.globalAlpha = shown;
    pen.beginPath();
    pen.roundRect(left, top, width, height, round);
    pen.lineWidth = 4;
    pen.strokeStyle = 'rgb(9 6 5 / 0.6)'; // sets the lit edge off from any video
    pen.stroke();
    const glass = pen.createLinearGradient(0, top, 0, top + height);
    if (key.black) {
      pen.fillStyle = 'rgb(16 10 8 / 0.92)';
      pen.fill();
      glass.addColorStop(0, css(colour, 0.5 * lit));
      glass.addColorStop(0.45, css(colour, 0.08));
      glass.addColorStop(1, css(colour, 0.03));
    } else {
      glass.addColorStop(0, css(mix(colour, [255, 255, 255], 0.75 * lit), 0.95 * lit));
      glass.addColorStop(0.22, css(mix(colour, [255, 255, 255], 0.2), 0.62 * lit));
      glass.addColorStop(0.7, css(colour, 0.2 * lit));
      glass.addColorStop(1, css(colour, 0.3 * lit));
    }
    pen.fillStyle = glass;
    pen.fill();
    pen.lineWidth = 1.25;
    pen.strokeStyle = css(colour);
    pen.stroke();

    // What makes it glass: the front lip of a white key, the raised top of a black one.
    const inset = 0.17 * width, lip = 0.13 * height;
    if (key.black) {
      pen.beginPath();
      pen.roundRect(left + inset, top + 1, width - 2 * inset, height - 1.6 * lip, [0, 0, 2, 2]);
      pen.lineWidth = 1;
      pen.strokeStyle = css(colour, 0.45);
      pen.stroke();
    } else {
      pen.fillStyle = css(mix(colour, [255, 255, 255], 0.4), 0.55);
      pen.fillRect(left + 2, top + height - lip, width - 4, 1);
      pen.fillStyle = 'rgb(255 255 255 / 0.3)';
      pen.fillRect(left + 2.5, top + 3, 1, 0.55 * height);
    }
    this.#name(key.name, x, top + height + 15, shown, 1, plates);
  }

  /** A white name on its own dark plate. It moves on by `step` rows until it covers no other name. */
  #name(name, x, y, shown, step, plates) {
    const pen = this.#sharp, width = 9 * name.length + 8, height = 20;
    let row = Math.min(this.#height - height / 2 - 2, Math.max(height / 2 + 2, y));
    while (plates.some((p) => Math.abs(p.x - x) < (p.width + width) / 2 && Math.abs(p.y - row) < height)) row += step * 4;
    if (row > this.#height - height / 2) return this.#name(name, x, y - height, shown, -1, plates);
    plates.push({ x, y: row, width });
    pen.globalAlpha = shown;
    pen.fillStyle = 'rgb(14 10 9 / 0.86)';
    pen.beginPath();
    pen.roundRect(x - width / 2, row - height / 2, width, height, 5);
    pen.fill();
    pen.fillStyle = '#fff';
    pen.fillText(name, x, row + 1);
  }

  /**
   * The light that a note leaves: smoke that rises from the fingertip, swaying more the higher it is. After a swipe it
   * is a band along the way of the finger, in the colours of the keys and with a knot of light where each sounded.
   */
  #ribbon({ trail, struck, colour, size, strength, liftedAt }, now, still) {
    const speed = still ? 0 : RISE * this.#height, alpha = 0.6 + 0.4 * strength;
    const left = liftedAt === undefined ? 1 : (1 - (now - liftedAt) / RIBBON_FADE_MS) ** 1.5;
    const swayed = ({ x, y, at }) => {
      const height = (now - at) * speed;
      return { x: x + Math.min(1, height / 260) * 0.09 * size * Math.sin(height / 75 - now / 900 + trail[0].at), y: y - height };
    };
    const spine = trail.map(swayed), low = spine.at(-1), high = spine[0], swiped = struck.length > 1;
    if (!swiped && low.y - high.y < 2) return;
    if (!swiped && liftedAt !== undefined && low.y - high.y < SPARK * size) {
      const middle = spine[spine.length >> 1];
      this.#spark(middle.x, (low.y + high.y) / 2, low.y - high.y, size, colour, (0.75 + 0.25 * strength) * left);
      return;
    }
    if (swiped) return this.#band(spine, trail, struck.map((mark) => ({ ...mark, ...swayed(mark) })), size, alpha * left, now, still);
    const layers = [[this.#glow, 0.17 * size, 0.1, 0], [this.#glow, 0.1 * size, 0.18, 0], [this.#glow, 0.045 * size, 0.4, 0], [this.#sharp, 1.25, 0.6, 0.35]];
    const path = new Path2D();
    curve(path, spine);
    for (const [pen, width, share, white] of layers) {
      const tint = mix(colour, WARM, white), light = pen.createLinearGradient(0, low.y, 0, high.y);
      light.addColorStop(0, css(tint, liftedAt === undefined ? share * alpha * left : 0));
      light.addColorStop(0.25, css(tint, share * alpha * left));
      light.addColorStop(1, css(tint, 0));
      pen.lineWidth = width;
      pen.strokeStyle = light;
      pen.stroke(path);
    }
  }

  /** The light of a swipe: a soft band with three fine threads in it, which drift apart like silk as they rise. */
  #band(spine, trail, struck, size, alpha, now, still) {
    const soft = relaxed(relaxed(spine));
    const loose = trail.map(({ at }) => (still ? 0 : Math.min(1, (now - at) / 900)));
    // Its oldest end thins out.
    const shown = trail.map(({ at }, i) => alpha * Math.min(1, i / 8) * (still ? 1 : Math.max(0, 1 - (now - at) / RIBBON_FADE_MS)));
    const threads = [-1, 0, 1].map((n) => soft.map(({ x, y }, i) => (
      { x, y: y + loose[i] * size * (0.07 * n + 0.06 * Math.sin(x / 70 + now / 600 + 1.3 * n)) })));
    const layers = [[this.#glow, soft, 0.24 * size, 0.1, 0], [this.#glow, soft, 0.13 * size, 0.2, 0], [this.#glow, soft, 0.06 * size, 0.4, 0.15],
      [this.#sharp, threads[0], 1, 0.4, 0.2], [this.#sharp, threads[1], 1.25, 0.8, 0.4], [this.#sharp, threads[2], 1, 0.4, 0.2]];
    for (const [pen, line, width, share, white] of layers) {
      pen.save();
      pen.lineCap = 'butt';
      pen.lineWidth = width;
      // Piece by piece, because the colour and the age change along the way.
      for (let i = 1; i < line.length; i++) {
        const from = i > 1 ? between(line[i - 2], line[i - 1]) : line[0], to = i < line.length - 1 ? between(line[i - 1], line[i]) : line[i];
        pen.beginPath();
        pen.moveTo(from.x, from.y);
        pen.quadraticCurveTo(line[i - 1].x, line[i - 1].y, to.x, to.y);
        pen.strokeStyle = css(mix(trail[i].colour, WARM, white), share * shown[i]);
        pen.stroke();
      }
      pen.restore();
    }
    for (const { x, y, at, colour } of struck) {
      const bright = still ? 0.5 : Math.max(0, 1 - (now - at) / KNOT_MS);
      if (bright > 0) halo(this.#glow, x, y, 0.32 * size, mix(colour, WARM, 0.3), alpha * bright);
    }
  }

  /** Light opens at the fingertip when it strikes, and glows for as long as the finger is down. */
  #bloom({ x, y, colour, size, strength, at, liftedAt }, now, still) {
    const shown = liftedAt === undefined ? 1 : 1 - (now - liftedAt) / KEY_FADE_MS;
    const flash = still ? 0.5 : Math.exp((at - now) / FLASH_MS);
    if (shown <= 0) return;
    const wide = 0.32 + 0.3 * strength + 0.25 * (1 - flash);
    halo(this.#glow, x, y, wide * size, colour, shown * (0.4 + (0.3 + 0.3 * strength) * flash));
    halo(this.#glow, x, y, 0.16 * size, mix(colour, WARM, 0.6), shown * (0.5 + 0.5 * flash));
  }

  /** Sparks that fly up from each key of a swipe, more of them for a harder touch. A tap leaves one soft shape. */
  #embers({ x, y, at, colour }, size, strength, now) {
    const pen = this.#sharp, age = now - at, count = age < EMBER_MS ? Math.round(2 + 5 * strength) : 0;
    for (let i = 0; i < count; i++) {
      // Every ember flies its own way, worked out from the note's time and place alone.
      const chance = (n) => { const v = Math.sin((at % 1e5) * 12.9898 + x + 78.233 * i + 37.7 * n) * 43758.5453; return v - Math.floor(v); };
      const u = age / (EMBER_MS * (0.55 + 0.45 * chance(0)));
      if (u >= 1) continue;
      const out = 1 - (1 - u) ** 2, side = (chance(1) - 0.5) * 0.9;
      pen.fillStyle = css(mix(colour, WARM, 0.35), (1 - u) ** 1.5 * (0.5 + 0.5 * strength));
      pen.beginPath();
      pen.arc(x + side * size * out + 0.03 * size * Math.sin(9 * u + 6 * chance(2)), y - (0.25 + 0.75 * chance(3)) * size * out, (0.006 + 0.007 * chance(4)) * size, 0, 2 * Math.PI);
      pen.fill();
    }
  }

  /** One soft, upright ember, a little taller for a note that lasted longer. */
  #spark(x, y, length, size, colour, alpha) {
    const pen = this.#glow;
    for (const [width, height, tint, share] of [[0.16, 0.24, colour, 0.75], [0.055, 0.12, mix(colour, [255, 255, 255], 0.5), 0.9]]) {
      pen.save();
      pen.translate(x, y);
      pen.scale(width * size, height * size + length / 2);
      halo(pen, 0, 0, 1, tint, share * alpha);
      pen.restore();
    }
  }
}

/** `points` with their corners eased; the ends stay. */
function relaxed(points) {
  return points.map((point, i) => {
    const reach = Math.min(4, i, points.length - 1 - i), near = points.slice(i - reach, i + reach + 1);
    return { x: near.reduce((sum, { x }) => sum + x, 0) / near.length, y: near.reduce((sum, { y }) => sum + y, 0) / near.length };
  });
}

/** A smooth line through the middles between `points`, from the first to the last. */
function curve(path, points) {
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    const { x, y } = points[i], next = points[i + 1];
    path.quadraticCurveTo(x, y, (x + next.x) / 2, (y + next.y) / 2);
  }
  path.lineTo(points.at(-1).x, points.at(-1).y);
}

const HALO = 64; // pixels across: on `glow` hardly any is larger
const halos = new Map(); // colour -> its halo as an image. Every key has a few colours, so there are at most some hundred

/** A soft round light. It is drawn once for each colour, because a new gradient for each one keeps the graphics card busy. */
function halo(pen, x, y, radius, colour, alpha) {
  const name = css(colour);
  if (!halos.has(name)) {
    const canvas = Object.assign(document.createElement('canvas'), { width: HALO, height: HALO }), middle = HALO / 2;
    const image = canvas.getContext('2d'), light = image.createRadialGradient(middle, middle, 0, middle, middle, middle);
    for (const [place, share] of [[0, 1], [0.25, 0.38], [0.6, 0.08], [1, 0]]) light.addColorStop(place, css(colour, share));
    image.fillStyle = light;
    image.fillRect(0, 0, HALO, HALO);
    halos.set(name, canvas);
  }
  pen.globalAlpha = alpha;
  pen.drawImage(halos.get(name), x - radius, y - radius, 2 * radius, 2 * radius);
  pen.globalAlpha = 1;
}

// A relaxed right hand, thumb on the left: wrist at the origin, wrist to middle knuckle 1, y down.
const RELAXED = [
  [0, 0], [-0.26, -0.13], [-0.5, -0.36], [-0.66, -0.6], [-0.79, -0.82],
  [-0.3, -0.92], [-0.41, -1.32], [-0.46, -1.57], [-0.48, -1.79],
  [-0.03, -1], [-0.05, -1.46], [-0.06, -1.74], [-0.06, -1.97],
  [0.21, -0.94], [0.29, -1.36], [0.33, -1.62], [0.35, -1.84],
  [0.41, -0.79], [0.57, -1.08], [0.66, -1.27], [0.73, -1.44],
];

/** Two hands waiting in the air, for the start screen, or none where there is no room beside the text. */
export function waitingHands(width, height, now) {
  if (width < 1000 || height < 520) return [];
  const size = Math.min(0.17 * width, 0.27 * height);
  return [[0.6, 0.86, -1], [0.83, 0.8, 1]].map(([cx, cy, side], h) => {
    const float = 0.05 * size * Math.sin(now / 1900 + 2 * h);
    const points = RELAXED.map(([x, y], i) => {
      const f = Math.floor((i - 1) / 4), joint = ((i - 1) % 4) / 3;
      const curl = i ? joint * 0.09 * (1 + Math.sin(now / 1300 - 0.7 * side * f + 3 * h)) : 0;
      return { x: cx * width + side * size * x, y: cy * height + float + size * (y + curl) };
    });
    return { points, size, changedAt: -Infinity, tips: [4, 8, 12, 16, 20].map((i) => ({ ...points[i], down: false })) };
  });
}
