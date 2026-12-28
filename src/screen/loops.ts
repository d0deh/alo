import type {Side} from '../app/contract.ts';

/**
 * One loop of the cord. `side` is -1 above the line (far) to 1 below it (near). `mid` is 0 when the
 * loop stands on the line and 1 when the line runs through its middle.
 */
export type Loop = {key: string; x: number; r: number; side: number; mid: number; /** How fast `r` is changing, each second. */ v?: number};
/** One beat of a voice, about a syllable long, as tall as it was loud. */
export type Beat = {id: number; height: number};
export type Edge = 'left' | 'right';

export type Scene = {
  width: number;
  shape: 'phone' | 'flat' | 'desk' | 'wide';
  /** The edge where each reader's lines begin, as seen on the screen. */
  start: Record<Side, Edge>;
  /** The largest loop that fits on each side without touching the words. */
  tall: Record<Side, number>;
  talking: Side | 'unknown' | null;
  coming: Side | null;
  /** Milliseconds since the translation set off. */
  comingFor: number;
  speaking: {side: Side; progress: number; words: number} | null;
  /** Width of the few words standing beside the cord, at the end of that reader's line. */
  label?: number;
  beats: readonly Beat[];
  level: number;
};

const SIZES = {
  phone: {rest: 46, word: 24, coil: 36, kept: 20, recent: 5, tight: 14, pitch: 28, coilPitch: 18, wound: 10, pad: 34},
  flat: {rest: 24, word: 17, coil: 24, kept: 13, recent: 8, tight: 11, pitch: 36, coilPitch: 15, wound: 10, pad: 40},
  desk: {rest: 44, word: 26, coil: 40, kept: 22, recent: 9, tight: 17, pitch: 48, coilPitch: 24, wound: 10, pad: 64},
  wide: {rest: 62, word: 34, coil: 54, kept: 29, recent: 9, tight: 20, pitch: 60, coilPitch: 29, wound: 10, pad: 74},
};
/** The cord is springy: a loop overshoots a little and settles, in about a quarter of a second. */
const STIFF = 520, DRAG = 27;
/** The word being heard stands out from those still to come. */
const HEARD_NOW = 1.45;
const BEAT_MS = 190, QUIET = 0.04, MOST_BEATS = 24;
const sign = (side: Side) => side === 'far' ? -1 : 1;
const letter = (side: Side) => side === 'far' ? 'u' : 'd';

/** Turns loudness into beats. Quiet adds nothing, so the cord rests when the voice does. */
export class Voice {
  readonly beats: Beat[] = [];
  private id = 0;
  private began = -Infinity;
  private open = false;

  clear() { this.beats.length = 0; this.open = false; }

  /** Returns whether the voice is sounding. */
  hear(level: number, now: number): boolean {
    if (!(level > QUIET)) { this.open = false; return false; }
    const height = Math.min(1, level) ** 0.6, last = this.beats.at(-1);
    if (this.open && last && now - this.began < BEAT_MS) last.height = Math.max(last.height, height);
    else {
      this.beats.push({id: ++this.id, height});
      if (this.beats.length > MOST_BEATS) this.beats.shift();
      this.began = now; this.open = true;
    }
    return true;
  }
}

/** What the cord should look like now. The drawn loops follow it. */
export function wanted(scene: Scene): Loop[] {
  const {width, start, tall, talking, coming, speaking} = scene, size = SIZES[scene.shape];
  const place = (from: number, edge: Edge) => edge === 'right' ? width - from : from;
  const reader = speaking?.side ?? coming, loops: Loop[] = [];

  if (!reader && !talking) {
    const same = start.near === start.far, rest = Math.min(size.rest, tall.near, tall.far);
    return (['far', 'near'] as const).map(side => ({
      key: 'i' + letter(side), x: place(width * 0.2 + (same && side === 'far' ? size.rest : 0), start[side]),
      r: rest * (0.85 + 0.3 * Math.min(1, scene.level)), side: sign(side), mid: 0,
    }));
  }

  if (speaking) {
    // One loop for each word. They run out as the words are heard.
    const room = talking ? width * 0.44 : width - 2 * size.pad - (scene.label ?? 0);
    const count = Math.max(1, Math.min(speaking.words, Math.floor(room / size.tight)));
    // Someone talking over it stands taller than it does, also where there is little room.
    const word = Math.min(size.word, talking && talking !== 'unknown' ? Math.max(10, tall[talking] * 0.6) : size.word);
    const pitch = Math.min(size.pitch, room / count), heard = speaking.progress * count;
    for (let i = 0; i < count; i++) {
      const left = Math.max(0, Math.min(1, i + 1 - heard));
      loops.push({key: 's' + i, x: place(size.pad + i * pitch, start[speaking.side]), r: Math.min(word * (i === Math.floor(heard) ? HEARD_NOW : 1), tall[speaking.side]) * left, side: sign(speaking.side), mid: 0});
    }
  } else if (coming) {
    // A coil that carries the words across to whoever will read them. It narrows to nothing at both ends, so it can turn.
    const count = size.wound, r = Math.min(size.coil, tall[coming]), pad = width * 0.07;
    const travel = Math.exp(-scene.comingFor / 300) * (talking ? 0.2 : 0.55) * width;
    for (let i = 0; i < count; i++) {
      loops.push({key: 'c' + i, x: place(pad + travel + i * size.coilPitch, start[coming]), r: r * Math.sin(Math.PI / 2 * Math.min(1, Math.min(i + 1, count - i) / 3.5)), side: sign(coming), mid: 1});
    }
  }

  // A voice over a translation gets the end of the line the translation isn't using.
  const free: Edge | null = reader && (start[reader] === 'right' ? 'left' : 'right');
  if (talking === 'unknown') loops.push(...ripple(scene, free ? place(width * 0.25, free) : width / 2, width * (free ? 0.2 : 0.44)));
  else if (talking) loops.push(...voice(scene, talking, free ?? start[talking], width * (free ? 0.4 : 0.82)));
  return loops;
}

