import {describe, expect, it} from 'vitest';
import {coil} from '../src/screen/cord.ts';
import {follow, seamOf, topLine, Voice, wanted, type Loop, type Scene} from '../src/screen/loops.ts';
import {looks} from '../src/screen/looks.ts';
import {clock, textIn} from '../src/screen/text.ts';

const scene = (change: Partial<Scene> = {}): Scene => ({
  width: 375, shape: 'phone', start: {near: 'right', far: 'left'}, tall: {near: 100, far: 100},
  talking: null, coming: null, comingFor: 0, speaking: null, beats: [], level: 0, ...change,
});
function heard(beats: number, level = 0.5) {
  const voice = new Voice();
  for (let i = 0; i < beats * 6; i++) voice.hear(level, i * 32);
  return voice.beats;
}
const settle = (drawn: Loop[], goals: Loop[]) => { let now = follow(drawn, goals, 16); for (let i = 0; i < 200 && now.moving; i++) now = follow(now.loops, goals, 16); return now; };

describe('a voice on the cord', () => {
  it('rises equally on both sides while nobody knows whose it is', () => {
    const loops = wanted(scene({talking: 'unknown', beats: heard(6)}));
    const far = loops.filter(l => l.side < 0), near = loops.filter(l => l.side > 0);
    expect(far.length).toBeGreaterThan(3);
    expect(far.map(l => l.r)).toEqual(near.map(l => l.r));
  });

  it('gathers to the speaker without a jump', () => {
    const beats = heard(6), start = settle([], wanted(scene({talking: 'unknown', beats}))).loops;
    const goals = wanted(scene({talking: 'near', beats})), first = follow(start, goals, 16).loops;
    for (const loop of start) {
      const next = first.find(l => l.key === loop.key)!;
      expect(next.side).toBe(loop.side);
      expect(Math.abs(next.r - loop.r)).toBeLessThanOrEqual(loop.r * 0.25 + 26);
    }
    const end = settle(start, goals);
    expect(end.moving).toBe(false);
    expect(end.loops.every(l => l.side === 1)).toBe(true);
    expect(end.loops).toHaveLength(beats.length);
  });

  it('is as tall as it is loud, and rests in silence', () => {
    const quiet = wanted(scene({talking: 'near', beats: heard(2, 0.1)})), loud = wanted(scene({talking: 'near', beats: heard(2, 0.9)}));
    expect(loud[0]!.r).toBeGreaterThan(quiet[0]!.r * 2);
    const voice = new Voice();
    expect(voice.hear(0, 0)).toBe(false);
    expect(voice.hear(NaN, 32)).toBe(false);
    expect(voice.beats).toHaveLength(0);
  });

  it('leaves room for the few words beside the cord', () => {
    for (const shape of ['phone', 'flat', 'wide'] as const) for (const words of [1, 6, 200]) {
      const width = shape === 'phone' ? 320 : 900, loops = wanted(scene({shape, width, label: 130, speaking: {side: 'far', progress: 0, words}}));
      for (const {x, r} of loops) expect(x + Math.min(r, 24)).toBeLessThan(width - 24 - 122);
    }
  });
  it('stays bounded in a long turn, on the screen and inside its side', () => {
    for (const shape of ['phone', 'flat', 'wide'] as const) for (const talking of ['near', 'far', 'unknown'] as const) for (const speaking of [null, {side: 'near' as const, progress: 0.2, words: 200}]) {
      const loops = wanted(scene({shape, talking, speaking, width: shape === 'phone' ? 320 : 900, beats: heard(500)}));
      expect(loops.length).toBeLessThan(90);
      for (const l of loops) { expect(l.x).toBeGreaterThan(0); expect(l.x).toBeLessThan(shape === 'phone' ? 320 : 900); expect(l.r).toBeLessThanOrEqual(102); }
    }
  });

  it('keeps away from the translation it talks over, whoever is talking', () => {
    for (const talking of ['near', 'far', 'unknown'] as const) {
      const loops = wanted(scene({talking, beats: heard(20), speaking: {side: 'near', progress: 0, words: 12}}));
      const words = loops.filter(l => l.key[0] === 's').map(l => l.x), voice = loops.filter(l => l.key[0] === 'v').map(l => l.x);
      expect(Math.max(...voice)).toBeLessThan(Math.min(...words));
    }
  });
});

