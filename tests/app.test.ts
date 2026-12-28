import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {App} from '../src/app/app.ts';
import type {Picture, Sound, Tap} from '../src/app/contract.ts';
import type {Voice} from '../src/app/device-voice.ts';
import {isEcho} from '../src/app/echo.ts';
import {missed, stoppedShort} from '../src/app/second.ts';
import type {Journal} from '../src/app/journal.ts';
import {afterwards} from '../src/app/server.ts';
import type {Speech, Translation} from '../src/conversation/conversation.ts';
import {FRAME, FRAME_MS, type VoiceModel} from '../src/listening/voice.ts';

/** The whole app, with a microphone, an interpreter and a voice that do as they are told. */
async function talk(startsAt = 0, spokeAt = Infinity, everyone: Translation[] = []) {
  let picture: Picture | undefined, tap: (tap: Tap) => void = () => {}, frame: (f: Float32Array, at: number, playing: boolean) => void = () => {}, take: (reason: 'call' | 'hidden') => void = () => {}, able = () => {};
  let at = startsAt, played: (turn: number) => void = () => {};
  const sounded: [number, number][] = [], ended: number[] = [], stops = {count: 0};
  const asked: {from: number; until: number; answer: (t: Partial<Translation> | string) => Promise<void>}[] = [], ranges = new Map<Int16Array, [number, number]>();
  const said: {text: string; heard: (share: number) => void; end: () => Promise<void>; fail: () => Promise<void>}[] = [];
  const awake = {on: false};
  /** `free`: ALO can have the microphone back without a tap. */
  const hold: {now?: Promise<void>; free?: boolean; /** An iPhone keeps the microphone after its own voice has spoken, until it is asked for afresh. */ kept?: boolean} = {}, cuts = {count: 0};
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const sound: Sound = {
    onFrame: l => { frame = l; }, onInterrupted: l => { take = l; }, onAble: l => { able = l; }, onPlayed: l => { played = l; }, play: (turn, piece) => { sounded.push([turn, piece.length]); }, endPlay: turn => { ended.push(turn); }, stopPlay: () => { stops.count++; }, close: () => {}, resume: (alone, own) => alone && !hold.free && !(own && hold.kept) ? Promise.reject('no-microphone') : hold.now ?? Promise.resolve(),
    heard: (from, until) => { const s = Int16Array.from({length: (until - from) * 16}, (_, i) => from + i / 16 >= spokeAt ? 32767 : 0); ranges.set(s, [from, until]); return s; },
  };
  const voice: Voice = {unlock: () => {}, stop: () => { cuts.count++; void said.at(-1)?.end(); }, say: (text, _, heard) => new Promise(resolve => { said.push({text, heard, end: () => { resolve(true); return settle(); }, fail: () => { resolve(false); return settle(); }}); })};
  const app = new App({
    screen: {draw: p => { picture = p; }, level: () => {}, onTap: l => { tap = l; }}, journal: {note: () => {}} as unknown as Journal, near: 'en', by: 'cloudflare', pace: () => 'normal', swap: () => {},
    server: {isIn: async () => true, enter: async () => ({in: true})}, voice, openSound: async () => sound, keepAwake: on => { awake.on = on; },
    loadModel: async () => ({hear: (f: Float32Array) => f[0]!, reset: () => {}}) as unknown as VoiceModel,
    interpreter: {...afterwards(samples => new Promise((resolve, reject) => {
      const [from, until] = ranges.get(samples)!;
      asked.push({from, until, answer: t => {
        if (typeof t === 'string') reject(t); else resolve(Object.assign(t, {from: 'en', to: 'ar', heard: 'something', said: 'something', sentence: 'complete' as const, ...t}));
        return settle();
      }});
    })), check: async () => everyone},
  });
  await app.open(); tap('start'); await settle();
  const run = async (ms: number, voiced: number, playing = false) => {
    for (let t = 0; t < ms; t += FRAME_MS) { frame(new Float32Array(FRAME).fill(voiced), at, playing); at += FRAME_MS; vi.advanceTimersByTime(FRAME_MS); }
    await settle();
  };
  return {awake, hold, cuts, asked, said, settle, sounded, ended, stops, listen: (ms: number) => run(ms, 0, true), played: async (turn: number) => { played(turn); await settle(); }, take: () => take('call'), able: async () => { able(); await settle(); }, tap: async (t: Tap) => { tap(t); await settle(); }, talk: (ms: number) => run(ms, 1), quiet: (ms: number) => run(ms, 0), picture: () => picture!};
}

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('removeEventListener', () => {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** A translation whose sound is still arriving, 100 ms at a time. */
function speech() {
  const it: Speech = {pieces: [], rate: 1000, marks: [], done: false};
  return {it, more: (letters: number) => { it.pieces.push(new Int16Array(100)); it.marks.push({ms: it.pieces.length * 100, letters}); it.onMore?.(); },
    end: (lost = false) => { it.done = true; it.lost = lost; it.onMore?.(); }};
}

describe('a translation that stops partway', () => {
  const heard = 'I cannot wait here until the evening for a room, so please find me another hotel nearby and call a taxi for us.';
  const half = 'ما أقدر أنتظر هنا لين', whole = 'ما أقدر أنتظر هنا لين المغرب عشان غرفة، فأبيك تلقى لنا فندق ثاني قريب وتطلب لنا تاكسي.';
  const one = (said: string, t: Partial<Translation> = {}): Translation => ({from: 'en', to: 'ar', heard, said, sentence: 'complete', ...t});

  it('is said again in full', async () => {
    const t = await talk(0, Infinity, [one(whole)]), s = speech();
    s.more(half.length);
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({heard, said: half, speech: s.it}); await t.quiet(1500);
    s.end(); await t.settle();
    await t.played(1); await t.settle();
    expect(t.said.map(x => x.text)).toEqual([whole]);
  });
  it('is left alone when it is only brief, or the other interpreter says no more', () => {
    expect(stoppedShort(one(whole))).toBe(false);
    expect(stoppedShort(one('لا', {heard: 'No.'}))).toBe(false);
    expect(missed(one(half), [one(half)])).toEqual([]);
    expect(missed(one(whole), [one(whole + whole)])).toEqual([]);
    expect(missed(one(half), [])).toEqual([]);
  });
  it('does not take a foreign name in it for the other person\'s answer', () => {
    const asked = one('عندكم Wi-Fi؟', {heard: 'Do you have Wi-Fi?'}), no: Translation = {from: 'ar', to: 'en', heard: 'لا', said: 'No.', sentence: 'complete'};
    expect(missed(asked, [asked, no])).toEqual([no]);
  });
});

describe('the interpreter\'s own voice', () => {
  const words = {said: 'one two three', speech: undefined as Speech | undefined};
  it('is played while it is still arriving, and the words follow it', async () => {
    const t = await talk(), s = speech();
    s.more(3);
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({...words, speech: s.it}); await t.quiet(1500);
    expect(t.sounded).toEqual([[1, 100]]);
    s.more(7); s.more(13);
    expect(t.sounded).toHaveLength(3); expect(t.ended).toEqual([]);
    await t.listen(224);
    expect(t.picture()).toMatchObject({speaking: {side: 'far', progress: 7 / 13}});
    s.end(); expect(t.ended).toEqual([1]);
    await t.played(1);
    expect(t.picture()).toMatchObject({speaking: null, words: {far: {large: 'one two three'}}});
    expect(t.said).toHaveLength(0);
  });
  it('can be heard again without asking anyone', async () => {
    const t = await talk(), s = speech(); s.more(6); s.more(13); s.end();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({...words, speech: s.it}); await t.quiet(1500); await t.played(1);
    expect(t.picture()).toMatchObject({speaking: null});
    await t.tap({again: 'far'}); await t.tap({again: 'far'});
    expect(t.picture()).toMatchObject({speaking: {side: 'far'}}); expect(t.sounded.map(x => x[0])).toEqual([1, 1, 2, 2]);
    await t.played(2); expect(t.asked).toHaveLength(1);
    await t.tap({again: 'near'}); expect(t.picture()).toMatchObject({speaking: null});
  });
  it('keeps its sound while it is waiting to be heard again', async () => {
    const t = await talk(), first = speech(), second = speech();
    second.more(3); second.end();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('offline'); await t.quiet(2000);
    await t.talk(640); await t.quiet(480); await t.asked[1]!.answer({said: 'no, cancel it', speech: second.it}); await t.quiet(2000);
    await t.asked[2]!.answer('offline'); await t.settle(); await t.played(2); await t.settle();
    await t.tap('resume'); await t.quiet(480);
    first.more(3); first.end(); await t.asked[3]!.answer({said: 'send it', speech: first.it}); await t.quiet(500);
    await t.played(1); await t.settle();
    expect(t.sounded.map(([turn]) => turn)).toEqual([2, 1, 3]); expect(t.said).toHaveLength(0);
  });
  it('goes back a little after a phone call', async () => {
    const t = await talk(), s = speech();
    for (let i = 0; i < 30; i++) s.more(i); s.end();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({...words, speech: s.it}); await t.quiet(1500);
    await t.listen(2016); t.take(); await t.settle();
    expect(t.stops.count).toBe(1);
    const before = t.sounded.length; await t.tap('resume');
    expect(t.sounded.slice(before).reduce((sum, [, n]) => sum + n, 0)).toBe(3000 - (2016 - 1000));
    await t.played(1); expect(t.picture()).toMatchObject({speaking: null});
  });
  it('that breaks off is said again in full by the phone', async () => {
    const t = await talk(), s = speech(), translation = {...words, speech: s.it};
    s.more(3);
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer(translation); await t.quiet(1500);
    s.end(true); await t.settle();
    expect(t.stops.count).toBe(1); expect(t.said.map(x => x.text)).toEqual(['one two three']);
    await t.said[0]!.end(); expect(t.picture()).toMatchObject({speaking: null});
  });
});

describe('a phone that takes the microphone away while its own voice speaks, as iPhones do', () => {
  const speaking = async (words: Partial<Translation> = {}) => {
    const t = await talk(); t.hold.kept = true;
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'Peace be upon you.', ...words}); await t.quiet(1500);
    expect(t.said).toHaveLength(1);
    return t;
  };
  it('is let finish, says it once, and gives the microphone back', async () => {
    const t = await speaking();
    t.take(); await t.quiet(1000); await t.able();
    expect(t.cuts.count).toBe(0);
    t.said[0]!.heard(0.5); expect(t.picture()).toMatchObject({show: 'talk', speaking: {progress: 0.5}});
    await t.said[0]!.end(); await t.quiet(1000);
    expect(t.said).toHaveLength(1);
    expect(t.picture()).toMatchObject({show: 'talk', speaking: null}); expect(t.picture()).not.toHaveProperty('unheard'); expect(t.picture()).not.toHaveProperty('wait');
    await t.talk(640); await t.quiet(480); expect(t.asked).toHaveLength(2);
  });
  it('is known when the voice was over before the loss was noticed', async () => {
    const t = await speaking();
    await t.said[0]!.end(); await t.quiet(400); t.take(); await t.quiet(2000);
    expect(t.picture()).toMatchObject({show: 'talk'});
    await t.talk(640); await t.quiet(480); expect(t.asked).toHaveLength(2);
  });
  it('says the next one after the first', async () => {
    const t = await talk(); t.hold.kept = true;
    await t.talk(640); await t.quiet(3000); await t.talk(640); await t.quiet(480); await t.asked.at(-1)!.answer({said: 'Come in.'}); await t.quiet(2500);
    await t.asked[0]!.answer({said: 'Peace be upon you.'}); await t.quiet(300);
    t.take(); await t.said[0]!.end(); await t.quiet(1000);
    expect(t.said.map(s => s.text)).toEqual(['Peace be upon you.', 'Come in.']);
  });
  it('stays stopped when they leave ALO meanwhile', async () => {
    const t = await speaking(); t.hold.kept = false;
    t.take(); await t.said[0]!.end(); await t.quiet(1600);
    expect(t.picture()).toMatchObject({show: 'stopped', why: 'interrupted'});
  });
});

