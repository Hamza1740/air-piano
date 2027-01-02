import { thresholdFor } from './taps.js';
import { FingerKeys, KEY_GAP_MS, NOTES, frequencyOf } from './keyboard.js';
import { Synth, strengthOf } from './synth.js';
import { Calm, Light, waitingHands } from './light.js';
import { TrackingWatch } from './watch.js';

const addressOf = (file) => new URL(file, import.meta.url).href;
const LOAD_LIMIT_MS = 120_000; // a phone may fetch the 22 MB of the tracker over a slow connection
const CONTROLS_MS = 3000; // the controls fade this long after the start or the last mouse movement
const SLOW_OUTPUT_MS = 100; // headphones without a cable take longer than this
const NOTICE_MS = 6000;
const MAX_DENSITY = 2; // phones have up to 3 pixels to a point, too many to paint for every picture
const ANSWER_LIMIT_MS = 3000; // a tracker that has a picture for longer than this hangs,
const FIRST_ANSWER_LIMIT_MS = 10_000; // but the first one takes a while
const SWEPT_S = 0.35; // in free play a key that a swipe has left fades with this time constant, like a string let go gently
const $ = (id) => document.getElementById(id);
const stage = $('stage'), video = $('video'), light = new Light($('overlay'), document.createElement('canvas'));
const panel = $('panel'), message = $('message'), startButton = $('start'), slider = $('sensitivity');
const trouble = $('trouble'), free = $('free');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)'); // may change while the page is open
const touch = matchMedia('(pointer: coarse)'); // a phone or a tablet
const fingerKeys = new FingerKeys(), calm = new Calm();
const watch = new TrackingWatch();
// What plays: {note, place, raised, at}, with the place and the row of the hand that struck it, and when by the sound's clock.
const held = new Map(); // by finger
const ringing = new Map(); // by note: in free play a note rings on after the lift, as with the pedal down
const rows = new Map(); // place of a hand -> whether it is raised
let audio, synth, tracker, stream;
let waiting = 0;
let picture; // the newest camera picture that the tracker has not seen: {picture, now, arrived}
let tracking = false; // whether the tracker is busy with an earlier one,
let arrivedAt = 0, deadline = 0; // when that arrived, and when the tracker must be done with it
let answered = false; // whether this tracker has given an answer yet
let watchTimer, controlsTimer;
let screenLock; // keeps the screen on: nobody touches it while playing
let notice = ''; // something to know once, for a while

/** An error whose message is written for the person at the piano. */
class UserError extends Error {}

const CAMERA_ERRORS = {
  NotAllowedError: 'Camera access was denied. Allow the camera for this page in the address bar, then try again.',
  NotFoundError: 'No camera was found. Connect one, then try again.',
  NotReadableError: 'The camera could not be opened. Close other apps that use it, then try again.',
};

async function openCamera() {
  if (!navigator.mediaDevices) {
    throw new UserError('The browser only allows the camera on a secure page. Open this page with https, or through http://localhost.');
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
    });
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    console.error(error);
    throw new UserError(CAMERA_ERRORS[error.name] ?? `The camera could not start (${error.name}). Try again.`);
  }
  stream.getVideoTracks()[0].addEventListener('ended', () => stop('The camera was disconnected. Connect it, then try again.'));
}

