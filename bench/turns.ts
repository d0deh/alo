/** Scores turn-taking rules on what hear.ts saved. Usage: node bench/turns.ts <clips-dir>... */
import {readFileSync} from 'node:fs';
import type {Heard} from './hear.ts';
import {FRAME_MS} from '../src/listening/voice.ts';
import {paces, TurnListener, type Pace} from '../src/listening/turn.ts';

type Rule = {name: string; ends: (h: Heard) => number[]};
/** Ends a turn after `ms` below a loudness or voice threshold. */
const timer = (name: string, pick: (h: Heard) => number[], on: number, ms: number): Rule => ({name, ends: h => {
  const out: number[] = []; let quiet = 0, talking = false;
  pick(h).forEach((v, f) => { if (v >= on) { talking = true; quiet = 0; } else if (talking && ++quiet * FRAME_MS >= ms) { out.push(f); talking = false; } });
  return out;
}});
const ours = (pace: Pace): Rule => ({name: `ours, ${pace}`, ends: h => {
  const turn = new TurnListener(paces[pace]);
  return h.voice.flatMap((p, f) => turn.frame(p, f * FRAME_MS)?.type === 'finished' ? [f] : []);
}});

const heard = process.argv.slice(2).flatMap(dir => JSON.parse(readFileSync(`${dir}/heard.json`, 'utf8')) as Heard[]);
const at = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))] ?? NaN;
const minutes = heard.reduce((sum, h) => sum + h.soundEnd * FRAME_MS, 0) / 60000;
console.log(`${heard.length} clips, ${minutes.toFixed(1)} minutes`);
for (const {name, ends} of [timer('old app: loudness, 600 ms', h => h.level, .014, 600),
  ...[1000, 1200, 1500, 2000].map(ms => timer(`voice, ${ms} ms`, h => h.voice, .5, ms)), ours('quick'), ours('normal'), ours('patient')]) {
  let cuts = 0, clips = 0, never = 0; const waits: number[] = [];
  for (const h of heard) {
    const all = ends(h), early = all.filter(f => f < h.soundEnd).length, last = all.find(f => f >= h.soundEnd);
    cuts += early; if (early) clips++;
    if (last === undefined) never++; else waits.push((last - h.soundEnd) * FRAME_MS);
  }
  console.log(name.padEnd(28), `early ends ${String(cuts).padStart(3)} in ${String(clips).padStart(3)} clips (${(cuts / minutes).toFixed(2)}/min)`, `wait median ${Math.round(at(waits, .5))} p90 ${Math.round(at(waits, .9))} ms`, never ? `never ended ${never}` : '');
}
