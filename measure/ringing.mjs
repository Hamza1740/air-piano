// R31, ringing: what is left of a glissando in free play one second after it, rendered offline with the page's own piano
// and recordings. It hears what main.js does: a key that the sweep leaves is released over SWEPT_S, and the last rings on.
//
//   node measure/ringing.mjs
import { readFileSync } from 'node:fs';
import { sleep, withPage } from './page.mjs';

const SWEPT_S = Number(readFileSync(new URL('../main.js', import.meta.url), 'utf8').match(/const SWEPT_S = ([\d.]+)/)[1]);

/** Runs in the page. Levels in dB. */
async function listen(SWEPT_S) {
  const { Synth } = await import('/synth.js'), { NOTES, PIANOS, frequencyOf } = await import('/keyboard.js');
  const RATE = 48_000, TOUCH = 6.5, row = PIANOS.free.white;
  /** The sound of `notes`, {midi, at, left}, each from `at` until it is `left`, in s, if it is. */
  const render = async (notes, seconds) => {
    const context = new OfflineAudioContext(2, seconds * RATE, RATE), synth = await Synth.prepare(context, NOTES, frequencyOf);
    await synth.loadRecordings('/samples');
    for (const at of new Set(notes.flatMap(({ at, left }) => (left ? [at, left] : [at])))) {
      context.suspend(at).then(() => {
        for (const note of notes) if (note.at === at) synth.play(note.midi, TOUCH);
        for (const note of notes) if (note.left === at) synth.release(note.midi, 0, SWEPT_S);
        context.resume();
      });
    }
    const sound = await context.startRendering();
    return (from) => {
      let sum = 0;
      for (const channel of [0, 1]) for (const v of sound.getChannelData(channel).subarray(from * RATE, (from + 0.1) * RATE)) sum += v * v;
      return 10 * Math.log10(sum / (0.2 * RATE) + 1e-20);
    };
  };
  const results = [];
  for (const rate of [20, 40]) {
    for (const [name, keys] of [['up', row], ['down', row.toReversed()], ['there and back', [...row, ...row.slice(0, -1).reverse()]]]) {
      const quantum = (s) => Math.round((s * RATE) / 128) * 128 / RATE; // a context can only stop there
      const times = keys.map((_, i) => quantum(0.1 + i / rate)), end = times.at(-1) + 0.1;
      const notes = keys.map((midi, i) => ({ midi, at: times[i], left: times[i + 1] }));
      const all = await render(notes, end + 1.3), others = await render(notes.slice(0, -1), end + 1.3), tap = await render(notes.slice(-1), end + 1.3);
      results.push({ name: `${name}, ${rate} keys a second`, others: others(end + 1) - all(end - 0.1), last: all(end + 1) - tap(end + 1) });
    }
  }
  return results;
}

await withPage({ clip: 'hand.mjpeg' }, async (run) => {
  await run(`(${listen})(${SWEPT_S}).then((results) => { window.heard = results; }, (error) => { window.heard = String(error.stack); }); 0`);
  let heard;
  while (!(heard = await run('window.heard'))) await sleep(500);
  if (typeof heard === 'string') throw new Error(heard);
  for (const { name, others, last } of heard) {
    console.log(`${name.padEnd(36)} 1 s later: all keys but the last ${others.toFixed(1)} dB (limit -30), the last against a single tap ${last > 0 ? '+' : ''}${last.toFixed(1)} dB (limit 1)`);
  }
});
process.exit();
