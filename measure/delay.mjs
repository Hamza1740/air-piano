// R7, page delay: from the moment a camera picture reaches the page until its note leaves the browser's audio output,
// with the real model on the real graphics card.
//
//   node measure/delay.mjs [clip] [notes]     defaults: hand.mjpeg 200
//   BROWSER=google-chrome WINDOW=1 ROOT=<another copy> node measure/delay.mjs
//
// The camera is a clip, never the real one, and the sound is muted behind the page's own sound chain. Close other
// programs first, and measure a laptop both on battery and on mains: on battery the model can take twice as long.
// What the camera, the sound chain and the speakers add is not in these numbers.
import { sleep, withPage } from './page.mjs';

const [clip = 'hand.mjpeg', wanted = 200] = process.argv.slice(2);

/** Notes when each picture arrived, went to the model and came back, and when its notes leave the output. */
function spy() {
  Object.assign(window, { sent: new Map(), taps: [] });
  const shown = new Map(), captured = []; // when the browser got each picture from the camera
  addEventListener('DOMContentLoaded', () => {
    const video = document.querySelector('video');
    const note = (now, { captureTime }) => {
      captured.push(captureTime);
      video.requestVideoFrameCallback(note);
    };
    video.requestVideoFrameCallback(note);
  });
  const arrivalOf = (now) => shown.get(now) ?? captured.findLast((time) => Math.abs(time - now) < 16);
  let picture; // the time of the picture whose hands the page is looking at
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', ({ data }) => { picture = { now: data.now, back: performance.now() }; });
    }
    postMessage(data, ...rest) {
      if (data.now !== undefined) sent.set(data.now, performance.now());
      super.postMessage(data, ...rest);
    }
  };
  const watchFrames = HTMLVideoElement.prototype.requestVideoFrameCallback;
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) { // how round 5 got its pictures
    return watchFrames.call(this, (now, data) => { shown.set(now, data.captureTime); callback(now, data); });
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to !== this.context.destination) return connect.call(this, to, ...rest);
    return connect.call(connect.call(this, new GainNode(this.context, { gain: 0 })), to);
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when = 0) {
    start.call(this, when);
    const context = this.context, output = context.getOutputTimestamp?.();
    if (!picture || !output) return;
    const { now, back } = picture, at = arrivalOf(now);
    if (!at) return;
    const heard = output.performanceTime + (Math.max(when, context.currentTime) - output.contextTime) * 1000;
    taps.push({ wait: sent.get(now) - at, model: back - sent.get(now), rule: performance.now() - back, output: heard - performance.now(), all: heard - at });
  };
}

await withPage({ clip, before: `(${spy})()` }, async (run) => {
  await run('taps = []; 0');
  while ((await run('taps.length')) < wanted) await sleep(1000);
  const taps = JSON.parse(await run('JSON.stringify(taps)'));
  console.log(`${taps.length} notes, ms at the median and at 95 %`);
  for (const [part, name] of [
    ['wait', 'the picture waits for the model'], ['model', 'the model, and the messages to and from it'], ['rule', 'the tap rule, up to the start of the note'],
    ['output', 'audio output'], ['all', 'page delay (limits 80 and 105)'],
  ]) {
    const sorted = taps.map((tap) => tap[part]).sort((a, b) => a - b);
    console.log(`${name.padEnd(44)} ${[0.5, 0.95].map((share) => sorted[Math.floor(share * sorted.length)].toFixed(1).padStart(6)).join(' ')}`);
  }
});
process.exit();
