/**
 * Plays recordings through the whole app at the speed of life, with the real Google. Only the microphone, the
 * loudspeaker and the screen are stand-ins. It uses the free allowance, so it is run by hand and never by the tests.
 *
 * node bench/live.ts <clips dir> <results.json> [how many at once]
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {App} from '../src/app/app.ts';
import type {Picture, Sound, Tap} from '../src/app/contract.ts';
import {Journal} from '../src/app/journal.ts';
import {LiveInterpreter} from '../src/app/live.ts';
import type {Refusal} from '../src/app/server.ts';
import type {Translation} from '../src/conversation/conversation.ts';
import {FRAME, FRAME_MS, VoiceModel} from '../src/listening/voice.ts';
import {WAV_HEADER, writeWavHeader} from '../src/server/backup.ts';
import {geminiToken} from '../src/server/gemini-token.ts';
import {gemini} from '../src/server/gemini.ts';
import {PlaybackLine} from '../src/sound/line.ts';

const [dir, results, lanes = '2'] = process.argv.slice(2) as [string, string, string?];
/** Never printed. */
const key = /^GEMINI_API_KEY=[ \t]*"?([^"\r\n]*?)"?[ \t\r]*$/m.exec(readFileSync('.env.local', 'utf8'))![1]!;
const RATE = 16_000, LEAD = 1000, PAIR = ['ar', 'en'] as ['ar', 'en'];
Object.assign(globalThis, {addEventListener() {}, removeEventListener() {}});
Object.assign(Uint8Array.prototype, {toBase64(this: Uint8Array) { return Buffer.from(this.buffer, this.byteOffset, this.byteLength).toString('base64'); }});
const file = readFileSync('public/models/silero_vad_16k.safetensors'), model = file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer;

let held: ReturnType<typeof geminiToken> | undefined;
/** One pass serves several clips, but never an old one: it opens connections for ten minutes. */
let minted = 0;
const pass = async () => { if (Date.now() - minted > 300_000) { held = undefined; minted = Date.now(); } const token = await (held ??= geminiToken(key, PAIR, Date.now(), (process.env.VOICE ?? 'woman') as 'woman')); if (typeof token === 'string') { held = undefined; throw token; } return {...token, now: Date.now()}; };
async function backup(samples: Int16Array): Promise<Translation> {
  const wav = new Uint8Array(WAV_HEADER + samples.byteLength);
  wav.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), WAV_HEADER); writeWavHeader(wav);
  const answer = await gemini(key, wav, PAIR);
  if (typeof answer === 'string') throw answer satisfies Refusal;
  return answer;
}

/** The second listener, as the phone would ask for it. A minute allows eight. */
let checks: number[] = [];
async function check(samples: Int16Array) {
  checks = checks.filter(at => Date.now() - at < 60_000);
  if (checks.push(Date.now()) > 8) return [];
  for (let tries = 0; tries < 2; tries++) try { const {also = [], ...first} = await backup(samples); return [first, ...also]; } catch { /* Asked once more, as the server does. */ }
  return [];
}

/** Where the last sound of any strength ends, in milliseconds. A quiet recording is measured against its own loudest parts. */
function ending(pcm: Int16Array) {
  const loud = Array.from({length: Math.floor(pcm.length / 800)}, (_, i) => Math.sqrt(pcm.subarray(i * 800, i * 800 + 800).reduce((sum, v) => sum + v * v, 0) / 800));
  const enough = Math.min(250, ([...loud].sort((x, y) => x - y).at(-3) ?? 0) / 8);
  return (loud.findLastIndex(l => l > enough) + 1) * 50 || pcm.length / 16;
}