/** Loads hand tracking in a worker, or gives up after a while. */
async function loadTracker() {
  // MediaPipe reads video through WebGL even when the model runs on the CPU.
  if (!document.createElement('canvas').getContext('webgl2')) {
    throw new UserError('Hand tracking needs WebGL. Turn on graphics acceleration in the browser settings, then try again.');
  }
  // A worker made from a blob obeys this page's content policy; one made from a file would be free to call other servers.
  const script = URL.createObjectURL(new Blob([`importScripts('${addressOf('tracker.js')}')`], { type: 'text/javascript' }));
  const worker = new Worker(script);
  let timer;
  try {
    await new Promise((resolve, reject) => {
      const failed = () => reject(new UserError('The hand tracking model could not load. Check the connection, then try again.'));
      timer = setTimeout(() => reject(new UserError('Loading hand tracking took too long, so the camera was turned off. Check the connection, then try again.')), LOAD_LIMIT_MS);
      worker.onerror = failed;
      worker.onmessage = ({ data }) => (data.ready ? resolve() : failed());
      worker.postMessage({ folder: addressOf('vendor/mediapipe') });
    });
  } catch (error) {
    worker.terminate();
    throw error;
  } finally {
    clearTimeout(timer);
    URL.revokeObjectURL(script);
  }
  worker.onerror = trackerStopped;
  worker.onmessage = ({ data }) => {
    if (data.failed) return trackerStopped();
    const took = performance.now() - arrivedAt;
    tracking = false;
    answered = true;
    try {
      if (stream) {
        track(); // before the drawing, so that the model never waits for it
        onTracked(data, took);
      }
    } finally {
      data.picture.close(); // the camera stops when its pictures do not come back
    }
  };
  return worker;
}

function trackerStopped() {
  stop('Hand tracking stopped working. Try again.');
}

/** Lets a phone show the page on its whole screen, lying on its side. */
async function fillScreen() {
  if (!touch.matches) return;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await screen.orientation.lock('landscape');
  } catch {
    // Not every phone allows it, such as the iPhone. `showTrouble` then asks the player to turn it.
  }
}

async function keepScreenOn() {
  try {
    const lock = await navigator.wakeLock?.request('screen');
    if (stream) screenLock = lock;
    else lock?.release();
  } catch (error) {
    console.warn('The screen may turn off while playing.', error);
  }
}

async function start() {
  startButton.disabled = true;
  let opened;
  try {
    fillScreen(); // not awaited: it may be refused
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // or the iPhone's silent switch mutes the piano
    audio ??= new AudioContext({ latencyHint: 0 });
    audio.resume();
    say('Waiting for the camera…');
    await openCamera();
    opened = stream;
    audio.resume(); // an iPhone may pause the sound when the camera opens
    say('Loading hand tracking…');
    tracker ??= await loadTracker();
    say('Tuning the piano…');
    if (!synth) {
      synth = await Synth.prepare(audio, NOTES, frequencyOf);
      synth.loadRecordings(addressOf('samples')); // not awaited: playing never waits for them
    }
    if (stream !== opened) return; // the camera went away while loading
    panel.hidden = true;
    say('');
    stage.classList.add('playing');
    wakeControls();
    keepScreenOn();
    watch.start(performance.now());
    watchTimer = setInterval(showTrouble, 250);
    watchCamera(stream).catch((error) => {
      console.error(error);
      if (stream === opened) stop('The camera\u2019s pictures could not be read. Try again, or use Chrome.');
    });
    setTimeout(checkOutput, 1000);
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    if (opened && stream !== opened) return; // this start was already stopped, and may have been retried
    stop(error instanceof UserError ? error.message : 'Something went wrong while starting. Try again.');
  }
}

function stop(reason) {
  tracker?.terminate(); // it may be busy, or hang, and the next start must not wait for it
  tracker = undefined;
  tracking = answered = false;
  picture?.picture.close();
  picture = undefined;
  clearInterval(watchTimer);
  trouble.textContent = '';
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  screenLock?.release();
  screenLock = undefined;
  video.srcObject = null;
  for (const { note } of [...held.values(), ...ringing.values()]) synth.release(note);
  held.clear();
  ringing.clear();
  light.clear();
  stage.classList.remove('playing');
  say(reason, true);
  startButton.textContent = 'Try again';
  startButton.disabled = false;
  panel.hidden = false;
  waitWithHands();
}

