import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTES, PIANOS, frequencyOf, toStage } from '../keyboard.js';

test('44 notes sound in free play, from G2 to A#6, and 38 in the full piano, from C3 to C#6', () => {
  for (const [name, count, low, high] of [['free', 44, 43, 94], ['full', 38, 48, 85]]) {
    const notes = new Set([...PIANOS[name].white, ...PIANOS[name].raised]);
    assert.deepEqual([notes.size, Math.min(...notes), Math.max(...notes)], [count, low, high]);
    assert.ok([...notes].every((midi) => NOTES.includes(midi)));
  }
  assert.equal(frequencyOf(69), 440);
});

test('landmarks map to the mirrored, cropped video', () => {
  const video = { width: 1280, height: 720 };
  assert.deepEqual(toStage({ x: 0, y: 0 }, video, { width: 640, height: 360 }), { x: 640, y: 0 });
  // Square stage: the video is 1280 wide behind a 720 stage, so 280 is cropped from each side.
  assert.deepEqual(toStage({ x: 280 / 1280, y: 1 }, video, { width: 720, height: 720 }), { x: 720, y: 720 });
  // Wide stage: top and bottom are cropped instead.
  assert.deepEqual(toStage({ x: 1, y: 0.5 }, video, { width: 1280, height: 360 }), { x: 0, y: 180 });
});
