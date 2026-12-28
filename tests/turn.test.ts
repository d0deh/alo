import {describe, expect, it} from 'vitest';
import {FRAME_MS} from '../src/listening/voice.ts';
import {paces, TurnListener, UNFINISHED, type Sentence, type TurnEvent} from '../src/listening/turn.ts';

/** `talk` and `quiet` in milliseconds; `read` is what the words say, heard 600 ms into the pause. */
function play(steps: {talk?: number; quiet?: number; read?: Sentence}[]) {
  const listener = new TurnListener(), events: TurnEvent[] = [];
  let at = 0;
  const run = (ms: number, voice: number) => { for (let t = 0; t < ms; t += FRAME_MS) { const e = listener.frame(voice, at); at += FRAME_MS; if (e) events.push(e); } };
  for (const {talk = 0, quiet = 0, read} of steps) {
    run(talk, .9);
    if (read) { run(Math.min(600, quiet), .05); listener.read(read); run(quiet - 600, .05); } else run(quiet, .05);
  }
  return {types: events.map(e => e.type), events};
}
const wait = (events: TurnEvent[]) => { const e = events.at(-1)!; return e.type === 'finished' ? e.at - e.soundEnded : NaN; };

describe('knowing when someone has finished', () => {
  it('ends sooner after a complete sentence than after an unfinished one', () => {
    const complete = wait(play([{talk: 1500, quiet: 5000, read: 'complete'}]).events);
    const middle = wait(play([{talk: 1500, quiet: 5000, read: 'middle'}]).events);
    expect(complete).toBeGreaterThanOrEqual(paces.normal.least);
    expect(complete).toBeLessThan(paces.normal.least + 2 * FRAME_MS);
    expect(middle).toBeGreaterThanOrEqual(UNFINISHED);
  });
  it('waits through a two-second pause in the middle of a sentence', () => {
    expect(play([{talk: 1000, quiet: 2000, read: 'middle'}, {talk: 1000, quiet: 5000}]).types).toEqual(['started', 'paused', 'resumed', 'paused', 'finished']);
  });
  it('is patient when no transcript arrives', () => {
    expect(play([{talk: 1000, quiet: 1300}, {talk: 800, quiet: 300}]).types).not.toContain('finished');
  });
  it('forgets what it read once the person talks again', () => {
    const {events} = play([{talk: 1000, quiet: 900, read: 'complete'}, {talk: 1000, quiet: 5000}]);
    expect(wait(events)).toBeGreaterThanOrEqual(900 + paces.normal.extra);
  });
  it('gives more time to someone who has already stopped to think in this turn, and forgets it in the next', () => {
    const fluent = wait(play([{talk: 2000, quiet: 400}, {talk: 1000, quiet: 5000}]).events), slow = play([{talk: 1000, quiet: 900}, {talk: 1000, quiet: 5000}, {talk: 1000, quiet: 5000}]).events.filter(e => e.type === 'finished').map(e => wait([e]));
    expect(fluent).toBeLessThan(paces.normal.least + 2 * FRAME_MS);
    expect(slow[0]).toBeGreaterThanOrEqual(900 + paces.normal.extra);
    expect(slow[1]).toBeLessThan(paces.normal.least + 2 * FRAME_MS);
  });
  it('never waits longer than the pace allows, however long someone paused', () => {
    expect(wait(play([{talk: 1000, quiet: 1400}, {talk: 1000, quiet: 2350}, {talk: 1000, quiet: 5000}]).events)).toBeLessThan(paces.normal.most + 2 * FRAME_MS);
  });
  it('hears a very short reply', () => {
    expect(play([{quiet: 500}, {talk: 160, quiet: 4000}]).types).toEqual(['started', 'paused', 'finished']);
  });
  it('ignores a click, on its own or during a pause', () => {
    expect(play([{quiet: 300}, {talk: 40, quiet: 4000}]).types).toEqual([]);
    expect(play([{talk: 1000, quiet: 900}, {talk: 40, quiet: 3000}]).types).toEqual(['started', 'paused', 'finished']);
  });
  it('keeps a long story as one turn', () => {
    expect(play([{talk: 180000, quiet: 5000}]).types).toEqual(['started', 'paused', 'finished']);
  });
  it('hears a quiet word that flickers as it begins, but not two knocks apart', () => {
    const hears = (voices: number[]) => { const l = new TurnListener(); return voices.some((v, i) => l.frame(v, i * FRAME_MS)?.type === 'started'); };
    expect(hears([.6, .6, .4, .6, .6])).toBe(true);
    expect(hears([.6, .6, .1, .1, .1, .1, .6, .6])).toBe(false);
  });
  it('keeps the microphone\'s time, whenever it began to listen', () => {
    const l = new TurnListener(), events: TurnEvent[] = [];
    for (let i = 0; i < 10; i++) { const e = l.frame(1, 5000 + i * FRAME_MS); if (e) events.push(e); }
    expect(events).toEqual([{type: 'started', at: 5000}]);
  });
});
