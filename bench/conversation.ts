/**
 * Two people talk through the real app code, faster than life. Real recorded speech goes through the real voice
 * detector; the app's own live interpreter listens. Google, the backup
 * and the loudspeaker are stand-ins that know exactly which words were in the sound they got.
 * It says nothing about translation quality, echo, or a real phone.
 *
 * node bench/conversation.ts <scenario> [minutes] [arabic clips dir] [english clips dir]
 */
import {readFileSync} from 'node:fs';
import {mock} from 'node:test';
import {App} from '../src/app/app.ts';
import type {Picture, Sound, Tap} from '../src/app/contract.ts';
import {Journal} from '../src/app/journal.ts';
import {LIVE_RATE, LiveInterpreter} from '../src/app/live.ts';
import type {Refusal} from '../src/app/server.ts';
import type {Language, Translation} from '../src/conversation/conversation.ts';
import {FRAME, FRAME_MS, VoiceModel} from '../src/listening/voice.ts';

type Scenario = {
  about: string;
  /** Milliseconds until the first sound after asking. Google took 100 to 500 on the deployed app. */
  takes: number;
  /** Loudness of room noise, as a share of full scale. */
  noise?: number;
  /** When the next person starts: after hearing the translation, or one time in three during it, before it, or at once. */
  next: 'after' | 'during' | 'early' | 'quick' | 'instant';
  /** Every so many seconds, for so many seconds, this goes wrong. */
  trouble?: {why: Refusal | 'call' | 'google'; every: number; lasts: number};
  /** Share of Google's answers that break off halfway. */
  breaks?: number;
};
const scenarios: Record<string, Scenario> = {
  calm: {about: 'people take turns', takes: 400, next: 'after'},
  over: {about: 'the next person starts while the translation is playing', takes: 400, next: 'during'},
  early: {about: 'the next person starts before the translation is spoken', takes: 400, next: 'early'},
  instant: {about: 'the next person answers 0.25 s after the recording ends', takes: 400, next: 'instant'},
  quick: {about: 'the next person answers 0.7 s after the recording ends', takes: 400, next: 'quick'},
  noise: {about: 'a noisy room', takes: 400, next: 'after', noise: .008},
  slow: {about: 'Google takes 3 s', takes: 3000, next: 'after'},
  offline: {about: 'the connection drops for 20 s, every 90 s', takes: 400, next: 'after', trouble: {why: 'offline', every: 90, lasts: 20}},
  limit: {about: 'the free limit is used up for 60 s, every 3 minutes', takes: 400, next: 'after', trouble: {why: 'limit', every: 180, lasts: 60}},
  refused: {about: 'Google refuses for 60 s, every 2 minutes, and the backup works', takes: 400, next: 'after', trouble: {why: 'google', every: 120, lasts: 60}},
  breaks: {about: 'one answer in four breaks off halfway', takes: 400, next: 'during', breaks: .25},
  call: {about: 'a phone call takes the microphone for 15 s, every 90 s', takes: 400, next: 'after', trouble: {why: 'call', every: 90, lasts: 15}},
};

const [name = 'calm', minutes = '3', ar = '.lab/clips/tune-acw', en = '.lab/clips/tune-en'] = process.argv.slice(2);
const scenario = scenarios[name]!, end = Number(minutes) * 60_000;
let seed = 11;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;

