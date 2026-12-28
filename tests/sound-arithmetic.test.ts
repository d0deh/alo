import {describe, expect, it} from 'vitest';
import {FRAME, FRAME_MS, RATE} from '../src/listening/voice.ts';
import {Framer} from '../src/sound/framer.ts';
import {PlaybackLine} from '../src/sound/line.ts';
import {SoundMemory} from '../src/sound/memory.ts';
import {Resampler} from '../src/sound/resampler.ts';

const tone = (hz: number, rate: number, seconds: number, level = 0.5) =>
  Float32Array.from({length: Math.round(rate * seconds)}, (_, i) => level * Math.sin(2 * Math.PI * hz * i / rate));
const tone16 = (hz: number, rate: number, seconds: number) => Int16Array.from(tone(hz, rate, seconds), x => Math.round(x * 32767));
const loudness = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const decibels = (x: number) => 20 * Math.log10(x);
/** Largest distance from the ideal tone, away from the two ends. */
const worst = (x: Float32Array, hz: number, rate: number, skip = 200) => {
  const ideal = tone(hz, rate, x.length / rate);
  let most = 0;
  for (let i = skip; i < x.length - skip; i++) most = Math.max(most, Math.abs(x[i]! - ideal[i]!));
  return most;
};
const irregular = [1, 128, 7, 441, 0, 1000, 33, 256, 5000];
function* pieces<T extends Float32Array | Int16Array>(x: T): Generator<T> {
  for (let i = 0, n = 0; i < x.length; n++) { const size = irregular[n % irregular.length]!; yield x.subarray(i, i + size) as T; i += size; }
}
const convert = (x: Float32Array, from: number, to: number, cut = true) => {
  const resampler = new Resampler(from, to), out = new Float32Array(Math.ceil(x.length * to / from) + 10);
  let made = 0;
  for (const piece of cut ? pieces(x) : [x]) { resampler.push(piece); made += resampler.pull(out, made); }
  resampler.finish();
  made += resampler.pull(out, made);
  return out.slice(0, made);
};
const listen = (rate: number, blocks: Iterable<Float32Array>) => {
  const framer = new Framer(rate), frames: Float32Array[] = [];
  for (const block of blocks) framer.hear(block, frame => frames.push(frame));
  return frames;
};
const join = (frames: Float32Array[]) => Float32Array.from(frames.flatMap(f => [...f]));

describe('resampling', () => {
  for (const [from, to] of [[44100, 16000], [48000, 16000], [24000, 44100], [24000, 48000], [16000, 48000], [24000, 24000]] as const)
    it(`keeps a tone whole from ${from} to ${to}, whatever the piece sizes`, () => {
      const x = tone(1000, from, 1), cut = convert(x, from, to);
      expect(cut).toEqual(convert(x, from, to, false));
      expect(cut).toHaveLength(to);
      expect(worst(cut, 1000, to)).toBeLessThan(0.001);
    });
  for (const from of [44100, 48000])
    it(`removes what 16 kHz cannot hold, from ${from}`, () => {
      for (const hz of [8200, 9000, 12000, 15000, 20000]) {
        const left = convert(tone(hz, from, 0.5), from, RATE).slice(200, -200);
        expect(decibels(loudness(left) / loudness(tone(hz, from, 0.5)))).toBeLessThan(-60);
      }
      const speech = convert(tone(6000, from, 0.5), from, RATE).slice(200, -200);
      expect(Math.abs(decibels(loudness(speech) / loudness(tone(6000, from, 0.5))))).toBeLessThan(0.1);
    });
});

describe('frames', () => {
  for (const rate of [44100, 48000, 16000])
    it(`cuts ${rate} Hz sound of irregular blocks into one unbroken tone`, () => {
      const frames = listen(rate, pieces(tone(440, rate, 2)));
      expect(frames.every(f => f.length === FRAME)).toBe(true);
      expect(frames).toHaveLength(62);
      expect(worst(join(frames), 440, RATE)).toBeLessThan(0.001);
    });
  it('stays the same size over 30 minutes, and in time', () => {
    const framer = new Framer(44100), memory = new SoundMemory(180), block = tone(441, 44100, 0.1);
    let frames = 0;
    const sizes = () => [(framer as unknown as {resampler: {buffer: Float32Array}}).resampler.buffer.length, (memory as unknown as {kept: Int16Array}).kept.length];
    const hear = () => framer.hear(block, frame => { frames++; memory.add(frame); });
    hear();
    const before = sizes();
    for (let i = 1; i < 30 * 60 * 10; i++) hear();
    expect(sizes()).toEqual(before);
    expect(frames).toBe(Math.floor((30 * 60 * RATE - 32) / FRAME));
    expect(memory.read(frames * FRAME_MS - 1000, frames * FRAME_MS)).toHaveLength(RATE);
  }, 60_000);
});

