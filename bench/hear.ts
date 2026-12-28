/**
 * Runs the voice model over a folder of clips once and saves what it heard,
 * so turn-taking rules can be compared in seconds. Usage: node bench/hear.ts <clips-dir>
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {FRAME, FRAME_MS, VoiceModel} from '../src/listening/voice.ts';

const TAIL = 4 * 16000;
export type Heard = {id: string; voice: number[]; level: number[]; soundEnd: number};

const dir = process.argv[2]!;
const weights = readFileSync('public/models/silero_vad_16k.safetensors'), file = weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.length) as ArrayBuffer;
const clips: {id: string}[] = JSON.parse(readFileSync(`${dir}/clips.json`, 'utf8'));
const heard: Heard[] = [];
for (const {id} of clips) {
  const bytes = readFileSync(`${dir}/${id}.pcm`), pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length >> 1);
  const sound = new Float32Array(pcm.length + TAIL);
  for (let i = 0; i < pcm.length; i++) sound[i] = pcm[i]! / 32768;
  // Quiet room after the last word, so the end can be timed.
  for (let i = pcm.length; i < sound.length; i++) sound[i] = (Math.random() - .5) * 2e-4;
  const model = new VoiceModel(file), voice: number[] = [], level: number[] = [];
  let soundEnd = 0;
  for (let at = 0, f = 0; at + FRAME <= sound.length; at += FRAME, f++) {
    const frame = sound.subarray(at, at + FRAME), p = model.hear(frame);
    voice.push(+p.toFixed(3));
    level.push(+Math.sqrt(frame.reduce((sum, v) => sum + v * v, 0) / FRAME).toPrecision(3));
    if (p >= .5) soundEnd = f;
  }
  heard.push({id, voice, level, soundEnd});
}
writeFileSync(`${dir}/heard.json`, JSON.stringify(heard));
const pauses = heard.flatMap(h => { const out: number[] = []; let q = 0, s = false; h.voice.forEach((p, f) => { if (p >= .5) { if (s && q * FRAME_MS >= 200) out.push(q * FRAME_MS); q = 0; s = true; } else if (f <= h.soundEnd) q++; }); return out; }).sort((a, b) => a - b);
const over = (ms: number) => pauses.filter(p => p >= ms).length;
console.log(dir, 'clips', heard.length, 'pauses >=0.2s', pauses.length, '| >=0.6s', over(600), '| >=1s', over(1000), '| >=1.5s', over(1500), '| >=2s', over(2000), '| >=3s', over(3000), '| longest', ((pauses.at(-1) ?? 0) / 1000).toFixed(1));