type Word = {text: string; from: number; until: number};
type Clip = {language: Language; sound: Int16Array; words: Word[]};
const read = (dir: string, file: string) => JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
const pcm = (dir: string, id: string) => { const b = readFileSync(`${dir}/${id}.pcm`); return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const arabic: Clip[] = (read(ar, 'words.json') as {id: string; words: {t: string; s: number; e: number}[]}[]).filter(c => c.words.length)
  .map(({id, words}) => ({language: 'ar', sound: pcm(ar, id), words: words.map(w => ({text: w.t.trim(), from: w.s * 1000, until: w.e * 1000}))}));
const english: Clip[] = (read(en, 'clips.json') as {id: string; words: {word: string; start: number; end: number}[]}[]).filter(c => c.words.length).slice(0, 80)
  .map(({id, words}) => ({language: 'en', sound: pcm(en, id), words: words.map(w => ({text: w.word, from: w.start * 1000, until: w.end * 1000}))}));

/** `loud` is false where the recording is silent: some labels point at nothing. */
type Said = Word & {language: Language; clip: number; heard: number; loud: boolean};
/** Every word anyone said, in microphone time. */
const said: Said[] = [];
const clips: {first: number; last: number}[] = [];
/** The microphone was open for two seconds before the app was ready to listen. */
let now = 2000 - 2000 % 32, wall = 0, wrong = false, playing = false, helped = 0, played = 0, talkedOver = 0, mixed = 0, turns = 0, taps = 0;
let picture: Picture | undefined, tap: (tap: Tap) => void = () => {}, back: (() => void) | undefined, coming: Promise<void> | undefined;
const waits: number[] = [];
let onFrame: Parameters<Sound['onFrame']>[0] = () => {}, onInterrupted: Parameters<Sound['onInterrupted']>[0] = () => {};
const ranges = new WeakMap<Int16Array, [number, number]>();
const inside = (from: number, until: number) => said.filter(w => (w.from + w.until) / 2 >= from && (w.from + w.until) / 2 <= until);

mock.timers.enable({apis: ['setTimeout', 'Date']});
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const online = new EventTarget();
Object.assign(globalThis, {addEventListener: online.addEventListener.bind(online), removeEventListener: online.removeEventListener.bind(online)});

const sound: Sound = {
  onFrame: listener => { onFrame = listener; }, onInterrupted: listener => { onInterrupted = listener; }, onAble: () => {}, onPlayed: listener => { onPlayed = listener; },
  // Each sample says when it was heard, so whoever gets the sound can tell which words are in it.
  heard: (from, until) => { const samples = new Int16Array((until - from) * 16); for (let i = 0; i < samples.length; i++) { const ms = from + (i >> 4); samples[i] = i & 1 ? ms >> 15 : ms & 0x7fff; } if (now - from > 180_000) throw new Error('overwritten'); ranges.set(samples, [from, until]); return samples; },
  play: (turn, samples) => { queue.push({turn, samples, at: 0}); }, endPlay: turn => { queue.push({turn}); }, stopPlay: () => { queue.length = 0; }, close: () => {},
  // As the real one: alone it never takes the microphone from a call, and whoever asks twice waits for the same answer.
  resume: alone => alone ? Promise.reject('no-microphone') : coming ??= new Promise<void>(resolve => { back = () => { coming = undefined; resolve(); }; }),
};

/** The interpreter's own voice, waiting to be played. Without samples, the turn is over. */
const queue: {turn: number; samples?: Int16Array; at?: number}[] = [];
let onPlayed: (turn: number) => void = () => {};
/** What Google said, one entry for each answer. Its sound carries the number of the answer and of the piece. */
const spoken: {words: Said[]; pieces: number; began: number}[] = [];
const PIECE = 250, reads = (from: number, until: number, words: Said[]) => {
  const language = words.filter(w => w.language === 'ar').length * 2 >= words.length ? 'ar' : 'en', last = words.at(-1)!;
  return {language, to: language === 'ar' ? 'en' : 'ar', said: `${language === 'ar' ? 'said' : 'قال'} ${from} ${until}`,
    whole: said.findLast(w => w.clip === last.clip) === last && last.from + 5 > (planned.get(last.clip) ?? 0)};
};

/** Google, as measured: a second or more to connect, half a second to answer, speech in pieces, and a line that closes when idle. */
class Google {
  static readonly OPEN = 1;
  static open = 0;
  static most = 0;
  readyState = 0; binaryType = '';
  onopen = () => {}; onclose: (e: {code: number}) => void = () => {}; onmessage: (e: {data: string}) => void = () => {};
  private readonly got: [number, number][] = [];
  private last = now;
  constructor() {
    Google.most = Math.max(Google.most, ++Google.open);
    setTimeout(() => { if (this.readyState) return; if (this.down()) return; this.readyState = 1; this.onopen(); this.say({setupComplete: {}}); this.idle(); }, 1000 + random() * 600);
  }
  /** Whether trouble has closed the line. */
  down() {
    const why = wrong && scenario.trouble!.why;
    if (!why || why === 'call') return false;
    this.drop(why === 'offline' ? 1006 : 1011); return true;
  }
  drop(code: number) { if (this.readyState === 3) return; this.readyState = 3; Google.open--; this.onclose({code}); }
  close() { if (this.readyState !== 3) { this.readyState = 3; Google.open--; } }
  private idle() { if (this.readyState !== 1) return; if (now - this.last > 120_000) return this.drop(1000); setTimeout(() => { if (!this.down()) this.idle(); }, 1000); }
  private say(message: object) { if (this.readyState === 1) this.onmessage({data: JSON.stringify(message)}); }
  send(text: string) {
    this.last = now;
    const {realtimeInput: r} = JSON.parse(text) as {realtimeInput?: {audio?: {data: string}; activityEnd?: object}};
    if (r?.audio) {
      const b = Buffer.from(r.audio.data, 'base64'), at = (i: number) => b.readInt16LE(i * 2) + (b.readInt16LE(i * 2 + 2) << 15), from = at(0), until = from + b.length / 32, before = this.got.at(-1);
      if (before && before[1] !== from) throw new Error(`a gap or an overlap in the sound: ${before[1]} then ${from}`);
      this.got.push([from, until]);
    }
    if (r?.activityEnd) void this.answer();
  }
  private async answer() {
    // It translates one person: whoever spoke first (docs/measurements.md).
    const from = this.got[0]?.[0] ?? 0, until = this.got.at(-1)?.[1] ?? 0, all = inside(from, until), words = all.filter(w => w.language === all[0]!.language);
    await wait(scenario.takes * (.7 + random() * .6));
    if (!words.length) return this.say({serverContent: {turnComplete: true}});
    const {said: text, whole} = reads(from, until, words), pieces = Math.max(3, Math.round(.7 * (until - from) / PIECE)), id = spoken.push({words, pieces, began: 0}) - 1;
    const breaks = random() < (scenario.breaks ?? 0) ? Math.floor(pieces * random()) : Infinity;
    this.say({serverContent: {inputTranscription: {text: words.map(w => w.text).join(' ')}}});
    // How often it called more_to_come on real pauses and endings (docs/measurements.md).
    if (random() < (whole ? .14 : .37)) this.say({toolCall: {functionCalls: [{name: 'more_to_come'}]}});
    for (let i = 0; i < pieces; i++) {
      if (i > breaks) return this.drop(1006);
      const sound = new Int16Array(PIECE * LIVE_RATE / 1000).map((_, n) => n & 1 ? i : id);
      this.say({serverContent: {...i ? {} : {outputTranscription: {text}}, modelTurn: {parts: [{inlineData: {data: Buffer.from(sound.buffer).toString('base64')}}]}}});
      await wait(PIECE * .8);
    }
    this.say({serverContent: {turnComplete: true}});
  }
}
Object.assign(globalThis, {WebSocket: Google});

/** One frame's worth of the interpreter's voice comes out of the loudspeaker. */
function loudspeaker() {
  let left = FRAME_MS * LIVE_RATE / 1000;
  const sounding = queue.some(q => q.samples);
  while (queue.length && left > 0) {
    const [first] = queue as [typeof queue[0]];
    if (!first.samples) { queue.shift(); onPlayed(first.turn); continue; }
    const id = first.samples[0]!, piece = first.samples[1]!, answer = spoken[id]!, step = Math.min(left, first.samples.length - first.at!);
    if (!first.at && !answer.began) { answer.began = now; turns++; overlaps(answer.words); }
    first.at! += step; left -= step;
    if (first.at === first.samples.length) { queue.shift(); if (piece === answer.pieces - 1) credit(answer.words, answer.began); }
  }
  if (sounding) played = now;
  playing = sounding || voiceOn;
}
let voiceOn = false;
function overlaps(words: Said[]) {
  if (clip && now > clip.at + clip.clip.words[0]!.until && now < clip.at + clip.clip.words.at(-1)!.from) talkedOver++;
  if (new Set(words.map(w => w.language)).size > 1) mixed++;
}
function credit(words: Said[], began: number) {
  for (const word of words) if (!word.heard++ && clips[word.clip]!.last === said.indexOf(word)) waits.push(began - word.until);
}

/** Hears everyone. Of what the other person said, it gives the stretch of time, so that the voice can be credited with those words. */
async function check(samples: Int16Array): Promise<Translation[]> {
  const [from, until] = ranges.get(samples)!;
  await wait(1500 * (.7 + random() * .6));
  const runs: Said[][] = [];
  for (const w of inside(from, until)) if (runs.at(-1)?.[0]!.language === w.language) runs.at(-1)!.push(w); else runs.push([w]);
  return runs.map(words => { const {language, to, said: text} = reads(words[0]!.from, words.at(-1)!.until, words); return {from: language, to, heard: words.map(w => w.text).join(' '), said: text, sentence: 'complete'}; });
}

async function backup(samples: Int16Array, signal: AbortSignal): Promise<Translation> {
  const [from, until] = ranges.get(samples)!;
  await wait(1500 * (.7 + random() * .6));
  signal.throwIfAborted();
  if (wrong && !['call', 'google'].includes(scenario.trouble!.why)) throw scenario.trouble!.why;
  helped++;
  const words = inside(from, until);
  if (!words.length) throw 'unheard' satisfies Refusal;
  const {language, to, said: text, whole} = reads(from, until, words);
  // On real pauses the words read as complete about half the time (docs/measurements.md).
  return {from: language, to, heard: words.map(w => w.text).join(' '), said: text, sentence: random() < (whole ? .9 : .5) ? 'complete' : 'middle'};
}
/** When each person's last word will begin. */
const planned = new Map<number, number>();

let stopVoice: () => void = () => {};
const voice = {
  unlock: () => {}, stop: () => stopVoice(),
  async say(text: string, _: Language, heard: (progress: number) => void) {
    const [from, until] = text.split(' ').slice(1).map(Number) as [number, number], words = inside(from, until), began = now;
    turns++; overlaps(words);
    voiceOn = playing = true;
    let cut = false;
    await Promise.race([wait(Math.max(600, .7 * (until - from))), new Promise<void>(resolve => { stopVoice = () => { cut = true; resolve(); }; })]);
    voiceOn = playing = false; played = now; heard(1);
    if (cut) return true;
    credit(words, began);
    return true;
  },
};

const journal = new Journal(), log: string[] = [], note = journal.note.bind(journal);
journal.note = (what, ms) => { log.push(what); if (process.env.TRACE && wall > end - 60_000) console.log((wall / 1000).toFixed(1), what, ms ?? ''); note(what, ms); };
const model = readFileSync('public/models/silero_vad_16k.safetensors');
const app = new App({
  screen: {draw: p => { picture = p; }, level: () => {}, onTap: listener => { tap = listener; }},
  journal, near: 'en', by: 'google', swap: () => {}, pace: () => 'normal', server: {isIn: async () => true, enter: async () => ({in: true})}, interpreter: new LiveInterpreter(async () => { if (wrong && scenario.trouble!.why === 'offline') throw 'offline'; const at = Date.now(); return {token: 'pass', model: 'm', now: at, openBefore: at + 600_000}; }, backup, check, ['ar', 'en']), voice, openSound: async () => sound, keepAwake: () => {},
  loadModel: async () => new VoiceModel(model.buffer.slice(model.byteOffset, model.byteOffset + model.length) as ArrayBuffer),
});
const settle = () => new Promise(resolve => setImmediate(resolve));
await app.open(); tap('start'); await settle(); await settle();

let clip: {clip: Clip; at: number; id: number} | undefined, side = 0, quietFrom = 0, stopped = 0;
const used = [0, 0], frame = new Float32Array(FRAME), {trouble} = scenario;
const memory = () => { globalThis.gc?.(); return process.memoryUsage().heapUsed / 1e6; };
const before = memory(), started = performance.now();

/** Where the sound of a word really is. Labels are often too wide, and some point at silence. */
function sounded(sound: Int16Array, {from, until}: Word): [number, number] | null {
  const loud: number[] = [];
  for (let t = Math.max(0, from); t < until; t += 20) {
    const part = sound.subarray(t * 16, (t + 20) * 16);
    if (Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / Math.max(1, part.length)) > 150) loud.push(t);
  }
  return loud.length > 1 ? [loud[0]!, loud.at(-1)! + 20] : null;
}

