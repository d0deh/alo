import {FRAME, RATE} from '../listening/voice.ts';
import {Resampler} from './resampler.ts';

/** Cuts microphone sound of any rate, in blocks of any size, into frames. */
export class Framer {
  private readonly resampler: Resampler;
  private frame = new Float32Array(FRAME);
  private filled = 0;

  constructor(rate: number) { this.resampler = new Resampler(rate, RATE); }

  hear(block: Float32Array, onFrame: (frame: Float32Array) => void) {
    this.resampler.push(block);
    for (;;) {
      this.filled += this.resampler.pull(this.frame, this.filled);
      if (this.filled < FRAME) return;
      const frame = this.frame;
      this.frame = new Float32Array(FRAME);
      this.filled = 0;
      onFrame(frame);
    }
  }
}
