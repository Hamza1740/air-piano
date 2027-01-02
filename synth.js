// A piano in a small room. Every note has a built-in string, rendered up front so that a tap only starts a buffer,
// and changes over to a recording of a real piano once that has loaded. Nothing here holds the direct sound back.

const SECONDS = 3;
const RECORDED = Array.from({ length: 18 }, (_, i) => 42 + 3 * i); // F#2 to A6: no note is more than a semitone away
const TOUCHES = ['soft', 'hard']; // each note was recorded twice
const RECORDING_LIMIT_MS = 10_000; // for one file
const LEVEL_SECONDS = 0.3; // loudness is compared over this time from the start of a note
const SOFT = 3, HARD = 10; // fingertip speeds, in hand sizes per second, of the softest and the hardest touch
const RANGE_DB = 9; // between those two
const HARDEST = 0.4; // gain of the hardest touch
const ROOM = 0.13; // level of the reverb
const ROOM_SECONDS = 1.1;
const VOICES = 40; // more than this, and the oldest is cut short: with those just cut, at most 48 sound at once
const HEADROOM = 3; // how far above full scale the mix may go before it is tamed
const CROWD = 0.16; // average level above which many notes at once are turned down; one note stays below it

/** One struck string: slightly sharp partials, the higher ones quieter and faster to fade. */
export function renderNote(frequency, sampleRate) {
  const samples = new Float32Array(Math.round(SECONDS * sampleRate));
  const ring = 0.9 * (261.6 / frequency) ** 0.5; // seconds; high strings die sooner
  for (let n = 1; n <= 12; n++) {
    const partial = n * frequency * Math.sqrt(1 + 0.0004 * n * n);
    if (partial > 0.45 * sampleRate) break;
    const step = (2 * Math.PI * partial) / sampleRate;
    const decay = Math.exp(-(1 + 0.45 * (n - 1)) / (ring * sampleRate));
    // A fading sine, each sample worked out from the two before it: several times as fast as Math.sin.
    const next = 2 * decay * Math.cos(step), last = -decay * decay;
    let before = 0, now = n ** -1.4 * decay * Math.sin(step);
    for (let i = 1; i < samples.length; i++) {
      samples[i] += now;
      const after = next * now + last * before;
      before = now;
      now = after;
    }
  }
  const attack = 0.004 * sampleRate, tail = 0.2 * sampleRate;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    samples[i] *= Math.min(1, i / attack, (samples.length - 1 - i) / tail);
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  return samples.map((s) => s / peak);
}

/** The echo of a small room: noise that fades, its high tones first. */
function renderRoom(context) {
  const { sampleRate } = context;
  const room = context.createBuffer(2, ROOM_SECONDS * sampleRate, sampleRate);
  for (const channel of [0, 1]) {
    const samples = new Float32Array(room.length);
    let dull = 0;
    for (let i = 0; i < samples.length; i++) {
      const age = i / samples.length;
      dull += (2 * Math.random() - 1 - dull) * (0.5 - 0.42 * age);
      samples[i] = dull * Math.min(1, i / (0.012 * sampleRate)) * Math.exp(-7 * age) * (1 - age);
    }
    room.copyToChannel(samples, channel);
  }
  return room;
}

/** How hard a tap is, from 0 to 1, by the finger's speed in hand sizes per second. */
export const strengthOf = (speed) => Math.min(1, Math.max(0, (speed - SOFT) / (HARD - SOFT)));

/** Loudness of a tap in dB below the hardest one. */
export const loudnessOf = (speed) => RANGE_DB * (strengthOf(speed) - 1);

/** The speed of a tap that is `db` louder than one at `speed`, but no softer or louder than a tap can be. */
export const louderBy = (speed, db) => SOFT + (HARD - SOFT) * Math.min(1, Math.max(0, strengthOf(speed) + db / RANGE_DB));

/** Average level of the beginning of a sound, given its channels. */
function levelOf(channels, sampleRate) {
  const length = Math.min(channels[0].length, Math.round(LEVEL_SECONDS * sampleRate));
  let sum = 0;
  for (const samples of channels) for (let i = 0; i < length; i++) sum += samples[i] ** 2;
  return Math.sqrt(sum / (length * channels.length));
}

/** The values of `bend` from -1 to 1, for a WaveShaperNode. */
const curveOf = (bend) => Float32Array.from({ length: 4097 }, (_, i) => bend(i / 2048 - 1));

/** Straight up to 0.7, then bent so that it never reaches full scale. */
const soften = (x) => Math.sign(x) * (Math.abs(x) <= 0.7 ? Math.abs(x) : 0.7 + 0.28 * Math.tanh((Math.abs(x) - 0.7) / 0.28));

export class Synth {
  #context;
  #output;
  #strings = new Map(); // note -> {buffer, frequency, level}
  #recordings = new Map(); // recorded note -> {soft, hard}, each {buffer, gain}
  #voices = new Map(); // note -> its latest voice, also while that is fading
  #sounding = new Set(); // all voices but those cut short, also those that are fading; oldest first

