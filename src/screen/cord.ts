import type {Side} from '../app/contract.ts';
import type {Loop} from './loops.ts';
import {Soft} from './soft.ts';

export type Colours = Record<Side, {ground: string; ink: string}>;
/** The middle of a piece of cord: x, y and height above the surface, point after point. */
export type Line = number[];
type Drawing = {lines: Line[]; mirror?: boolean};
/** A voice makes the cord swing like a string held at both edges of the screen, and the border of the two colours with it. */
export type Swing = {by: number; length: number; phase: number};

/** A straight line that may swing is drawn in steps this wide. */
const STEP = 7;
const TURN = 2 * Math.PI;
const swung = (x: number, width: number, swing?: Swing) => swing ? swing.by * Math.sin(Math.PI * Math.max(0, Math.min(1, x / width))) * Math.sin(x / swing.length * TURN - swing.phase) : 0;
/** Loud loops grow tall, not wide, like a handwritten l. */
const halfWidth = (r: number, pitch: number) => Math.min(r * 0.6, pitch * 0.8);

/** One line across the screen that winds into loops on the way. `thick` is the cord's own width: loops lie over each other by that much. `turned` is how far a coil wound around the line has turned. */
export function coil(loops: readonly Loop[], width: number, y: number, pitch: number, thick: number, swing?: Swing, turned = 0): Drawing {
  const line: Line = [], sorted = loops.filter(loop => loop.r > 0.6).sort((a, b) => a.x - b.x), begin = -20, end = width + 20;
  let pen = begin, joined = false;
  const along = (from: number, to: number) => { for (let x = from; x < to; x += swing ? STEP : 40) line.push(x, y + swung(x, width, swing), 0); };
  sorted.forEach((loop, i) => {
    const before = sorted[i - 1], after = sorted[i + 1];
    const half = Math.min(pitch, before ? loop.x - before.x : pitch, after ? after.x - loop.x : pitch) / 2;
    const from = Math.max(pen, loop.x - half), to = Math.max(from, loop.x + half), joins = !!after && after.x - loop.x <= pitch * 1.05;
    // Wound around the line, the coil widens and narrows all the way along, from nothing at one end to nothing at the other.
    const first = joined ? (before!.r + loop.r) / 2 : 0, last = joins ? (loop.r + after.r) / 2 : 0, ahead = (turned % TURN + TURN) % TURN * loop.mid;
    const steps = Math.min(72, Math.round(loop.r * 0.7) + 18);
    if (!joined) along(pen, from);
    for (let s = 0; s < steps; s++) {
      const t = s / steps, angle = t * TURN + ahead, r = loop.r + (first + (last - first) * t - loop.r) * loop.mid, x = from + (to - from) * t + (halfWidth(r, pitch) * (1 - loop.mid) + half * 1.1 * Math.min(1, r / thick / 1.6) * loop.mid) * Math.sin(angle);
      // The second half of a turn comes back in front of the first.
      line.push(x, y + swung(x, width, swing) + loop.side * r * (1 - loop.mid - Math.cos(angle)), Math.min(thick * 1.15, r * 0.9) * (1 - Math.cos(TURN * (angle / TURN % 1) ** 1.8)));
    }
    pen = to; joined = joins;
  });
  along(pen, end);
  line.push(end, y + swung(end, width, swing), 0);
  return {lines: [line]};
}

/** Points along M, L and C commands. */
function points(path: string, step: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [, command, rest] of path.matchAll(/([MLC])([^MLC]+)/g)) {
    const n = rest!.trim().split(/[\s,]+/).map(Number);
    if (command === 'M') { out.push([n[0]!, n[1]!]); continue; }
    for (let i = 0; i < n.length; i += command === 'C' ? 6 : 2) {
      const [x0, y0] = out.at(-1)!, [x1, y1, x2, y2, x3, y3] = command === 'C' ? n.slice(i, i + 6) as [number, number, number, number, number, number]
        : [x0 + (n[i]! - x0) / 3, y0 + (n[i + 1]! - y0) / 3, x0 + (n[i]! - x0) * 2 / 3, y0 + (n[i + 1]! - y0) * 2 / 3, n[i]!, n[i + 1]!] as const;
      const count = Math.min(60, Math.max(2, Math.ceil((Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2)) / step)));
      for (let s = 1; s <= count; s++) {
        const t = s / count, u = 1 - t;
        out.push([u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3, u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3]);
      }
    }
  }
  return out;
}

