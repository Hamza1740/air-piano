import { thresholdFor } from './taps.js';
import { FingerKeys, NOTES, frequencyOf } from './keyboard.js';
import { Synth, strengthOf } from './synth.js';
import { Calm, Light, waitingHands } from './light.js';
import { TrackingWatch } from './watch.js';

const addressOf = (file) => new URL(file, import.meta.url).href;
const LOAD_LIMIT_MS = 30_000;
const CONTROLS_MS = 3000; // the controls fade this long after the start or the last mouse movement
const SLOW_OUTPUT_MS = 100; // headphones without a cable take longer than this
const NOTICE_MS = 6000;
const $ = (id) => document.getElementById(id);
const stage = $('stage'), video = $('video'), light = new Light($('overlay'), document.createElement('canvas'));
const panel = $('panel'), message = $('message'), startButton = $('start'), slider = $('sensitivity');
const trouble = $('trouble'), free = $('free');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)'); // may change while the page is open
const fingerKeys = new FingerKeys(), calm = new Calm();
const watch = new TrackingWatch();
// What plays: {note, place, raised}, with the place and the row of the hand that struck it.
const held = new Map(); // by finger
const ringing = new Map(); // by note: in free play a note rings on after the lift, as with the pedal down
const rows = new Map(); // place of a hand -> whether it is raised
let audio, synth, tracker, stream;
let waiting = 0;
let picture; // the newest camera picture that the tracker has not seen: {picture, now}
let tracking = false; // whether the tracker is busy with an earlier one
let watchTimer, controlsTimer;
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
    throw new UserError('The browser only allows the camera on a secure page. Open this page through http://localhost.');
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
      const failed = () => reject(new UserError('The hand tracking model could not load. Check that the local server is still running, then try again.'));
      timer = setTimeout(() => reject(new UserError('Loading hand tracking took too long, so the camera was turned off. Check that the local server is still running, then try again.')), LOAD_LIMIT_MS);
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
  worker.onmessage = ({ data }) => {
    tracking = false;
    if (data.failed) {
      worker.terminate();
      tracker = undefined;
      stop('Hand tracking stopped working. Try again.');
      return;
    }
    try {
      if (stream) {
        track(); // before the drawing, so that the model never waits for it
        onTracked(data);
      }
    } finally {
      data.picture.close(); // the camera stops when its pictures do not come back
    }
  };
  return worker;
}

async function start() {
  startButton.disabled = true;
  let opened;
  try {
    audio ??= new AudioContext({ latencyHint: 'interactive' });
    audio.resume();
    say('Waiting for the camera…');
    await openCamera();
    opened = stream;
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
    watch.start(performance.now());
    watchTimer = setInterval(showTrouble, 250);
    watchCamera(stream);
    setTimeout(checkOutput, 1000);
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    if (opened && stream !== opened) return; // this start was already stopped, and may have been retried
    stop(error instanceof UserError ? error.message : 'Something went wrong while starting. Try again.');
  }
}

function stop(reason) {
  picture?.picture.close();
  picture = undefined;
  clearInterval(watchTimer);
  trouble.textContent = '';
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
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
  const { noHand, slow, low } = watch.problems(performance.now());
  const text = [
    noHand && 'No hand seen. Show your whole hand, palm included. If it is close to the camera, move back.',
    slow && 'Tracking is too slow to play reliably. Add more light, close other programs, or turn on graphics acceleration in the browser settings.',
    low && 'Your wrists are below the picture. Raise your hands, or tilt the screen back.',
    notice,
  ].filter(Boolean).join(' ');
  if (trouble.textContent !== text) trouble.textContent = text;
}

/** Says once if the speakers or headphones make the sound late. */
function checkOutput() {
  if (!((audio.outputLatency || 0) * 1000 > SLOW_OUTPUT_MS)) return;
  notice = 'Your headphones or speakers make the sound late. Use the laptop\u2019s speakers, or headphones with a cable.';
  setTimeout(() => { notice = ''; }, NOTICE_MS);
}

/**
 * Keeps the newest camera picture for the tracker. The pictures come straight from the camera: a <video> element
 * passes them on only when the screen is painted, which is 13 ms later on average.
 */
async function watchCamera(camera) {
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
    picture?.picture.close();
    picture = { picture: value, now: began + value.timestamp / 1000 };
    track();
  }
}

function track() {
  if (tracking || !picture) return;
  const next = picture;
  picture = undefined;
  tracking = true;
  tracker.postMessage(next, [next.picture]);
}

function onTracked({ now, landmarks, picture }) {
  watch.frame(performance.now(), landmarks.length > 0, landmarks.some(([wrist]) => wrist.y > 1));
  const { events, hands } = fingerKeys.read({
    landmarks,
    video: { width: picture.displayWidth, height: picture.displayHeight },
    stage: { width: stage.clientWidth, height: stage.clientHeight },
    t: now,
  });
  // Sound first: nothing is drawn before every note of this frame has started.
  for (const { place, raised } of hands) turn(place, raised);
  for (const event of events) {
    if (event.type === 'up') lift(event.finger);
    else strike(event);
  }
  const drawn = calm.smooth(hands, now);
  for (const event of events) show(event, drawn, now);
  light.draw(drawn, now, reducedMotion.matches, picture);
}

/** The hand at `place` is in the white or the raised row. What it left ringing in the other row fades: the rows clash. */
function turn(place, raised) {
  if (rows.get(place) === raised) return;
  rows.set(place, raised);
  for (const [note, struck] of ringing) {
    if (struck.place !== place || struck.raised === raised) continue;
    synth.release(note, 0, 0.12);
    ringing.delete(note);
  }
}

/** A finger tapped on `key`, or swiped on to it. */
function strike({ finger, place, key, speed, delay }) {
  const before = held.get(finger);
  synth.play(key.midi, speed, delay);
  held.set(finger, { note: key.midi, place, raised: key.raised });
  ringing.delete(key.midi);
  if (before) letGo(before, delay);
}

function lift(finger) {
  const before = held.get(finger);
  held.delete(finger);
  if (before) letGo(before);
}

/** No finger plays this note any more, unless another holds the same one. */
function letGo(struck, delay) {
  const { note, place, raised } = struck;
  if ([...held.values()].some((other) => other.note === note)) return;
  if (free.checked && rows.get(place) === raised) ringing.set(note, struck);
  else synth.release(note, delay);
}

function show({ type, finger, key, speed }, hands, now) {
  if (type === 'up') return light.lift(finger, now);
  const hand = hands.find(({ tips }) => tips.some((tip) => tip.finger === finger));
  const tip = hand.tips.find((tip) => tip.finger === finger);
  if (type === 'slide') light.slide({ finger, key, tip, now });
  else light.press({ finger, key, tip, size: hand.size, strength: strengthOf(speed), now });
}

function resize() {
  light.resize(stage.clientWidth, stage.clientHeight, devicePixelRatio);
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
addEventListener('pointermove', wakeControls);
// No frames arrive while the page is hidden; that is not slow tracking.
document.addEventListener('visibilitychange', () => watch.restart(performance.now()));
setSensitivity();
setPiano();
resize();
waitWithHands();
