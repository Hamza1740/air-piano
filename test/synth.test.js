import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { NOTES } from '../keyboard.js';
import { renderNote } from '../synth.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('a note starts and ends at silence, fades, and never exceeds full scale', () => {
  for (const frequency of [261.6, 1046.5]) {
    const note = renderNote(frequency, 48000);
    const peak = (from, to) => note.slice(from, to).reduce((max, s) => Math.max(max, Math.abs(s)), 0);
    assert.equal(note[0], 0);
    assert.equal(Math.abs(note.at(-1)), 0);
    assert.ok(peak(0, note.length) <= 1);
    assert.ok(peak(0, 4800) > 0.9);
    assert.ok(peak(96000, 100800) < 0.2);
  }
});

test('R25 the recordings are complete, small, close to every note, and credited', () => {
  const folder = new URL('../samples/', import.meta.url), files = readdirSync(folder).filter((file) => file.endsWith('.ogg'));
  assert.ok(files.reduce((sum, file) => sum + statSync(new URL(file, folder)).size, 0) <= 4e6);
  const recorded = files.filter((file) => file.endsWith('-soft.ogg')).map((file) => parseInt(file));
  assert.deepEqual(files.sort(), recorded.flatMap((note) => [`${note}-soft.ogg`, `${note}-hard.ogg`]).sort());
  for (const note of NOTES) assert.ok(recorded.some((other) => Math.abs(other - note) <= 1), `${note}`);
  const credit = 'Piano: Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0, shortened and compressed.';
  assert.ok(read('index.html').replace(/<[^>]*>/g, '').includes(credit));
  assert.ok(read('samples/CREDITS.txt').startsWith(credit));
});