/** Lays a line down on itself: wherever it meets a part that is already there, it rests on it. `over` picks the parts to lay last. */
function laid(flat: readonly (readonly [number, number])[], thick: number, over: (i: number) => boolean = () => false): Line {
  const far = [0], z = flat.map(() => 0), all = flat.map((_, i) => i);
  for (let i = 1; i < flat.length; i++) far.push(far[i - 1]! + Math.hypot(flat[i]![0] - flat[i - 1]![0], flat[i]![1] - flat[i - 1]![1]));
  const done: number[] = [];
  for (const j of [...all.filter(i => !over(i)), ...all.filter(over)]) {
    for (const i of done) {
      const apart = Math.hypot(flat[i]![0] - flat[j]![0], flat[i]![1] - flat[j]![1]);
      // Its own neighbours are near too, but the cord does not lie on those.
      if (apart < thick && Math.abs(far[i]! - far[j]!) > thick * 2.2) z[j] = Math.max(z[j]!, z[i]! + 1.08 * Math.sqrt(thick * thick - apart * apart));
    }
    done.push(j);
  }
  // It rises and comes down gently on both sides, without a corner where that begins, which the light would show.
  const down = (d: number) => d * d / (thick * 5) + d * 0.12;
  let high = z.map((_, i) => { let top = 0; for (let j = 0; j < z.length; j++) if (z[j]) top = Math.max(top, z[j]! - down(Math.abs(far[i]! - far[j]!))); return top; });
  for (let pass = 0; pass < 3; pass++) high = high.map((_, i) => { let sum = 0, count = 0; for (let j = Math.max(0, i - 3); j <= Math.min(high.length - 1, i + 3); j++) { sum += high[j]!; count++; } return sum / count; });
  return flat.flatMap(([x, y], i) => [x, y, high[i]!]);
}

/** An overhand knot: the line is whole, but nothing gets through. */
export function knot(width: number, y: number, size: number, thick: number): Drawing {
  const at = (t: number): [number, number] => [width / 2 + size * (t ** 3 - 3 * t), y - size * (0.62 * (t ** 4 - 4 * t * t) + 1.1)];
  const last = 1.93, [left, top] = at(-last), [right] = at(last), flat = points(`M-20 ${y} L${left - size * 3.2} ${y} C${left - size * 1.4} ${y} ${left - size * 0.7} ${top - size * 1.1} ${left} ${top}`, 4), first = flat.length, step = 0.04;
  for (let t = -last + step; t < last; t += step) flat.push(at(t));
  flat.push(...points(`M${right} ${top} C${right + size * 0.7} ${top - size * 1.1} ${right + size * 1.4} ${y} ${right + size * 3.2} ${y} L${width + 20} ${y}`, 4));
  // Over, under, over: that is what holds it.
  const over = (i: number) => { const t = -last + step * (i - first + 1); return t > -1.9 && t < -1.45 || t > -0.6 && t < -0.05 || t > 1 && t < 1.45; };
  return {lines: [laid(flat, thick, over)]};
}

/** Pulled apart: two loose ends. */
export function broken(width: number, y: number, r: number, pitch: number, thick: number, mirror: boolean): Drawing {
  const cut = width * 0.36, drop = Math.min(width * 0.09, 70, r * 2.2);
  const wound = Array.from({length: 4}, (_, i) => ({key: String(i), x: width * 0.09 + i * pitch * 0.62, r, side: 1, mid: 0}));
  const [line] = coil(wound, cut - 20, y, pitch, thick).lines, end = points(`M${cut} ${y} C${cut + drop * 0.7} ${y} ${cut + drop} ${y + drop * 0.3} ${cut + drop} ${y + drop * 1.3}`, 4);
  const other = points(`M${width + 20} ${y} L${width * 0.7} ${y} C${width * 0.7 - drop * 0.8} ${y} ${width * 0.7 - drop} ${y + drop * 0.4} ${width * 0.7 - drop * 0.9} ${y + drop * 0.9}`, 4);
  return {lines: [[...line!, ...end.slice(1).flatMap(([a, b]) => [a, b, 0])], other.flatMap(([a, b]) => [a, b, 0])], mirror};
}