it('is easy to read in every colour, by day and by night', () => {
  const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }) as [number, number, number]; return .2126 * r + .7152 * g + .0722 * b; };
  const contrast = (a: string, b: string) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y) as [number, number]; return (high + .05) / (low + .05); };
  for (const [name, both] of Object.entries(looks)) for (const {deep, onDeep, pale, onPale} of Object.values(both)) for (const pair of [[deep, onDeep], [pale, onPale]] as const) expect(contrast(...pair), `${name} ${pair.join(' ')}`).toBeGreaterThan(4.5);
});

it('runs out one loop for each word that has been heard', () => {
  const left = (progress: number) => wanted(scene({speaking: {side: 'far', progress, words: 8}})).filter(l => l.r > 0).length;
  expect([left(0), left(0.5), left(1)]).toEqual([8, 4, 0]);
});

it('keeps the line still when someone new talks while there is something to read', () => {
  for (const talking of [null, 'near', 'far', 'unknown'] as const) expect(seamOf({near: true, far: false}, talking)).toBe(seamOf({near: true, far: false}, null));
});

it('follows the spoken line of a long translation from the first line to the last', () => {
  expect(topLine(0, 20, 5)).toBe(0);
  expect(topLine(0.5, 20, 5)).toBe(8);
  expect(topLine(1, 20, 5)).toBe(15);
  expect(topLine(1, 3, 3)).toBe(0);
});

describe('messages', () => {
  it('exist in both languages and never promise a time or that sound was kept', () => {
    const strings = (value: unknown): string[] => typeof value === 'string' ? [value] : Object.values(value as object).flatMap(strings);
    for (const language of ['ar', 'en']) for (const text of strings(textIn(language))) {
      expect(text.trim()).not.toBe('');
      expect(text).not.toMatch(/tomorrow|kept|saved|11 ?am|محفوظ|بكرة/i);
    }
  });
  it('fail loudly for a language ALO has no words in', () => expect(() => textIn('fr')).toThrow());
  it('count down in minutes and seconds', () => expect([clock(45), clock(605), clock(-1)]).toEqual(['0:45', '10:05', '0:00']));
});

describe('the cord', () => {
  it('lets a person talking over a translation stand taller than the translation, also on a small phone', () => {
    for (const room of [20, 40, 100]) {
      const loops = wanted(scene({width: 320, tall: {near: room, far: room}, talking: 'far', speaking: {side: 'near', progress: 0.3, words: 6}, beats: [{id: 1, height: 1}, {id: 2, height: 1}]}));
      const tallest = (kind: string) => Math.max(...loops.filter(l => l.key.startsWith(kind)).map(l => l.r));
      expect(tallest('v')).toBeGreaterThan(tallest('s'));
    }
  });

  it('is one piece while the coil turns: no gap or jump where it meets the line', () => {
    const loops = wanted(scene({coming: 'far', comingFor: 1e4}));
    for (let turned = -7; turned < 7; turned += 0.31) {
      const [line] = coil(loops, 375, 300, 28, 11, undefined, turned).lines;
      for (let i = 3; i < line!.length; i += 3) {
        const [x0, y0, z0, x1, y1, z1] = line!.slice(i - 3, i + 3) as [number, number, number, number, number, number];
        // The straight parts are long; anywhere it bends the steps are short.
        if (y0 !== 300 || y1 !== 300) expect(Math.hypot(x1 - x0, y1 - y0, z1 - z0)).toBeLessThan(12);
        expect([x1, y1, z1].every(Number.isFinite)).toBe(true);
      }
    }
  });
});