it('gives up a translation that never gets anywhere, and shows it', async () => {
  const t = await talk(), s: Speech = {pieces: [new Int16Array(3000)], rate: 1000, marks: [{ms: 3000, letters: 9}], done: true}; t.hold.free = true;
  await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'something', speech: s}); await t.quiet(1500);
  for (let i = 0; i < 8; i++) { t.take(); await t.settle(); await t.quiet(500); }
  expect(t.sounded).toHaveLength(3); expect(t.picture()).toMatchObject({speaking: null, silent: 'far', words: {far: {large: 'something'}}});
  await t.talk(640); await t.quiet(480); expect(t.asked).toHaveLength(2);
});

describe('what must not be lost or sent', () => {
  it('asks again about a clear but very short answer', async () => {
    const t = await talk();
    await t.quiet(320); await t.talk(192); await t.quiet(480); await t.asked[0]!.answer('unheard'); await t.quiet(2000);
    expect(t.picture()).toMatchObject({show: 'talk', unheard: true});
  });
  it.each([96, 128, 160])('asks again about a clear answer of only %i ms', async ms => {
    const t = await talk();
    await t.quiet(320); await t.talk(ms); await t.quiet(480); await t.asked[0]!.answer('unheard'); await t.quiet(2000);
    expect(t.picture()).toMatchObject({show: 'talk', unheard: true});
  });
  it('says what the other person answered inside the same turn', async () => {
    const yes: Translation = {from: 'ar', to: 'en', heard: 'إيه', said: 'Yes', sentence: 'complete'}, first: Translation = {from: 'en', to: 'ar', heard: 'Is it near', said: 'هي قريبة؟', sentence: 'complete'};
    const t = await talk(0, Infinity, [first, yes]), s = speech(); s.more(5); s.end();
    await t.talk(640); await t.quiet(800); await t.talk(320); await t.quiet(480);
    await t.asked.at(-1)!.answer({...first, sentence: 'unknown', speech: s.it}); await t.quiet(2000);
    expect(t.ended).toEqual([1]); await t.played(1); await t.settle(); await t.quiet(64);
    expect(t.said.map(x => x.text)).toEqual(['Yes']);
    expect(t.picture()).toMatchObject({words: {near: {large: 'Yes'}, far: {large: 'هي قريبة؟'}}, newest: 'near'});
  });
  it('adds nobody when one person spoke with a pause', async () => {
    const first: Translation = {from: 'en', to: 'ar', heard: 'Is it near', said: 'هي قريبة؟', sentence: 'complete'};
    const t = await talk(0, Infinity, [first]), s = speech(); s.more(5); s.end();
    await t.talk(640); await t.quiet(800); await t.talk(320); await t.quiet(480); await t.asked.at(-1)!.answer({...first, sentence: 'unknown', speech: s.it}); await t.quiet(2000);
    await t.played(1); await t.quiet(64); expect(t.said).toHaveLength(0);
  });
  it('waits longer when Google says late that the sentence is unfinished', async () => {
    const t = await talk(), s = speech(); s.more(3);
    await t.talk(640); await t.quiet(1200); await t.asked[0]!.answer({said: 'one two three', sentence: 'unknown', speech: s.it});
    s.it.onUnfinished!(); await t.quiet(1500); expect(t.sounded).toHaveLength(0);
    await t.quiet(700); expect(t.sounded).toHaveLength(1);
  });
  it('gives up a turn it could not translate after three minutes, and asks for it again', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('offline'); await t.quiet(3000);
    expect(t.picture()).toMatchObject({show: 'stopped', why: 'offline'});
    await t.quiet(180_000); expect(t.picture()).toMatchObject({show: 'talk', unheard: true});
    await t.quiet(1000); expect(t.asked).toHaveLength(1);
    await t.talk(320); expect(t.picture()).not.toMatchObject({unheard: true});
  });
  it('saves what was said before a phone call took the microphone', async () => {
    const t = await talk();
    await t.quiet(640); await t.talk(960); t.take(); await t.quiet(480);
    expect(t.asked[0]).toMatchObject({from: 640 - 320, until: 640 + 960});
  });
  it('never sends sound from while it said it was not listening', async () => {
    const t = await talk();
    await t.quiet(640); t.take(); await t.talk(960); await t.tap('resume'); await t.talk(640); await t.quiet(480);
    // Frames from before the tap may arrive after it, so the first few don't count either.
    expect(t.asked[0]!.from).toBe(640 + 960 + 96);
  });
  it('does not take a much later reply for the echo of something a call cut off', async () => {
    const t = await talk(), s = speech();
    s.more(3); await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'the price is fifty riyals', speech: s.it}); await t.quiet(2100);
    t.take(); await t.tap('resume'); s.end(); await t.played(1); await t.quiet(1000);
    await t.talk(640); await t.quiet(480); await t.asked[1]!.answer({from: 'ar', to: 'en', heard: 'the price is fifty', said: 'x'}); await t.quiet(2100);
    expect(t.said).toHaveLength(1);
  });
  it('keeps a correction that begins like the translation it corrects', async () => {
    const t = await talk(), s = speech();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'the price is fifty riyals'}); await t.quiet(2100);
    expect(t.said).toHaveLength(1);
    await t.talk(960); await t.said[0]!.end(); await t.quiet(480);
    const heard: Partial<Translation> = {from: 'ar', to: 'en', heard: 'the price is fifty', said: 'x', speech: s.it};
    await t.asked[1]!.answer(heard);
    heard.heard += ' no it is fifteen'; s.more(1); s.end(); await t.settle(); await t.quiet(2100);
    expect(t.picture()).toMatchObject({speaking: {side: 'near'}});
  });
});