/** Nobody knows yet whose voice it is: every beat rises on both sides, and moves out from the middle. */
function ripple({beats, tall, shape}: Scene, middle: number, reach: number): Loop[] {
  const size = SIZES[shape], loops: Loop[] = [];
  let step = reach / 3, out = step * 0.3;
  for (let i = beats.length - 1; i >= 0; i--) {
    const {id, height} = beats[i]!, age = beats.length - 1 - i, away = id % 2 ? 1 : -1;
    if (out + step > reach) break;
    const recent = Math.exp(-age / 5);
    for (const side of ['far', 'near'] as const) {
      const r = Math.min(size.kept, tall[side]);
      loops.push({key: `v${id}${letter(side)}`, x: middle + away * (side === 'far' ? out : out + step / 2), r: r + (Math.max(r, tall[side] * height) - r) * recent, side: sign(side), mid: 0});
    }
    out += step / 2;
    step = Math.max(size.tight, step * 0.93);
  }
  return loops;
}

/** The last few beats stand full size. Earlier ones pack into a small coil at the edge, as many as it holds: kept, not lost. */
function voice({beats, tall, shape, width}: Scene, side: Side, edge: Edge, room: number): Loop[] {
  const size = SIZES[shape], share = room / (width * 0.82), most = Math.max(3, Math.round(size.recent * share));
  const packed = room * 0.26, tight = size.tight, kept = Math.min(Math.max(0, beats.length - most), Math.floor(packed / tight)), step = (room - packed) / most, begin = width * 0.07;
  const shown = beats.slice(-(kept + most));
  return shown.map(({id, height}, i) => {
    // The syllable being said is the tallest. Those before it have relaxed.
    const n = i - kept, fresh = 0.76 + 0.24 * Math.exp((i - shown.length + 1) / 1.2), x = begin + (n < 0 ? i * tight : kept * tight + (n + 0.5) * step);
    return {key: `v${id}${letter(side)}`, x: edge === 'right' ? width - x : x, r: n < 0 ? Math.min(size.kept, tall[side]) : 2 + tall[side] * height * fresh, side: sign(side), mid: 0};
  });
}

/**
 * Moves the drawn loops towards where they should be, as far as they get in `ms`, and says whether any still has
 * to move. A loop that is no longer wanted turns into one of a new kind, or sinks into the line.
 */
export function follow(drawn: Loop[], goals: readonly Loop[], ms: number): {loops: Loop[]; moving: boolean} {
  const before = new Map(drawn.map(loop => [loop.key, loop])), missing = goals.filter(goal => !before.has(goal.key));
  const keys = new Set(goals.map(goal => goal.key)), spare = drawn.filter(loop => !keys.has(loop.key));
  for (const goal of missing) {
    const at = spare.findIndex(loop => loop.key[0] !== goal.key[0]);
    if (at >= 0) before.set(goal.key, {...spare.splice(at, 1)[0]!, key: goal.key});
  }
  let moving = false;
  const share = 1 - Math.exp(-ms / 55);
  const near = (from: number, to: number, close: number) => {
    if (Math.abs(to - from) <= close) return to;
    moving = true;
    return from + (to - from) * share;
  };
  const spring = ({r, v = 0}: Loop, to: number) => {
    if (ms === Infinity) return {r: to, v: 0};
    for (let left = ms; left > 0; left -= 8) {
      const seconds = Math.min(8, left) / 1000;
      v += (STIFF * (to - r) - DRAG * v) * seconds;
      r = Math.max(0, r + v * seconds);
    }
    if (Math.abs(to - r) <= 0.3 && Math.abs(v) < 6) return {r: to, v: 0};
    moving = true;
    return {r, v};
  };
  const step = (loop: Loop, goal: Loop): Loop => ({key: goal.key, x: near(loop.x, goal.x, 0.3), ...spring(loop, goal.r), side: near(loop.side, goal.side, 0.01), mid: near(loop.mid, goal.mid, 0.01)});
  const loops = goals.map(goal => step(before.get(goal.key) ?? {...goal, r: 0}, goal));
  for (const loop of spare) {
    const left = step(loop, {...loop, r: 0});
    if (left.r > 0) loops.push(left);
  }
  return {loops, moving};
}

/** Where the line sits, from 0 at the top to 1. The side with something to read, or someone to hear, gets the room. */
export function seamOf(large: Record<Side, boolean>, talking: Side | 'unknown' | null): number {
  // The near side also holds the buttons, so it never gives up as much.
  if (large.near && large.far) return 0.47;
  if (large.near) return 0.36;
  if (large.far) return 0.62;
  if (talking === 'near') return 0.3;
  if (talking === 'far') return 0.68;
  return 0.5;
}

/** Long text moves by whole lines and keeps the spoken one in the middle. Returns the line at the top. */
export function topLine(progress: number, lines: number, shown: number): number {
  const spoken = Math.min(lines - 1, Math.floor(progress * lines));
  return Math.max(0, Math.min(lines - shown, spoken - Math.floor((shown - 1) / 2)));
}