/** Puts the next person's recording on the timeline, if it is their moment. */
function begin() {
  const pending = picture?.show === 'talk' && (picture.coming || picture.talking || picture.speaking), quiet = now - quietFrom;
  const calm = !playing && !pending && now - Math.max(played, quietFrom) > 1200;
  const hasty = clips.length % 3 === 1, {next} = scenario;
  const go = calm || hasty && (next === 'early' ? quiet > 2600 : next === 'quick' ? quiet > 700 : next === 'instant' ? quiet > 250 : next === 'during' && playing && random() < .03);
  if (clips.length && !go && quiet < 25_000) return;
  const list = side ? english : arabic, chosen = list[used[side]!++ % list.length]!;
  side = 1 - side;
  clip = {clip: chosen, at: now, id: clips.length};
  clips.push({first: said.length, last: said.length + chosen.words.length - 1});
  planned.set(clip.id, now + chosen.words.at(-1)!.from);
}

/** The microphone hears one frame. A word counts as said once it has begun. */
function hear() {
  if (!clip && wall < end) begin();
  for (let i = 0; i < FRAME; i++) frame[i] = (random() - .5) * 2 * (scenario.noise ?? .0004);
  if (clip) {
    const {clip: {sound, words, language}, at, id} = clip, offset = (now - at) * 16;
    for (let i = 0; i < FRAME; i++) frame[i]! += (sound[offset + i] ?? 0) / 32768;
    for (const w of words) if (at + w.from >= now && at + w.from < now + FRAME_MS) {
      const place = sounded(sound, w), [from, until] = place ?? [w.from, w.until];
      said.push({text: w.text, from: at + from, until: at + until, language, clip: id, heard: 0, loud: !!place});
    }
    if (offset + FRAME >= sound.length) { clip = undefined; quietFrom = now; }
  }
  now += FRAME_MS;
  loudspeaker();
  onFrame(frame, now - FRAME_MS, playing);
}

