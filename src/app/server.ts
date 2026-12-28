import type {Language, Translation, Trouble} from '../conversation/conversation.ts';
import type {Settings} from './contract.ts';

/** `locked` means the passcode is needed again. */
export type Refusal = Trouble | 'locked';
export type Entry = {in: boolean; wrong?: boolean; waitSeconds?: number};
/** Rejects with a `Refusal`, or with an AbortError if it was dropped. */
export type Interpret = (samples: Int16Array, signal: AbortSignal) => Promise<Translation>;
/**
 * Where a turn is in the microphone's memory. `clear` when it was surely a voice, so hearing no words in it is a mistake.
 * `asking` is called when the wait at the pause is over.
 */
export type Place = {from: number; until: number; clear: boolean; asking(): void};
/** Opens connections to Google for a few minutes. Times are the server's. */
export type Pass = {token: string; model: string; openBefore: number; now: number};

/** Turns speech into its translation, and may listen while the person is still talking. */
export type Interpreter = {
  /** Called at once when someone pauses. It waits a little first: most pauses are over soon, and then it is aborted. */
  interpret(samples: Int16Array, signal: AbortSignal, place: Place): Promise<Translation>;
  /** Everyone who spoke in this sound, in order. It may hear a second person whom `interpret` left out. */
  check(samples: Int16Array): Promise<Translation[]>;
  /** The conversation has begun. `heard` reads the microphone's memory. */
  begin(heard: (from: number, until: number) => Int16Array): void;
  /** The present turn begins at `from`, its sound a little earlier, at `start`. Without them, nobody is talking. */
  follow(from?: number, start?: number): void;
  /** The microphone has been heard up to here. */
  hear(now: number): void;
  /** Nobody can be heard for now. Lets go of connections others could use, but finishes what was asked. */
  leave(): void;
  close(): void;
};

/** Most pauses end within this. Waiting it out saves the free allowance for real ones. */
export const SETTLE = 220;
/** An interpreter that hears each turn only once it is over. */
export const afterwards = (interpret: Interpret): Interpreter => ({
  async interpret(samples, signal, {asking}) { await pause(SETTLE, signal); asking(); return interpret(samples, signal); },
  async check() { return []; },
  begin() {}, follow() {}, hear() {}, leave() {}, close() {},
});

export async function pass(a: Language, b: Language, voice: Settings['voice']): Promise<Pass> {
  let answer: Response;
  try {
    answer = await fetch('/api/gemini-token', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({from: a, to: b, voice}), signal: AbortSignal.timeout(8000)});
  } catch { throw 'offline' satisfies Refusal; }
  if (answer.ok) return answer.json() as Promise<Pass>;
  throw (answer.status === 401 ? 'locked' : answer.status === 429 ? 'limit' : 'failed') satisfies Refusal;
}

/** Waits before trying a lost connection again. */
const AGAIN = [600, 1500, 4000];
/** One try, and all of them together. Nobody waits longer than this in silence, but for the time a slow line needs to send the sound. */
const PATIENCE = 25_000, LONGEST = 45_000;
/** A slow line: half a megabit a second, as bytes in a millisecond. */
const SLOW = 64;
/** For small questions to our own server. */
const SOON = 10_000;
/** The server asks a second listener twice, for 5 seconds each. */
const TWICE = 13_000;
/** A limit that passes this soon is waited out. A longer one is said. */
const SHORT_WAIT = 65;

export async function isIn(): Promise<boolean> {
  const answer = await fetch('/api/me', {cache: 'no-store', signal: AbortSignal.timeout(SOON)});
  if (answer.status === 451) throw 'away';
  if (!answer.ok) throw new Error();
  return (await answer.json() as Entry).in;
}

export async function enter(passcode: string): Promise<Entry> {
  const answer = await fetch('/api/enter', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({passcode}), signal: AbortSignal.timeout(SOON)});
  if (answer.status === 451) throw 'away';
  if (answer.status !== 200 && answer.status !== 401 && answer.status !== 429) throw new Error();
  return answer.json() as Promise<Entry>;
}

/** The backup interpreter: sends one turn, gets it back translated. */
export const backup = (a: Language, b: Language, wait = pause): Interpret => async (samples, signal) => {
  const body = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength) as Uint8Array<ArrayBuffer>;
  const began = Date.now(), sending = Math.ceil(samples.byteLength / SLOW), late = (next: number) => Date.now() - began + next + PATIENCE > LONGEST + sending;
  for (let attempt = 0; ; attempt++) {
    let answer: Response, sent: {trouble?: Trouble; waitSeconds?: number} & Partial<Translation>;
    // AbortSignal.any does the same, but iPhones before iOS 17.4 don't have it.
    const work = new AbortController(), stop = () => work.abort(signal.reason), timer = setTimeout(() => work.abort(new DOMException('', 'TimeoutError')), PATIENCE + sending);
    signal.addEventListener('abort', stop);
    if (signal.aborted) stop();
    try {
      answer = await fetch(`/api/backup?languages=${a},${b}`, {method: 'POST', body, signal: work.signal});
      // An error page is no answer, but it is not a lost connection either.
      sent = await answer.json().catch(problem => { if (answer.ok || !(problem instanceof SyntaxError)) throw problem; return {trouble: 'failed'}; }) as typeof sent;
    } catch (error) {
      signal.throwIfAborted();
      // Running out of time says nothing about the connection.
      if (attempt >= AGAIN.length || late(AGAIN[attempt]!)) throw (error instanceof DOMException && error.name === 'TimeoutError' ? 'failed' : 'offline') satisfies Refusal;
      await wait(AGAIN[attempt]!, signal);
      continue;
    } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
    if (answer.ok) return sent as Translation;
    if (answer.status === 401) throw 'locked' satisfies Refusal;
    const seconds = sent.waitSeconds ?? 0;
    if (sent.trouble === 'limit' && seconds > 0 && seconds <= SHORT_WAIT && !attempt) await wait(seconds * 1000, signal);
    else if (sent.trouble === 'failed' && answer.status >= 500 && !attempt && !late(AGAIN[0]!)) await wait(AGAIN[0]!, signal);
    else throw sent.trouble ?? 'failed';
  }
};

/** Asks who spoke in a turn. Only a second opinion: without an answer, nothing changes. */
export const check = (a: Language, b: Language) => async (samples: Int16Array): Promise<Translation[]> => {
  const body = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength) as Uint8Array<ArrayBuffer>;
  const answer = await fetch(`/api/backup?check&languages=${a},${b}`, {method: 'POST', body, signal: AbortSignal.timeout(TWICE + Math.ceil(samples.byteLength / SLOW))});
  if (!answer.ok) return [];
  const {also = [], ...first} = await answer.json() as Translation;
  return [first, ...also];
};

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() { signal.removeEventListener('abort', stop); resolve(); }
    function stop() { clearTimeout(timer); reject(signal.reason as Error); }
    signal.addEventListener('abort', stop, {once: true});
  });
}