describe('memory', () => {
  const filled = (seconds: number, frames: number) => {
    const memory = new SoundMemory(seconds);
    for (let i = 0; i < frames; i++) memory.add(new Float32Array(FRAME).fill(i / 1000));
    return memory;
  };
  it('gives back sound across the place where it wraps', () => {
    const sound = filled(1, 100).read(90 * FRAME_MS, 92 * FRAME_MS);
    expect(sound).toHaveLength(2 * FRAME);
    expect([sound[0], sound[FRAME - 1], sound[FRAME]]).toEqual([2949, 2949, 2982]);
  });
  it('says so when the sound is gone', () => {
    const memory = filled(1, 100);
    expect(() => memory.read(2199, 2300)).toThrow('Sound from 2199 ms is gone; the oldest kept is 2200 ms.');
    expect(memory.read(2200, 3200)).toHaveLength(RATE);
  });
  it('leaves out time before the start and after now', () => {
    expect(filled(1, 2).read(-300, 9999)).toHaveLength(2 * FRAME);
  });
  it('does not wrap sound that is too loud', () => {
    const memory = new SoundMemory(1);
    memory.add(Float32Array.of(1.5, -1.5));
    expect([...memory.read(0, 1)]).toEqual([32767, -32767]);
  });
});

describe('playback line', () => {
  const player = (rate: number) => {
    const played: {turn: number; at: number}[] = [], blocks: Float32Array[] = [], spoken: number[] = [];
    const line = new PlaybackLine(rate, (turn, offset) => played.push({turn, at: blocks.length * 128 + offset}));
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * rate / 128; i++) { const block = new Float32Array(128); spoken.push(line.fill(block)); blocks.push(block); }
    };
    return {line, run, played, spoken, sound: () => join(blocks), now: () => blocks.length * 128};
  };
  for (const rate of [44100, 48000]) {
    const lead = 0.12 * rate;
    it(`joins pieces of a turn exactly at ${rate}, at once when there is plenty`, () => {
      const p = player(rate), x = tone16(500, 24000, 1);
      for (const piece of pieces(x)) p.line.add(1, piece, 24000);
      p.line.end(1);
      p.run(1.5);
      const whole = player(rate);
      whole.line.add(1, x, 24000); whole.line.end(1); whole.run(1.5);
      expect(p.sound()).toEqual(whole.sound());
      expect(worst(p.sound().slice(0, rate), 500, rate)).toBeLessThan(0.001);
      expect(p.played).toEqual([{turn: 1, at: rate}]);
    });
    it(`starts 120 ms ahead and sounds the same when pieces arrive while playing at ${rate}`, () => {
      const p = player(rate), x = tone16(500, 24000, 1);
      for (let i = 0; i < 10; i++) { p.line.add(1, x.subarray(i * 2400, (i + 1) * 2400), 24000); p.run(0.09); }
      p.line.end(1); p.run(1);
      expect(worst(p.sound().slice(lead, lead + rate), 500, rate)).toBeLessThan(0.001);
    });
  }
  it('restarts 120 ms ahead after running dry, and loses nothing', () => {
    const p = player(48000), x = tone16(500, 24000, 0.4);
    p.line.add(1, x.subarray(0, 4800), 24000); p.run(1);
    expect(p.played).toEqual([]);
    const again = p.now();
    p.line.add(1, x.subarray(4800), 24000); p.line.end(1); p.run(1);
    const sound = p.sound();
    const kept = Float32Array.from([...sound.slice(5760, 5760 + 9600 - 64), ...sound.slice(again + 5760, again + 5760 + 9600 + 64)]);
    expect(sound.slice(again, again + 5760).every(v => v === 0)).toBe(true);
    expect(worst(kept, 500, 48000)).toBeLessThan(0.001);
    expect(p.played).toEqual([{turn: 1, at: again + 5760 + 9600 + 64}]);
  });
  it('keeps everything sent in one burst', () => {
    const p = player(48000);
    for (let i = 0; i < 600; i++) p.line.add(1, tone16(500, 24000, 0.1), 24000);
    p.line.end(1); p.run(61);
    expect(p.played).toEqual([{turn: 1, at: 60 * 48000}]);
  });
  it('plays turns in order, across a change of rate, and reports an empty one', () => {
    const p = player(48000);
    p.line.add(1, tone16(500, 24000, 0.1), 24000);
    p.line.add(2, tone16(500, 16000, 0.1), 16000); p.line.end(2);
    p.line.add(1, tone16(500, 16000, 0.1), 16000); p.line.end(1);
    p.line.end(3); p.run(1);
    expect(p.played).toEqual([{turn: 1, at: 5760 + 9600}, {turn: 2, at: 5760 + 14400}, {turn: 3, at: 5760 + 14400}]);
  });
  it('says where speech ends in a block, and nothing when quiet', () => {
    const p = player(48000);
    p.line.add(1, tone16(500, 24000, 0.1), 24000); p.line.end(1); p.run(0.5);
    expect([44, 45, 82, 83].map(block => p.spoken[block])).toEqual([0, 128, 64, 0]);
  });
});
