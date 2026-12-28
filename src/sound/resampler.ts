/** Input samples on each side of an output sample, counted at the lower of the two rates. */
const REACH = 32;
/** Share of the lower rate's range that is kept. The rest is the slope of the filter. */
const KEPT = 0.91;

type Filter = {step: number; phases: number; half: number; weights: Float32Array};
const filters = new Map<string, Filter>();

const divisor = (a: number, b: number): number => b ? divisor(b, a % b) : a;

function filterFor(from: number, to: number): Filter {
  const name = `${from}:${to}`;
  const known = filters.get(name);
  if (known) return known;
  const shared = divisor(from, to), step = from / shared, phases = to / shared;
  const cutoff = from === to ? 1 : KEPT * Math.min(1, to / from);
  const half = Math.ceil(REACH * Math.max(1, from / to)), taps = 2 * half;
  const weights = new Float32Array(phases * taps);
  for (let phase = 0; phase < phases; phase++) {
    const row = weights.subarray(phase * taps, (phase + 1) * taps);
    let sum = 0;
    for (let tap = 0; tap < taps; tap++) {
      const x = tap - half + 1 - phase / phases, turn = Math.PI * x / half;
      const wave = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
      row[tap] = wave * (0.42 + 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn));
      sum += row[tap]!;
    }
    // Every phase passes a steady level equally; otherwise the difference is heard as a faint whistle.
    for (let tap = 0; tap < taps; tap++) row[tap]! /= sum;
  }
  const filter = {step, phases, half, weights};
  filters.set(name, filter);
  return filter;
}

/** Changes the rate of one continuous sound given in pieces of any size. The pieces leave no trace in the result. */
export class Resampler {
  private readonly filter: Filter;
  private buffer: Float32Array;
  private filled: number;
  /** Where in `buffer` the next output sample falls, and how many `phases` past that. */
  private at: number;
  private phase = 0;
  private given = 0;
  private taken = 0;
  private total = Infinity;

  constructor(from: number, to: number) {
    this.filter = filterFor(from, to);
    // Quiet before the first sample, so output starts exactly with it.
    this.at = this.filled = this.filter.half - 1;
    this.buffer = new Float32Array(4 * this.filter.half + 4096);
  }

  /** `scale` turns 16-bit samples into -1 to 1. */
  push(samples: ArrayLike<number>, scale = 1) {
    this.given += samples.length;
    this.append(samples, scale);
  }

  /** Fills `out` from `start` with what is ready, and says how many samples that was. */
  pull(out: Float32Array, start = 0): number {
    const {step, phases, half, weights} = this.filter, taps = 2 * half;
    let made = 0;
    while (start + made < out.length && this.at + half < this.filled && this.taken < this.total) {
      const first = this.at - half + 1, row = this.phase * taps;
      let sum = 0;
      for (let tap = 0; tap < taps; tap++) sum += this.buffer[first + tap]! * weights[row + tap]!;
      out[start + made++] = sum;
      this.taken++;
      this.phase += step;
      this.at += Math.floor(this.phase / phases);
      this.phase %= phases;
    }
    return made;
  }

  /** No more input: the last samples become ready. False if that was already said. */
  finish(): boolean {
    if (this.total !== Infinity) return false;
    this.total = Math.ceil(this.given * this.filter.phases / this.filter.step);
    this.append(new Float32Array(this.filter.half), 1);
    return true;
  }

  private append(samples: ArrayLike<number>, scale: number) {
    const used = Math.min(this.at - this.filter.half + 1, this.filled);
    this.buffer.copyWithin(0, used, this.filled);
    this.at -= used; this.filled -= used;
    if (this.filled + samples.length > this.buffer.length) {
      const larger = new Float32Array(2 * (this.filled + samples.length));
      larger.set(this.buffer.subarray(0, this.filled));
      this.buffer = larger;
    }
    for (let i = 0; i < samples.length; i++) this.buffer[this.filled++] = samples[i]! * scale;
  }
}