type Answer = {heard: string; said: string; from: string; standIn: boolean; /** Milliseconds after the last word that it began. Negative: too early. */ began: number; /** The same, until a sound leaves the loudspeaker: ALO's own waiting and Google's silence before the first word count too. */ audible?: number};
async function play(id: string) {
  const bytes = readFileSync(`${dir}/${id}.pcm`), clip = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), last = LEAD + ending(clip);
  const all = Int16Array.from({length: clip.length + 45 * RATE}, () => (Math.random() - .5) * 8);
  clip.forEach((v, i) => { all[LEAD * 16 + i] = v; });
  let picture: Picture | undefined, tap: (tap: Tap) => void = () => {}, onFrame: Parameters<Sound['onFrame']>[0] = () => {}, onPlayed: (turn: number) => void = () => {}, now = 0;
  /** What the second listener found missing, said afterwards. */
  const added: string[] = [];
  const made: Translation[] = [], answers: (Omit<Answer, 'heard' | 'said' | 'standIn'> & {t: Translation; sound: number})[] = [], notes: string[] = [];
  const began = (t: Translation) => { let a = answers.find(x => x.t === t); if (!a) answers.push(a = {t, from: t.from, began: Math.round(now - last), sound: 0}); return a; };
  const line = new PlaybackLine(48_000, turn => setTimeout(() => onPlayed(turn), 0)), out = new Float32Array(FRAME * 3), playing: {turn: number; t: Translation}[] = [];
  const sound: Sound = {
    onFrame: l => { onFrame = l; }, onInterrupted: () => {}, onAble: () => {}, onPlayed: l => { onPlayed = l; }, heard: (from, until) => all.slice(from * 16, until * 16),
    play: (turn, samples, rate) => { const t = made.find(m => m.speech?.pieces.some(p => p.buffer === samples.buffer)); if (t) { began(t).sound += samples.length; playing.push({turn, t}); } line.add(turn, samples, rate); },
    endPlay: turn => line.end(turn), stopPlay: () => line.clear(), close: () => {}, resume: async () => {},
  };
  const live = new LiveInterpreter(pass, backup, check, PAIR), interpret = live.interpret;
  live.interpret = async (...a) => { const t = await interpret(...a); made.push(t); return t; };
  const journal = new Journal(), note = journal.note.bind(journal);
  journal.note = (what, ms) => { notes.push(`${Math.round(now - last)} ${what}`); note(what, ms); };
  const app = new App({
    screen: {draw: p => { picture = p; }, level: () => {}, onTap: l => { tap = l; }}, journal, near: 'en', by: 'google', swap: () => {}, pace: () => (process.env.PACE ?? 'normal') as 'normal', server: {isIn: async () => true, enter: async () => ({in: true})},
    interpreter: live, voice: {unlock: () => {}, stop: () => {}, say: async text => { const t = made.findLast(m => m.said.endsWith(text)); if (t) began(t); else added.push(text); return true; }},
    openSound: async () => sound, keepAwake: () => {}, loadModel: async () => new VoiceModel(model),
  });
  await app.open(); tap('start');
  // The first connection takes a second or two, as it does after a tap.
  await new Promise(resolve => setTimeout(resolve, 1500));
  const start = performance.now(), frame = new Float32Array(FRAME);
  for (let calm = 0; now < all.length / 16 - 100 && calm < 1500; now += FRAME_MS) {
    const wait = start + now + FRAME_MS - performance.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    for (let i = 0; i < FRAME; i++) frame[i] = all[now * 16 + i]! / 32768;
    onFrame(frame, now, false);
    line.fill(out);
    const loud = out.findIndex(v => Math.abs(v) > .01), next = loud < 0 ? undefined : answers.find(a => a.audible === undefined && playing.some(p => p.t === a.t));
    if (next) next.audible = Math.round(now + FRAME_MS + loud / 48 - last);
    const busy = picture?.show === 'talk' && !!(picture.coming || picture.talking || picture.speaking);
    calm = now > last + 2500 && !busy ? calm + FRAME_MS : 0;
    if (picture?.show === 'stopped') calm = now > last + 2500 ? 1500 : 0;
  }
  tap('end');
  return {answers: answers.map(({t, sound: samples, ...a}): Answer & {seconds: number} => ({...a, heard: t.heard, said: t.said, standIn: !!t.standIn, seconds: +(samples / 24_000).toFixed(1)})), added, notes};
}

const clips = JSON.parse(readFileSync(`${dir}/clips.json`, 'utf8')) as {id: string; seconds: number}[], rows: object[] = [], queue = [...clips].sort((a, b) => b.seconds - a.seconds);
await Promise.all(Array.from({length: Number(lanes)}, async () => {
  for (let clip = queue.shift(); clip; clip = queue.shift()) { rows.push({...clip, ...await play(clip.id)}); writeFileSync(results, JSON.stringify(rows)); }
}));
console.log('finished', rows.length);
process.exit(0);