/** Two hands float beside the start text until playing begins. */
function waitWithHands() {
  cancelAnimationFrame(waiting);
  waiting = requestAnimationFrame((now) => {
    if (panel.hidden) return;
    const still = reducedMotion.matches;
    light.draw(waitingHands(stage.clientWidth, stage.clientHeight, still ? 0 : now), now, still);
    waitWithHands();
  });
}

function wakeControls() {
  stage.classList.add('awake');
  clearTimeout(controlsTimer);
  controlsTimer = setTimeout(() => stage.classList.remove('awake'), CONTROLS_MS);
}

function say(text, isError = false) {
  message.textContent = text;
  message.classList.toggle('error', isError);
}

/** Says why playing cannot work, for as long as that is so. */
function showTrouble() {
  if (tracking && !document.hidden && performance.now() > deadline) return trackerStopped();
  const { noHand, slow, low, late } = watch.problems(performance.now());
  const upright = touch.matches && stage.clientHeight > stage.clientWidth;
  const text = [
    upright && 'Turn your phone on its side.',
    noHand && 'No hand seen. Show your whole hand, palm included. If it is close to the camera, move back.',
    slow && 'Tracking is too slow to play reliably. Add more light, close other programs, or turn on graphics acceleration in the browser settings.',
    low && 'Your wrists are below the picture. Raise your hands, or tilt the screen back.',
    late && 'The sound comes a little late. Close other programs, and plug the device in if it runs on battery.',
    notice,
  ].filter(Boolean).join(' ');
  if (trouble.textContent !== text) trouble.textContent = text;
}

/** Says once if the speakers or headphones make the sound late. */
function checkOutput() {
  if (!((audio.outputLatency || 0) * 1000 > SLOW_OUTPUT_MS)) return;
  notice = 'Your headphones or speakers make the sound late. Use the built-in speakers, or headphones with a cable.';
  setTimeout(() => { notice = ''; }, NOTICE_MS);
}

/**
 * Keeps the newest camera picture for the tracker. The pictures come straight from the camera: a <video> element
 * passes them on only when the screen is painted, which is 13 ms later on average.
 */
async function watchCamera(camera) {
  if (!globalThis.MediaStreamTrackProcessor) return watchVideo(camera);
  const pictures = new MediaStreamTrackProcessor({ track: camera.getVideoTracks()[0], maxBufferSize: 1 }).readable.getReader();
  let began; // when the page's clock and the camera's clock were at 0 together
  for (;;) {
    const { value, done } = await pictures.read();
    if (done) return;
    if (stream !== camera) {
      value.close();
      return;
    }
    began ??= performance.now() - value.timestamp / 1000;
    take(value, began + value.timestamp / 1000);
  }
}

/** The same through the <video>, for browsers that do not give a page the camera's own pictures, such as Firefox. */
function watchVideo(camera) {
  video.requestVideoFrameCallback((now) => {
    if (stream !== camera) return;
    take(new VideoFrame(video), now);
    watchVideo(camera);
  });
}

function take(newest, now) {
  picture?.picture.close();
  picture = { picture: newest, now, arrived: performance.now() };
  track();
}

function setDeadline() {
  deadline = performance.now() + (answered ? ANSWER_LIMIT_MS : FIRST_ANSWER_LIMIT_MS);
}

function track() {
  if (tracking || !picture) return;
  const { arrived, ...next } = picture;
  picture = undefined;
  tracking = true;
  arrivedAt = arrived;
  setDeadline();
  tracker.postMessage(next, [next.picture]);
}

function onTracked({ now, landmarks, picture }, took) {
  watch.frame(performance.now(), landmarks.length > 0, landmarks.some(([wrist]) => wrist.y > 1), took);
  const { events, hands } = fingerKeys.read({
    landmarks,
    video: { width: picture.displayWidth, height: picture.displayHeight },
    stage: { width: stage.clientWidth, height: stage.clientHeight },
    t: now,
  });
  // Sound first: nothing is drawn before every note of this frame has started.
  for (const hand of hands) turn(hand, hands);
  for (const event of events) {
    if (event.type === 'up') lift(event.finger);
    else strike(event);
  }
  const drawn = calm.smooth(hands, now);
  events.forEach((event, i) => show(event, events.slice(i), drawn, now));
  light.draw(drawn, now, reducedMotion.matches, picture);
}