/** ALO's name, written with the cord. The line is its baseline, and the last letter runs on into it. */
const WORDS = {
  ar: {
    width: 300, right: 283,
    cord: 'M196 -158 C196 -110 197 -60 194 -30 C191 -4 176 0 150 0 L112 0 C84 0 66 -14 66 -38 C66 -62 84 -77 105 -77 C128 -77 141 -60 141 -34 C141 26 118 64 66 66 C20 67 6 0 -60 0 L-2000 0',
    rest: ['M262 -150 L262 -8.5', 'M278 -199 C264 -209 246 -201 249 -187 C251 -178 262 -176 272 -178', 'M284 -181 L243 -165'],
  },
  en: {
    width: 330, right: 0,
    cord: 'M-2000 0 L-20 0 C40 0 80 -8 82 -42 C83 -66 66 -80 46 -80 C22 -80 6 -62 6 -39 C6 -16 22 -1 44 -1 C66 -1 80 -18 82 -46 C83 -62 84 -76 92 -76 C100 -76 100 -62 100 -48 C100 -18 106 0 124 0 C150 0 182 -90 174 -138 C171 -168 142 -164 140 -122 L140 -44 C140 -12 150 0 170 0 C196 0 206 -20 214 -44 C222 -74 250 -84 268 -74 C300 -54 286 0 250 0 C208 0 204 -58 240 -76 C262 -84 280 -58 312 -58 C340 -58 340 0 390 0 L2400 0',
    rest: [],
  },
};
/** How far the name reaches above and below the line, at its own size. */
export const WORD_ABOVE = 214, WORD_BELOW = 76;
export type Word = keyof typeof WORDS;
export const wordScale = (word: Word, width: number, room: number) => Math.min(width * 0.76 / WORDS[word].width, 1.27, room / (WORD_ABOVE + WORD_BELOW));

/** Paints both halves. Each side's ink is the other side's ground, so the cord changes colour as it crosses. */
export class Cord {
  canvas: HTMLCanvasElement;
  /** The plain cord has to be drawn: called when the graphics were taken away between two frames. */
  onFlat = () => {};
  weight = 9;
  private soft: Soft | null;
  private pen?: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private slow = 0;
  private word3?: {key: string; lines: Line[]};

  /** `any`: also where the processor has to draw, for films. */
  constructor(canvas: HTMLCanvasElement, any = false) {
    this.canvas = canvas;
    this.soft = Soft.on(canvas, any);
    if (!this.soft) this.flatten();
    // Phones take the graphics away from a page that is out of sight.
    this.canvas.addEventListener('webglcontextlost', () => { if (this.soft) { this.flatten(); this.onFlat(); } });
  }

  /** Told how long each frame of a movement took. A phone that cannot keep up gets the plain cord, once and for good: sound comes first. One that saves its battery draws every 33 ms, which is fine. */
  timed(ms: number) {
    // Longer than a second: the page was out of sight.
    if (!this.soft || ms > 1000) return;
    this.slow = Math.max(0, this.slow + (ms > 55 ? Math.min(4, ms / 55) : -0.5));
    if (this.slow > 20) this.flatten();
  }

  /** Without light from here on: the graphics are missing, too slow, or were taken away. */
  flatten() {
    // A canvas that has been used for one kind of drawing cannot be used for the other.
    const plain = this.canvas.cloneNode() as HTMLCanvasElement;
    this.canvas.replaceWith(plain);
    const {soft} = this;
    this.canvas = plain; this.soft = null;
    soft?.end();
    this.pen = plain.getContext('2d', {alpha: false})!;
    if (this.width) this.fit(this.width, this.height, this.weight);
  }