  constructor(context) {
    this.#context = context;
    // A DynamicsCompressorNode would hold every note back by 6 ms. Instead the level of the mix turns the mix down,
    // and what is louder for a moment is bent.
    this.#output = new GainNode(context, { gain: 1 / HEADROOM });
    const mix = new GainNode(context);
    mix.connect(new WaveShaperNode(context, { curve: curveOf((x) => soften(HEADROOM * x)) })).connect(context.destination);
    this.#output.connect(mix);
    const room = new ConvolverNode(context, { buffer: renderRoom(context) });
    this.#output.connect(room).connect(new GainNode(context, { gain: ROOM })).connect(mix);
    this.#output.connect(new WaveShaperNode(context, { curve: curveOf(Math.abs), channelCount: 1, channelCountMode: 'explicit' }))
      .connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: 30, Q: -3 }))
      .connect(new WaveShaperNode(context, { curve: curveOf((x) => Math.min(1, CROWD / (HEADROOM * Math.max(x, 1e-6))) - 1) }))
      .connect(mix.gain);
  }

  /** Renders the notes one by one, so that the page never freezes. */
  static async prepare(context, notes, frequencyOf) {
    const synth = new Synth(context);
    for (const note of notes) {
      const frequency = frequencyOf(note), samples = renderNote(frequency, context.sampleRate);
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      synth.#strings.set(note, { buffer, frequency, level: levelOf([samples], context.sampleRate) });
      await new Promise((resolve) => setTimeout(resolve));
    }
    return synth;
  }

  /**
   * Loads the recordings in `folder` while the piano is played, one file at a time so that nothing else waits.
   * A note whose file is missing, broken or slow keeps its built-in string.
   */
  async loadRecordings(folder) {
    const middleFirst = RECORDED.toSorted((a, b) => Math.abs(a - 66) - Math.abs(b - 66));
    for (const recorded of middleFirst) {
      for (const touch of TOUCHES) {
        try {
          const response = await fetch(`${folder}/${recorded}-${touch}.ogg`, { signal: AbortSignal.timeout(RECORDING_LIMIT_MS) });
          if (!response.ok) throw new Error(`${response.status} ${response.url}`);
          const buffer = await this.#context.decodeAudioData(await response.arrayBuffer());
          const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
          // As loud as the built-in string, and so even from note to note.
          const { level } = this.#strings.get(recorded) ?? this.#strings.get(recorded + 1);
          const gain = level / levelOf(channels, buffer.sampleRate);
          if (!(gain < 1000)) throw new Error(`${recorded}-${touch} is silent`);
          this.#recordings.set(recorded, { ...this.#recordings.get(recorded), [touch]: { buffer, gain } });
        } catch (error) {
          console.warn('A piano recording could not be loaded; its notes keep the built-in sound.', error);
        }
      }
    }
  }

  /**
   * Strikes a note, `delay` ms from now, with a finger that moves at `speed` hand sizes per second: faster is louder
   * and brighter.
   */
  play(note, speed, delay = 0) {
    this.release(note, delay, 0.02);
    const context = this.#context, strength = strengthOf(speed), string = this.#strings.get(note);
    const recorded = RECORDED[Math.round((note - RECORDED[0]) / 3)], touches = this.#recordings.get(recorded);
    const recording = touches && (touches[TOUCHES[Number(strength >= 0.5)]] ?? touches.soft ?? touches.hard);
    const source = new AudioBufferSourceNode(context, recording
      ? { buffer: recording.buffer, playbackRate: 2 ** ((note - recorded) / 12) } : { buffer: string.buffer });
    const tone = new BiquadFilterNode(context, {
      type: 'lowpass', Q: -3, frequency: Math.min(16_000, string.frequency * 2.5 + (recording ? 2000 * 8 ** strength : 600 * 16 ** strength)),
    });
    const gain = new GainNode(context, { gain: HARDEST * 10 ** (loudnessOf(speed) / 20) * (recording?.gain ?? 1) });
    source.connect(tone).connect(gain).connect(this.#output);
    const at = context.currentTime + delay / 1000;
    source.start(at);
    const voice = { note, source, gain, at };
    source.onended = () => {
      this.#sounding.delete(voice);
      if (this.#voices.get(note) === voice) this.#voices.delete(note);
    };
    this.#voices.set(note, voice);
    this.#sounding.add(voice);
    if (this.#sounding.size > VOICES) {
      const oldest = this.#sounding.values().next().value;
      this.#sounding.delete(oldest);
      if (this.#voices.get(oldest.note) === oldest) this.#voices.delete(oldest.note);
      this.#damp(oldest, 0, 0.02);
    }
  }

  /**
   * Damps the note, `delay` ms from now, over a few multiples of `seconds`, so it never cuts off with a click. A note
   * that is still to sound is not silenced, and one that is fading takes on the new pace.
   */
  release(note, delay = 0, seconds = 0.18) {
    const voice = this.#voices.get(note);
    if (voice) this.#damp(voice, delay, seconds);
  }

  #damp(voice, delay, seconds) {
    const at = Math.max(voice.at, this.#context.currentTime + delay / 1000);
    voice.gain.gain.cancelScheduledValues(at);
    voice.gain.gain.setTargetAtTime(0, at, seconds);
    voice.source.stop(at + 8 * seconds);
  }
}