describe('a translation nobody could finish', () => {
  it('is not counted as said, and is made again from the same sound', async () => {
    const t = await talk(), s = speech();
    s.more(3);
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'one two three', speech: s.it}); await t.quiet(1500);
    s.it.trouble = 'offline'; s.end(true); await t.settle();
    expect(t.said).toHaveLength(0); expect(t.picture()).toMatchObject({show: 'stopped', why: 'offline'});
    await t.tap('resume'); await t.quiet(480);
    expect(t.asked[1]).toMatchObject({from: t.asked[0]!.from, until: t.asked[0]!.until});
    await t.asked[1]!.answer({said: 'one two three'}); expect(t.said.map(x => x.text)).toEqual(['one two three']);
  });
});

describe('app', () => {
  it('keeps saying there is no internet while people talk about it, until something works', async () => {
    const t = await talk(), offline = {show: 'stopped', why: 'offline', begun: true};
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('offline'); await t.quiet(2000);
    expect(t.picture()).toMatchObject(offline);
    await t.talk(640); expect(t.picture()).toMatchObject(offline);
    await t.quiet(480); await t.asked[1]!.answer({said: 'second'}); await t.quiet(2000);
    expect(t.picture().show).toBe('talk');
  });
  it('does not show something heard again as a translation on its way', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'مرحبا'}); await t.quiet(1500); await t.said[0]!.end();
    await t.talk(320); await t.tap({again: 'far'});
    expect(t.picture()).toMatchObject({coming: null});
  });
  it('sends the right sound when the microphone opened long before', async () => {
    const t = await talk(6400);
    await t.quiet(640); await t.talk(960); await t.quiet(480);
    expect(t.asked[0]!.from).toBe(6400 + 640 - 320);
    expect(t.asked[0]!.until).toBeGreaterThanOrEqual(6400 + 640 + 960);
  });
  it('hears someone who began before the app was ready', async () => {
    const t = await talk(1920, 960);
    await t.talk(320); await t.quiet(480);
    expect(t.asked[0]!.from).toBe(960 - 320);
  });
  it('asks for a clear short answer again instead of dropping it', async () => {
    const t = await talk();
    await t.talk(320); await t.quiet(480); await t.asked[0]!.answer('unheard'); await t.quiet(2000);
    expect(t.picture()).toMatchObject({show: 'talk', unheard: true});
    await t.talk(320);
    expect(t.picture()).not.toMatchObject({unheard: true});
  });
  it('does not forget a failure nobody has seen', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'first'}); await t.quiet(1500);
    await t.talk(640); await t.quiet(480); await t.asked[1]!.answer('unheard'); await t.quiet(2000);
    expect(t.picture().show).toBe('talk');
    await t.talk(640); await t.quiet(480); await t.asked[2]!.answer({said: 'third'}); await t.quiet(1500);
    await t.said[0]!.end(); await t.said[1]!.end();
    expect(t.picture()).toMatchObject({show: 'talk', unheard: true, words: {far: {large: 'third'}}});
  });
  it('carries on from the sentence a phone call cut off, once', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'One is done. Two is not.'}); await t.quiet(1500);
    vi.advanceTimersByTime(3000); t.said[0]!.heard(.7); t.take(); await t.settle(); vi.advanceTimersByTime(1500);
    expect(t.picture()).toMatchObject({show: 'stopped', why: 'interrupted'});
    await t.tap('resume');
    expect(t.said.map(s => s.text)).toEqual(['One is done. Two is not.', 'Two is not.']);
    await t.said[1]!.end(); await t.quiet(500);
    expect(t.said).toHaveLength(2);
  });
  it('keeps an answer apart from the echo just before it', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'Where is the station'}); await t.quiet(1500);
    await t.talk(960); await t.said[0]!.end(); await t.quiet(640);
    await t.talk(640); await t.quiet(480);
    expect(t.asked[2]!.from).toBeGreaterThan(t.asked[1]!.until - 200);
    await t.asked[1]!.answer({heard: 'where is the station', said: 'x'}); await t.asked[2]!.answer({heard: 'two blocks left', said: 'بعد شارعين'}); await t.quiet(2000);
    expect(t.said.map(s => s.text)).toEqual(['Where is the station', 'بعد شارعين']);
  });
  it('gets the microphone back without a tap, and asks for what was said meanwhile', async () => {
    const t = await talk(); t.hold.free = true;
    await t.talk(640); t.take(); expect(t.picture().show).toBe('talk'); await t.settle(); await t.quiet(200);
    expect(t.picture()).toMatchObject({show: 'talk', unheard: true});
    await t.quiet(1000); await t.talk(640); expect(t.picture()).not.toMatchObject({unheard: true});
    await t.quiet(480); expect(t.asked).toHaveLength(2);
  });
  it.each([['talked on through', 640], ['began to talk in', 0]])('asks again whoever %s the gap', async (_, before) => {
    const t = await talk(); t.hold.free = true;
    if (before) await t.talk(before);
    t.take(); await t.settle(); await t.talk(960); expect(t.picture()).toMatchObject({unheard: true});
    await t.quiet(480); expect(t.picture()).toMatchObject({unheard: true});
    await t.quiet(2500); await t.talk(640); expect(t.picture()).not.toMatchObject({unheard: true});
  });
  it('asks for a moment while the microphone is away, then says that it stopped, however often it comes and goes', async () => {
    const t = await talk(); t.take(); await t.settle();
    expect(t.picture()).not.toMatchObject({wait: true});
    vi.advanceTimersByTime(400); expect(t.picture()).toMatchObject({show: 'talk', wait: true});
    for (let i = 0; i < 4; i++) { await t.able(); vi.advanceTimersByTime(300); }
    expect(t.picture()).toMatchObject({show: 'stopped', why: 'interrupted'});
    await t.tap('resume'); expect(t.picture()).not.toMatchObject({wait: true});
  });
  it('does not talk over someone who never stopped while the microphone was away', async () => {
    const t = await talk();
    await t.talk(1600); t.take(); await t.settle(); vi.advanceTimersByTime(1000); await t.settle();
    await t.asked[0]!.answer({said: 'the first half'}); t.hold.free = true; await t.able();
    await t.talk(3000); await t.quiet(480); await t.talk(960); expect(t.said).toHaveLength(0);
    await t.quiet(3000); expect(t.said.map(s => s.text)).toEqual(['the first half']);
  });
  it('says at once what was waiting when it comes back to a quiet room', async () => {
    const t = await talk();
    await t.talk(1600); t.take(); await t.settle(); vi.advanceTimersByTime(1000); await t.settle();
    await t.asked[0]!.answer({said: 'the first half'}); t.hold.free = true; await t.able();
    await t.quiet(600); expect(t.said).toHaveLength(1);
  });
  it('carries on by itself once a call is over', async () => {
    const t = await talk();
    t.take(); await t.settle(); vi.advanceTimersByTime(1500); await t.settle();
    expect(t.picture()).toMatchObject({show: 'stopped', why: 'interrupted'});
    t.hold.free = true; await t.able(); await t.quiet(200);
    expect(t.picture()).toMatchObject({show: 'talk'}); expect(t.picture()).not.toMatchObject({unheard: true});
    await t.talk(640); await t.quiet(480); expect(t.asked).toHaveLength(1);
  });
  it('does not listen while it says it has stopped', async () => {
    const t = await talk();
    t.take(); await t.talk(2000); await t.quiet(1000);
    expect(t.asked).toHaveLength(0);
    await t.tap('resume'); await t.talk(640); await t.quiet(480);
    expect(t.asked).toHaveLength(1);
  });
  it('says nothing after the conversation was ended', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'Hello there'}); await t.quiet(1500); t.take(); await t.settle();
    void t.tap('resume'); await t.tap('end'); await t.settle();
    const spoken = t.said.length; await t.quiet(3000);
    expect(t.said).toHaveLength(spoken);
    expect(t.picture().show).toBe('first');
  });
  it('shows the words it is saying, even when they are older', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('offline'); await t.quiet(2000);
    await t.talk(640); await t.quiet(480); await t.asked[1]!.answer({said: 'second'}); await t.quiet(1500);
    // The older one is tried again first. Only when that fails too is the newer one said before it.
    expect(t.said).toHaveLength(0);
    await t.asked[2]!.answer('offline'); await t.quiet(500); await t.said[0]!.end();
    // Not before every sentence, or it would hold them all up.
    await t.quiet(30_000);
    await t.talk(640); await t.quiet(480); await t.asked[3]!.answer({said: 'third'}); await t.quiet(500);
    await t.asked[4]!.answer({said: 'first'}); await t.quiet(700);
    expect(t.said.at(-1)!.text).toBe('first');
    expect(t.picture()).toMatchObject({words: {far: {large: 'first'}}});
  });
  it('says so when the phone has no voice for a translation', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'مرحبا'}); await t.quiet(1500);
    await t.said[0]!.fail();
    expect(t.picture()).toMatchObject({show: 'talk', silent: 'far', words: {far: {large: 'مرحبا'}}});
  });
  it('shows both people that a translation is coming before it knows whose', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(2500);
    expect(t.picture()).toMatchObject({show: 'talk', talking: null, coming: 'both'});
  });
  it('tries everything again once the limit has passed', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('limit'); await t.quiet(2000);
    await t.talk(640); await t.quiet(480); await t.asked[1]!.answer({said: 'second'}); await t.quiet(500);
    expect(t.asked).toHaveLength(3);
    expect(t.asked[2]!.from).toBe(t.asked[0]!.from);
  });
  it('does not answer its own voice', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'Your appointment is tomorrow morning'}); await t.quiet(1500);
    await t.talk(640); await t.quiet(480); await t.asked[1]!.answer({heard: 'tomorrow morning', said: 'بكرة الصبح'}); await t.said[0]!.end(); await t.quiet(2000);
    expect(t.said).toHaveLength(1);
  });
});