  fit(width: number, height: number, weight: number) {
    const density = Math.min(devicePixelRatio || 1, 2), across = Math.round(width * density), down = Math.round(height * density);
    if (this.canvas.width !== across || this.canvas.height !== down) { this.canvas.width = across; this.canvas.height = down; }
    this.pen?.setTransform(density, 0, 0, density, 0, 0);
    this.soft?.fit(width, height, density);
    this.width = width; this.height = height; this.weight = weight;
  }

  draw(y: number, colours: Colours, {lines, mirror}: Drawing, swing?: Swing, weight = this.weight) {
    const shown = mirror ? lines.map(line => line.map((value, i) => i % 3 ? value : this.width - value)) : lines;
    if (this.soft) this.soft.draw(y, colours, shown, weight / 2, swing); else this.flat(y, colours, shown, weight, swing);
  }

  /** `written` is how much of the name has been drawn, 0 to 1. */
  word(y: number, colours: Colours, word: Word, scale: number, edge: number, written: number) {
    const {cord, rest, right} = WORDS[word], weight = Math.min(this.weight * 1.7, 17 * scale);
    const left = right ? this.width - edge - right * scale : edge - 6 * scale, key = [word, scale, left, y, this.width].join();
    if (this.word3?.key !== key) {
      const lines = [cord, ...rest].map(path => {
        const all = points(path, 3.4 / scale).map(([a, b]) => [left + a * scale, y + b * scale] as const), from = all.findIndex(([x]) => x > -60 && x < this.width + 60);
        return laid(all.filter(([x], i) => x > -60 && x < this.width + 60 || i === from - 1), weight);
      });
      this.word3 = {key, lines};
    }
    // The strokes that stand apart follow once the cord is nearly written.
    const part = (line: Line, from: number, to: number) => line.slice(0, Math.round(line.length / 3 * Math.max(0, Math.min(1, (written - from) / (to - from)))) * 3);
    this.draw(y, colours, {lines: this.word3.lines.map((line, i, {length}) => i ? part(line, 0.6 + 0.15 * (i - 1), 1) : part(line, 0, length > 1 ? 0.75 : 1)).filter(line => line.length > 3)}, undefined, weight);
  }

  /** For phones whose graphics are missing or slow: the same cord, without light. */
  private flat(y: number, colours: Colours, lines: readonly Line[], weight: number, swing?: Swing) {
    const {width, height} = this, pen = this.pen!;
    pen.lineCap = pen.lineJoin = 'round';
    const whole = new Path2D(), fronts: Path2D[] = [];
    for (const line of lines) {
      let front: Path2D | null = null;
      for (let i = 0; i < line.length; i += 3) {
        const [px, py, z] = [line[i]!, line[i + 1]!, line[i + 2]!];
        if (i) whole.lineTo(px, py); else whole.moveTo(px, py);
        if (z < weight * 0.6) front = null;
        else if (front) front.lineTo(px, py);
        else { front = new Path2D(); front.moveTo(px, py); fronts.push(front); }
      }
    }
    for (const [edge, {ground, ink}] of [[0, colours.far], [height, colours.near]] as const) {
      if (Math.abs(y - edge) < 0.5) continue;
      pen.save();
      pen.beginPath(); pen.moveTo(0, edge);
      for (let x = 0; x < width; x += swing ? STEP : width) pen.lineTo(x, y + swung(x, width, swing));
      pen.lineTo(width, y); pen.lineTo(width, edge); pen.clip();
      pen.fillStyle = ground; pen.fillRect(0, 0, width, height);
      pen.strokeStyle = ink; pen.lineWidth = weight; pen.stroke(whole);
      for (const front of fronts) {
        pen.lineCap = 'butt'; pen.strokeStyle = ground; pen.lineWidth = weight * 1.7; pen.stroke(front);
        pen.lineCap = 'round'; pen.strokeStyle = ink; pen.lineWidth = weight; pen.stroke(front);
      }
      pen.restore();
    }
  }
}
