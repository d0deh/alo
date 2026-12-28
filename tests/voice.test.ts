import {readFileSync} from 'node:fs';
import {expect, it} from 'vitest';
import {FRAME, VoiceModel} from '../src/listening/voice.ts';

const bytes = readFileSync('public/models/silero_vad_16k.safetensors');
const model = () => new VoiceModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer);
/** A buzz at 120 Hz shaped like a vowel, chopped into syllables. */
const buzz = Float32Array.from({length: FRAME * 60}, (_, i) => {
  const t = i / 16000; let v = 0;
  for (let h = 1; h < 30; h++) v += Math.sin(2 * Math.PI * 120 * h * t) * Math.exp(-(((h * 120 - 700) / 400) ** 2));
  return .08 * v * Math.max(0, Math.sin(2 * Math.PI * 4 * t));
});
const run = (m: VoiceModel, sound: Float32Array) => Array.from({length: sound.length / FRAME}, (_, i) => m.hear(sound.subarray(i * FRAME, (i + 1) * FRAME)));

it('hears nothing in silence and something in a voice-like sound', () => {
  expect(Math.max(...run(model(), new Float32Array(FRAME * 30)))).toBeLessThan(.2);
  expect(Math.max(...run(model(), buzz))).toBeGreaterThan(.5);
});
it('forgets everything on reset', () => {
  const m = model(), first = run(m, buzz);
  m.reset();
  expect(run(m, buzz)).toEqual(first);
});