describe('echo', () => {
  it.each([
    ['tomorrow morning', 'Your appointment is tomorrow morning.', true],
    ['موعدك بكره الصبح', 'موعدك بكرة الصبح إن شاء الله', true],
    ['I would like an apointment on Tuesday', 'Hello, I would like an appointment on Tuesday.', true],
    ['I want the blue one', 'I want the red one.', false],
    ['the price is 15 riyals today', 'The price is 50 riyals today.', false],
    ['I do not want it', 'I want it.', false],
    ['I do want it', 'I do not want it.', false],
    ['we can meet at four', 'We can not meet at four.', false],
    ['أنا أبي أروح معكم', 'أنا ما أبي أروح معكم', false],
    ['no', 'No, thank you.', false],
    ['يحتاج حجز', 'ما يحتاج حجز', false],
    ['eighty hundred riyals please today', 'Eight hundred riyals please today.', false],
    ['it needs a booking', 'It never needs a booking.', false],
    ['', 'Hello', false],
    ['I can', 'I can\'t.', false],
    ['my name is Marie', 'My name is Maria.', false],
    ['my name is Maria', 'My name is Maria.', true],
  ])('%s / %s', (heard, said, echo) => { expect(isEcho(heard, said)).toBe(echo); });
});

describe('when several things go wrong together', () => {
  it('translates both halves of a sentence that a phone call cut off', async () => {
    const t = await talk();
    await t.quiet(3200); await t.talk(1600); await t.quiet(1900); await t.talk(960);
    t.take(); await t.settle(); vi.advanceTimersByTime(1000); await t.settle();
    await t.asked[0]!.answer({heard: 'I would like to book', said: 'one', sentence: 'middle'}); await t.asked[1]!.answer({heard: 'a room for two', said: 'two'}); vi.advanceTimersByTime(1000); await t.settle();
    await t.tap('resume'); await t.quiet(500);
    const {from, until} = t.asked.at(-1)!;
    expect(from).toBeLessThanOrEqual(3200); expect(until).toBeGreaterThanOrEqual(3200 + 1600 + 1900 + 960);
  });
  it.each(['Google', 'the phone'])('says it once when it arrives while the microphone is coming back, in the voice of %s', async who => {
    const t = await talk(), s = speech(); s.more(3); s.more(13); s.end();
    await t.quiet(640); await t.talk(960); t.take(); await t.settle(); vi.advanceTimersByTime(1000); await t.settle();
    let back = () => {}; t.hold.now = new Promise<void>(resolve => { back = resolve; });
    await t.tap('resume'); await t.tap('resume');
    await t.asked[0]!.answer({said: 'one two three', ...who === 'Google' && {speech: s.it}});
    // Nothing is said behind a screen that says ALO has stopped.
    expect(t.sounded.length + t.said.length).toBe(0);
    back(); await t.settle();
    if (who === 'Google') expect(t.sounded.reduce((sum, [, n]) => sum + n, 0)).toBe(200); else expect(t.said).toHaveLength(1);
  });
  it('says the reply that only the backup heard, after the live answer broke off', async () => {
    const t = await talk(), s = speech(), answer: Partial<Translation> = {heard: 'Is it near', said: 'هي', sentence: 'unknown', speech: s.it}; s.more(3);
    await t.talk(1600); await t.quiet(1200); await t.asked[0]!.answer(answer); await t.quiet(1200);
    Object.assign(answer, {said: 'هي قريبة؟', also: [{from: 'ar', to: 'en', heard: 'إيه', said: 'Yes, ten minutes', sentence: 'complete'}]});
    s.end(true); await t.settle(); await t.said[0]!.end(); await t.quiet(5000);
    expect(t.said.map(x => x.text)).toEqual(['هي قريبة؟', 'Yes, ten minutes']);
  });
  it('does not let one sentence that fails hold up or hide the ones after it', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('limit'); await t.quiet(2000);
    await t.talk(640); await t.quiet(1200); await t.asked[1]!.answer({said: 'one'}); await t.quiet(500); await t.asked[2]!.answer('limit'); await t.quiet(1000); await t.said[0]!.end();
    expect(t.picture()).toMatchObject({show: 'talk', words: {far: {large: 'one'}}});
    await t.talk(640); await t.quiet(1200); await t.asked[3]!.answer({said: 'two'}); await t.quiet(1000);
    expect(t.asked).toHaveLength(4); expect(t.said.at(-1)!.text).toBe('two');
  });
  it('shows at once and says at last what waits behind voices that never stop', async () => {
    const t = await talk(); let n = 0;
    const voices = async (seconds: number) => { for (let i = 0; i < seconds; i++) { await t.quiet(500); while (n < t.asked.length) { await t.asked[n]!.answer({said: `number ${n}`}); n++; } await t.talk(500); } };
    await t.talk(1000); await voices(1);
    expect(t.picture()).toMatchObject({show: 'talk', words: {far: {large: 'number 0', fresh: true}}});
    await voices(26); expect(t.said).toHaveLength(0);
    await voices(8); expect(t.said.map(x => x.text)).toEqual(['number 0']);
  });
  it('does not start an old sentence in the middle of a word', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('offline'); await t.quiet(60_000);
    // B talks, thinks for a second, goes on
    await t.talk(3000); await t.quiet(900); await t.asked[1]!.answer({said: 'B so far', sentence: 'unknown'});
    await t.talk(1000); expect(t.asked).toHaveLength(3);
    expect(t.said).toHaveLength(0);
    await t.asked[2]!.answer({said: 'old A'}); await t.talk(320);
    expect(t.said.map(x => x.text)).toEqual([]);
  });
  it('says so when Try again fails too', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(2500);
    await t.talk(640); await t.quiet(1200); await t.asked[1]!.answer({said: 'second'}); await t.quiet(1000);
    await t.asked[0]!.answer('offline'); await t.said[0]!.end();
    expect(t.picture()).toMatchObject({show: 'stopped', why: 'offline'});
    await t.tap('resume'); await t.quiet(480); expect(t.asked).toHaveLength(3);
    await t.asked[2]!.answer('offline'); await t.quiet(500);
    expect(t.picture()).toMatchObject({show: 'stopped', why: 'offline'});
  });
  it('shows early words only when they are whole', async () => {
    const t = await talk(), s = speech(), a: Partial<Translation> = {said: 'I want it', sentence: 'unknown', speech: s.it};
    await t.talk(640); await t.quiet(2200); await t.talk(320);
    await t.asked[0]!.answer(a); s.more(3);
    expect(t.picture()).toMatchObject({words: {far: {}}}); expect(JSON.stringify(t.picture())).not.toContain('I want it');
    a.said = 'I want it only if it is under fifty'; s.more(9); s.end(); await t.settle(); await t.talk(5000);
    expect(t.picture()).toMatchObject({words: {far: {large: 'I want it only if it is under fifty'}}});
  });
  it('says the second person once though a call came at once', async () => {
    const yes: Translation = {from: 'ar', to: 'en', heard: 'إيه', said: 'Yes', sentence: 'complete'}, first: Translation = {from: 'en', to: 'ar', heard: 'Is it near', said: 'هي قريبة؟', sentence: 'complete'};
    const t = await talk(0, Infinity, [first, yes]), s = speech(); s.more(5);
    await t.talk(640); await t.quiet(800); await t.talk(320); await t.quiet(480);
    await t.asked.at(-1)!.answer({...first, sentence: 'unknown', speech: s.it}); await t.quiet(2000);
    t.take(); await t.settle(); await t.tap('resume'); s.end(); await t.settle(); await t.quiet(200);
    await t.played(1); await t.settle(); await t.quiet(64); await t.said[0]?.end(); await t.quiet(500); await t.said[1]?.end();
    expect(t.said.map(x => x.text)).toEqual(['Yes']);
  });
  it('leaves a translation being read while another is spoken to the other side', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(1900);
    await t.talk(640); await t.quiet(480);
    await t.asked[1]!.answer({from: 'ar', to: 'en', heard: 'b', said: 'B for the holder'}); await t.quiet(1500);
    await t.talk(640);
    await t.asked[0]!.answer({said: 'A for the far side'}); await t.talk(320);
    expect(t.picture()).toMatchObject({words: {near: {large: 'B for the holder', fresh: true}}});
    await t.quiet(480); await t.asked[2]!.answer({said: 'C'}); await t.quiet(1500);
    expect(t.said.map(x => x.text)).toEqual(['A for the far side']);
    expect(t.picture()).toMatchObject({words: {near: {large: 'B for the holder'}}});
  });
  it('lets the screen go dark again after End', async () => {
    const t = await talk(); expect(t.awake.on).toBe(true);
    await t.tap('end'); expect(t.awake.on).toBe(false);
  });
  it('keeps the last translation on the screen when somebody hums or laughs', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({said: 'الغرفة ٤١٢ في الدور الرابع، والفطور من سبع إلى عشر'}); await t.quiet(1500); await t.said[0]!.end();
    expect(t.picture()).toMatchObject({show: 'talk', words: {far: {large: 'الغرفة ٤١٢ في الدور الرابع، والفطور من سبع إلى عشر'}}});
    await t.quiet(500); await t.talk(320); await t.quiet(480); await t.asked[1]!.answer('unheard'); await t.quiet(2500);
    expect(t.picture()).toMatchObject({show: 'talk', unheard: true, words: {far: {large: 'الغرفة ٤١٢ في الدور الرابع، والفطور من سبع إلى عشر'}}});
    await t.talk(320); expect(t.picture()).not.toMatchObject({unheard: true});
  });
  it('keeps a one-word answer that repeats a one-word question', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({heard: 'Tomorrow?', said: 'بكرة؟'}); await t.quiet(1500); await t.said[0]!.end();
    await t.quiet(192); await t.talk(480); await t.quiet(480); await t.asked[1]!.answer({from: 'ar', to: 'en', heard: 'بكرة.', said: 'Tomorrow.'}); await t.quiet(2500);
    expect(t.said.map(s => s.text)).toEqual(['بكرة؟', 'Tomorrow.']);
  });
  it.each([320, 480])('never lets a one-word echo that comes %i ms late go back and forth', async late => {
    const t = await talk(); await t.talk(640); await t.quiet(480); await t.asked[0]!.answer({heard: 'Tomorrow?', said: 'بكرة؟'}); await t.quiet(1500);
    for (let spoken = 0; spoken < t.said.length && spoken < 6;) {
      const arabic = t.said[spoken]!.text === 'بكرة؟';
      await t.quiet(320); await t.said[spoken]!.end(); await t.quiet(late - 320); await t.talk(320); await t.quiet(480);
      await t.asked[++spoken]?.answer(arabic ? {from: 'ar', to: 'en', heard: 'بكرة؟', said: 'Tomorrow?'} : {heard: 'Tomorrow?', said: 'بكرة؟'}); await t.quiet(1500);
    }
    expect(t.said).toHaveLength(2);
  });
  it('still asks whoever was unclear while something else had failed', async () => {
    const t = await talk();
    await t.talk(640); await t.quiet(480); await t.asked[0]!.answer('failed'); await t.quiet(2000);
    await t.talk(640); await t.quiet(480); await t.asked[1]!.answer('unheard'); await t.quiet(2500);
    await t.tap('resume'); await t.quiet(500); await t.asked[2]!.answer({said: 'first'}); await t.quiet(500); await t.said[0]!.end(); await t.quiet(1000);
    expect(t.picture()).toMatchObject({show: 'talk', unheard: true});
  });
  it('asks a second listener when someone spoke for long and hardly a word was written down', () => {
    const some = {from: 'ar', to: 'en', heard: 'الغرفة جاهزة ويعني المفتاح عندي هنا', said: 'The room is ready, and the key is here with me at the desk.', sentence: 'complete'} as const;
    expect(stoppedShort(some, 9000)).toBe(true); expect(stoppedShort(some, 3500)).toBe(false);
    expect(stoppedShort({...some, heard: 'رقمي 0551234567', said: 'My number is 0551234567'}, 8000)).toBe(false); expect(stoppedShort({...some, heard: 'رقم 7'}, 8000)).toBe(true);
    const whole = {...some, said: some.said + ' Breakfast starts at seven and ends at ten. If you need extra towels, just call me any time.'};
    expect(missed(some, [whole], 9000)).toMatchObject([{said: whole.said}]);
    expect(missed(some, [{...some, said: some.said + ' Right.'}], 9000)).toEqual([]);
  });
  it('asks a second listener when most of a phone number was not said', () => {
    const cut = {from: 'en', to: 'ar', heard: "Yes, that's 248-555.0171", said: 'ايه، هذا ٢٤٨', sentence: 'complete'} as const, whole = {...cut, said: 'ايه، هذا ٢٤٨-٥٥٥-٠١٧١'};
    expect(stoppedShort(cut)).toBe(true); expect(missed(cut, [whole])).toMatchObject([{said: whole.said}]); expect(missed(cut, [cut])).toEqual([]);
    expect(stoppedShort(whole)).toBe(false); expect(stoppedShort({...cut, heard: '924 7391', said: 'تسعة اثنين أربعة سبعة ثلاثة تسعة واحد'})).toBe(false);
    expect(stoppedShort({...cut, heard: "It's 6934. 3308.", said: 'ثلاثة أربعة، ثلاثة ثلاثة، صفر ثمانية.'})).toBe(true);
    expect(stoppedShort({...cut, heard: "The hotel's number is 011-234-5678", said: 'رقم الفندق 011-234-56'})).toBe(true);
    expect(stoppedShort({...cut, heard: 'The hotel bill is ready at the branch on Tuesday, call 248-555-0171', said: 'الفاتورة جاهزة في الفندق في الفرع يوم الثلاثاء أثناء الإفطار، اتصل على ٢٤٨'})).toBe(true);
    expect(stoppedShort({...cut, heard: "It's 248-555-0171", said: 'ميتين وثمانية وأربعين، خمسمية وخمسة وخمسين'})).toBe(true);
    expect(stoppedShort({...cut, heard: 'Thank you so much, my number is 248-555-0171', said: 'ألف شكر، رقمي 248-555-01'})).toBe(true);
    expect(stoppedShort({...cut, heard: "It's 248-555-0171", said: 'ميتين وثمانية وأربعين، خمسمية وخمسة وخمسين، صفر واحد سبعة واحد'})).toBe(false);
    expect(stoppedShort({...cut, heard: 'My number is 0551234567, call me between nine and ten', said: 'رقمي 0551234، كلمني بين تسعة وعشرة'})).toBe(true);
    expect(stoppedShort({...cut, heard: 'Call me at 5 on 0551234567', said: 'كلمني الساعة خمسة على 0551234567'})).toBe(false);
    expect(stoppedShort({...cut, heard: 'Call me on Monday at 055-123-4567', said: 'اتصل علي يوم الاثنين 055-123-456'})).toBe(true);
    expect(stoppedShort({...cut, heard: 'At 10:30 call 055-123-4567', said: 'الساعة 10:30 اتصل على 055-123'})).toBe(true);
    expect(stoppedShort({...cut, heard: 'It is 10/20/1971.', said: 'التاريخ هو 20 أكتوبر 1971.'})).toBe(false);
    // The words around the number don't make up for its digits.
    expect(stoppedShort({...cut, heard: 'Sure, call my phone number 248-555-0171 tomorrow morning', said: 'أكيد، اتصل على رقم جوالي ٢٤٨ بكرة الصبح لو سمحت'})).toBe(true);
  });
});