// Quiet at the end, longer than any limit lasts, lets everything still waiting be spoken.
for (let quiet = 0; quiet < 150_000; wall += FRAME_MS) {
  quiet = wall < end || clip ? 0 : quiet + FRAME_MS;
  const bad = !!trouble && wall < end && wall % (trouble.every * 1000) >= (trouble.every - trouble.lasts) * 1000;
  if (bad !== wrong) {
    wrong = bad;
    if (trouble!.why === 'call' && bad) {
      // What is said during a call never reaches ALO, so it is not counted.
      for (const w of said.slice(-3)) if (w.until > now) w.loud = false;
      if (clip) { clips[clip.id]!.last = said.length - 1; clip = undefined; quietFrom = now; }
      onInterrupted('call');
    }
    if (trouble!.why === 'call' && !bad) { tap('resume'); taps++; await settle(); back?.(); }
    if (trouble!.why === 'offline' && !bad) online.dispatchEvent(new Event('online'));
  }
  if (!(wrong && trouble!.why === 'call')) hear();
  mock.timers.tick(FRAME_MS);
  // Someone looks at a stopped screen for ten seconds, then taps.
  stopped = picture?.show === 'stopped' && picture.why !== 'interrupted' ? stopped + FRAME_MS : 0;
  if (stopped > 10_000) { tap('resume'); taps++; stopped = 0; }
  await settle();
}

const lost = said.filter(w => !w.heard && w.loud), again = said.filter(w => w.heard > 1), at = (q: number) => Math.round(waits.sort((a, b) => a - b)[Math.floor(waits.length * q)] ?? NaN);
const count = (what: string) => log.filter(l => l === what).length;
console.log(`${name.padEnd(8)} ${scenario.about}`);
console.log(`         ${minutes} min, ${clips.length} people's turns, ${said.length} words | lost ${lost.length} | repeated ${again.length} | spoke over someone ${talkedOver} | two people in one turn ${mixed} of ${turns}`);
console.log(`         last word to voice: median ${at(.5)} ms, p90 ${at(.9)} ms | asked ${count('sent')}, by the backup ${helped} | broke off and said again ${count('broke')} | connections at once ${Google.most} | stopped screens tapped ${taps} | memory ${(memory() - before).toFixed(1)} MB | took ${((performance.now() - started) / 1000).toFixed(0)} s`);
if (process.env.SHOW) for (const w of lost) console.log(`         lost: ${w.text} (clip ${w.clip}, ${Math.round(w.from)}-${Math.round(w.until)})`);
process.exit(0);
