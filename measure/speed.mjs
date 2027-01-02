// R26: how much drawing slows hand tracking, with the real model on the real graphics card.
//
//   node measure/speed.mjs [clip] [runs] [seconds]     defaults: hand.mjpeg 5 30
//   BROWSER=google-chrome WINDOW=1 node measure/speed.mjs     another browser; a visible window
//
// Runs alternate between drawing on and off. "Off" means that the canvas is not touched and the
// video shows. The camera is a clip, never the real one. Close other programs first. On a laptop, measure on
// battery too: the graphics card is then slower, and only a slow one shows what drawing costs.
import { readFileSync } from 'node:fs';
import { sleep, withPage } from './page.mjs';

const [clip = 'hand.mjpeg', runs = 5, seconds = 30] = process.argv.slice(2);

/** The page's own code, with a switch for the drawing and a note of each tracked frame. */
const CHANGES = {
  '/main.js': [
    ['  light.draw(drawn, now, reducedMotion.matches, picture);', '  (window.tracked ??= []).push({ now, ms, took, hands: hands.length });\n  if (!window.drawingOff) light.draw(drawn, now, reducedMotion.matches, picture);'],
    ['function onTracked({ now, landmarks, picture }, took)', 'function onTracked({ now, landmarks, picture, ms }, took)'],
  ],
  '/tracker.js': [
    ['const { landmarks } =', 'const from = performance.now();\n      const { landmarks } ='],
    ['postMessage({ now, landmarks, picture }', 'postMessage({ now, landmarks, picture, ms: performance.now() - from }'],
  ],
};

const power = () => readFileSync('/sys/class/power_supply/BAT0/status', 'utf8').trim(); // "Discharging" on battery
const middle = (values) => values.sort((a, b) => a - b)[values.length >> 1];

await withPage({ clip, changes: CHANGES }, async (run) => {
  const rates = { on: [], off: [] };
  for (let i = 0; i < runs * 2; i++) {
    const before = power(), drawing = [0, 3].includes(i % 4) ? 'on' : 'off'; // on, off, off, on, ...
    const off = drawing === 'off';
    await run(`drawingOff = ${off}; video.style.visibility = '${off ? 'visible' : ''}'; 0`);
    await sleep(500);
    await run('tracked = []; 0');
    await sleep(seconds * 1000);
    const frames = JSON.parse(await run('JSON.stringify(tracked)'));
    const rate = ((frames.length - 1) * 1000) / (frames.at(-1).now - frames[0].now);
    const found = (100 * frames.filter(({ hands }) => hands).length) / frames.length;
    rates[drawing].push(rate);
    console.log(`drawing ${drawing.padEnd(3)}  ${rate.toFixed(2)} tracked frames per second, ${middle(frames.map(({ took }) => took)).toFixed(1)} ms from arrival to answer, model ${middle(frames.map(({ ms }) => ms)).toFixed(1)} ms, hand found in ${found.toFixed(0)} %, ${before} to ${power()}`);
  }
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  console.log(`${clip}: on ${mean(rates.on).toFixed(2)}, off ${mean(rates.off).toFixed(2)}, lost ${(100 * (1 - mean(rates.on) / mean(rates.off))).toFixed(1)} % (limit 5 %)`);
});
process.exit();
