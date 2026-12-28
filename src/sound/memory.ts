import {RATE} from '../listening/voice.ts';

const PER_MS = RATE / 1000;

/** The last stretch of microphone sound. Its size never changes. */
export class SoundMemory {
  private readonly kept: Int16Array;
  private total = 0;

  constructor(seconds: number) { this.kept = new Int16Array(seconds * RATE); }

  add(samples: Float32Array) {
    for (const sample of samples)
      this.kept[this.total++ % this.kept.length] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
  }

  /** Positions in milliseconds since the first sample. Time before the first sample or not heard yet is left out. */
  read(from: number, until: number): Int16Array {
    const first = Math.max(0, Math.round(from * PER_MS));
    const end = Math.min(this.total, Math.round(until * PER_MS));
    const oldest = Math.max(0, this.total - this.kept.length);
    if (first < oldest) throw new RangeError(`Sound from ${Math.round(from)} ms is gone; the oldest kept is ${Math.ceil(oldest / PER_MS)} ms.`);
    const sound = new Int16Array(Math.max(0, end - first));
    for (let i = 0; i < sound.length; i++) sound[i] = this.kept[(first + i) % this.kept.length]!;
    return sound;
  }
}
