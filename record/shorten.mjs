// Makes the small form of recordings that the tests replay (test/real-hands.js): of each hand only the points that the
// program reads, in 1e-5 of the picture, and times in 0.1 ms: with coarser ones other notes play. No pictures or sounds.
//
//   node record/shorten.mjs <folder with sessions> [<session>=<name> ...]
//
// The result is a record of somebody's hands. Do not publish it without their consent. Give names that do not say on what
// machine or in which browser it was made.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { POINTS } from '../test/real-hands.js';

const [folder, ...sessions] = process.argv.slice(2), to = new URL('../test/real-hands/', import.meta.url);
mkdirSync(to, { recursive: true });
for (const [session, name] of sessions.map((pair) => pair.split('='))) {
  const steps = readFileSync(`${folder}/${session}.jsonl`, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    .filter(({ exposure }) => !exposure) // pictures that were darkened on purpose
    .map(({ name, piano, stage, go, frames }) => ({
      name, piano, stage, go,
      frames: frames.map(({ t, hands }) => [Math.round(10 * t), ...hands.map((hand) => POINTS.flatMap((i) => [hand[i].x, hand[i].y].map((v) => Math.round(1e5 * v))))]),
    }));
  writeFileSync(new URL(`${name}.json.gz`, to), gzipSync(JSON.stringify(steps), { level: 9 }));
}
