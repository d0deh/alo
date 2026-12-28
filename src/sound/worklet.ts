import {Framer} from './framer.ts';
import {PlaybackLine} from './line.ts';

export type ToWorklet = {turn: number; samples?: Int16Array; rate?: number} | 'stop';
/** Times are on the audio context's clock, in seconds. */
export type FromWorklet =
  /** `end` is when the frame ended; `spoken` is when the last speech so far left for the loudspeaker. */
  | {frame: Float32Array; end: number; spoken: number}
  | {played: number; at: number};

declare const currentTime: number;
declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

/** Microphone and playback in one place, so both share a clock. */
class SoundProcessor extends AudioWorkletProcessor {
  private readonly framer = new Framer(sampleRate);
  private readonly line = new PlaybackLine(sampleRate, (turn, offset) => this.tell({played: turn, at: currentTime + offset / sampleRate}));
  private spoken = -Infinity;

  constructor() {
    super();
    this.port.onmessage = ({data}: MessageEvent<ToWorklet>) => {
      if (data === 'stop') return this.line.clear();
      const {turn, samples, rate} = data;
      if (samples && rate) this.line.add(turn, samples, rate);
      else this.line.end(turn);
    };
  }

  process([microphone]: Float32Array[][], [speaker]: Float32Array[][]) {
    const said = this.line.fill(speaker![0]!);
    if (said) this.spoken = currentTime + said / sampleRate;
    const block = microphone?.[0];
    if (block) this.framer.hear(block, frame =>
      this.tell({frame, end: currentTime + block.length / sampleRate, spoken: this.spoken}, [frame.buffer]));
    return true;
  }

  private tell(message: FromWorklet, transfer: Transferable[] = []) { this.port.postMessage(message, transfer); }
}

registerProcessor('alo-sound', SoundProcessor);