/**
 * A hand is in the white or the raised row. What it left ringing in the other row fades: the rows clash. A hand that has
 * just appeared may be one that went away, so it also ends what `hands` no longer seen left there.
 */
function turn({ place, raised }, hands) {
  if (rows.get(place) === raised) return;
  const appeared = !rows.has(place);
  rows.set(place, raised);
  for (const [note, struck] of ringing) {
    const own = struck.place === place || (appeared && !hands.some((hand) => hand.place === struck.place));
    if (!own || struck.raised === raised) continue;
    synth.release(note, 0, 0.12);
    ringing.delete(note);
  }
}

/** A finger tapped on `key`, or swiped on to it. */
function strike({ finger, place, key, speed, delay = 0 }) {
  const before = held.get(finger), clock = audio.currentTime * 1000;
  // The tracker answers now early, now late, so the keys of a swipe are kept apart by the clock of the sound.
  if (before) delay = Math.max(delay, before.at + KEY_GAP_MS - clock);
  synth.play(key.midi, speed, delay);
  held.set(finger, { note: key.midi, place, raised: key.raised, at: clock + delay });
  ringing.delete(key.midi);
  if (before) letGo(before, delay, true);
}

function lift(finger) {
  const before = held.get(finger);
  held.delete(finger);
  if (before) letGo(before);
}

/** No finger plays this note any more, unless another holds the same one. `swept` says that a swipe went on from it. */
function letGo(struck, delay = 0, swept = false) {
  const { note, place, raised } = struck;
  if ([...held.values()].some((other) => other.note === note)) return;
  if (free.checked && rows.get(place) === raised) {
    ringing.set(note, struck);
    if (swept) synth.release(note, delay, SWEPT_S);
  } else synth.release(note, delay);
}

/** Shows an event, the first of those that are `left` in this frame. */
function show({ type, finger, key, speed, unseen }, left, hands, now) {
  if (type === 'up') return light.lift(finger, now);
  const hand = hands.find(({ tips }) => tips.some((tip) => tip.finger === finger)); // or undefined: a sweep goes on unseen
  const tip = hand?.tips.find((tip) => tip.finger === finger);
  if (type === 'slide') light.slide({ finger, key, tip, unseen, left: left.filter((event) => event.finger === finger).length, now });
  else light.press({ finger, key, tip, size: hand.size, strength: strengthOf(speed), now });
}

function resize() {
  light.resize(stage.clientWidth, stage.clientHeight, Math.min(devicePixelRatio, MAX_DENSITY));
}

function setSensitivity() {
  fingerKeys.threshold = thresholdFor(slider.valueAsNumber);
  $('sensitivity-value').value = slider.value;
}

/** Which piano plays, from the next tap on. */
function setPiano() {
  fingerKeys.piano = free.checked ? 'free' : 'full';
  light.full = !free.checked;
}

startButton.addEventListener('click', start);
slider.addEventListener('input', setSensitivity);
for (const choice of [free, $('full')]) choice.addEventListener('change', setPiano);
addEventListener('resize', resize);
for (const type of ['pointermove', 'pointerdown']) addEventListener(type, wakeControls);
// No frames arrive while the page is hidden; that is not slow tracking.
document.addEventListener('visibilitychange', () => {
  watch.restart(performance.now());
  setDeadline();
  if (document.hidden || !stream) return;
  audio.resume(); // phones pause the sound and let the screen go when the page is left
  keepScreenOn();
});
setSensitivity();
setPiano();
resize();
waitWithHands();
