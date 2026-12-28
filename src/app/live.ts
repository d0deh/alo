import type {Language, Speech, Translation} from '../conversation/conversation.ts';
import {direction, isUnclear, letters, writtenIn, spokenIn, strays, telling} from '../conversation/script.ts';
import {pause, SETTLE, type Interpret, type Interpreter, type Pass, type Refusal} from './server.ts';

const GOOGLE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=';
/** What Google speaks in. */
export const LIVE_RATE = 24_000;
/** Sound goes out in pieces of about this many milliseconds. */
const PIECE = 96;
/** Longer pieces are cut, so that no single message is slow to make. */
const MOST = 1000;
/** Asking ends what a connection can hear, so it waits for a real pause: 0.8 seconds, with what the listener has already waited. */
const REAL_PAUSE = 600;
/** Whether a sentence is unfinished, and what was heard, is known this soon after the first words. */
const VERDICT = 300;
/** A translation may begin with a foreign name, but not one this many letters long. */
const NAME = 16;
/** Google starts to answer within about half a second. Later than this, the backup is asked. */
const FIRST_WORDS = 5000;
/** An answer that has begun and then stalls this long has died. */
const STALLED = 6000;
/** After Google refuses or can't be reached, the backup works alone for this long. */
const REST = 15_000;
/** Some networks let ALO through but not Google, and never say so. */
const BLOCKED = 60_000;
/** A pass is renewed when it has less than this left. */
const SPARE = 60_000;

type Heard = (from: number, until: number) => Int16Array;
type Message = {
  setupComplete?: object;
  /** Its only tool: the sentence is not finished. */
  toolCall?: object;
  serverContent?: {
    inputTranscription?: {text?: string}; outputTranscription?: {text?: string};
    modelTurn?: {parts?: {inlineData?: {data?: string}}[]}; turnComplete?: boolean;
  };
};

/**
 * The main interpreter. Google hears each turn while it is being said, so it answers half a second after being asked.
 * Two connections hear the same turn. One answers at a pause. If the person was only thinking, the other has missed
 * nothing and goes on listening. Anything that goes wrong here is handed to the backup with the whole sound of the turn.
 */
export class LiveInterpreter implements Interpreter {
  private readonly pass: () => Promise<Pass>;
  private readonly backup: Interpret;
  private readonly pair: [Language, Language];
  readonly check: Interpreter['check'];
  private heard?: Heard;
  private ears: Ear[] = [];
  private held?: Promise<Pass>;
  /** Until when the pass may be used. A phone that slept has an old one. */
  private good = Infinity;
  private restUntil = 0;
  /** The connection about to be asked. It hears the silence too, so Google has nothing left to catch up on. */
  private asking?: {ear: Ear; over: boolean};

  constructor(pass: () => Promise<Pass>, backup: Interpret, check: Interpreter['check'], pair: [Language, Language]) { this.pass = pass; this.backup = backup; this.check = check; this.pair = pair; }

  /** Whether the backup is standing in. */
  private get resting() { return Date.now() < this.restUntil; }

  begin(heard: Heard) { this.heard = heard; this.follow(); addEventListener('pagehide', this.leave); }

  /** Google allows seven connections at once for everyone, and keeps abandoned ones a while. */
  readonly leave = () => { for (const ear of this.ears) ear.close(); this.ears = []; if (this.asking) this.asking.over = true; };

  /** Two connections for the present turn, or one ready for the next: a waiting phone should not use up what others could. One that comes late is told everything so far. */
  follow(from?: number, start = from) {
    if (!this.heard || this.resting) return;
    if (this.asking && this.asking.ear.from !== from) this.asking.over = true;
    this.ears = this.ears.filter(ear => {
      const useful = !ear.dead && (ear.from === undefined || ear.from === from);
      if (!useful) ear.close();
      return useful;
    });
    if (Date.now() > this.good) delete this.held;
    while (this.ears.length < (from === undefined ? 1 : 2)) this.ears.push(new Ear(this.held ??= this.renew(), reason => this.lost(reason)));
    if (from !== undefined) for (const ear of this.ears) if (ear.from === undefined) { ear.from = from; ear.sent = start!; }
  }

  /** The microphone has been heard up to `now`. */
  hear(now: number) {
    for (const ear of this.ears) ear.listen(this.heard!, now, false);
    if (this.asking && !this.asking.over) this.asking.ear.listen(this.heard!, now, false);
  }

  /** Another voice was chosen. Whoever is talking now is still answered in the old one. */
  renewVoice() {
    delete this.held; this.good = Infinity;
    this.ears = this.ears.filter(ear => { if (ear.from === undefined) ear.close(); return ear.from !== undefined; });
    if (!this.ears.length) this.follow();
  }

  close() { this.leave(); delete this.heard; removeEventListener('pagehide', this.leave); }

  interpret: Interpreter['interpret'] = async (samples, signal, {from, until, clear, asking}) => {
    // Only the turn being said has connections. Anything older goes to the backup, and disturbs nobody.
    // One still opening can keep people waiting for seconds.
    const able = this.resting ? [] : this.ears.filter(ear => ear.from === from && !ear.dead), ear = able.find(ear => ear.ready) ?? able[0];
    this.ears = this.ears.filter(other => other !== ear);
    // Only a pause. It has not been asked anything, so it goes on listening.
    const asked = this.asking = ear && {ear, over: false};
    const giveBack = () => { if (this.asking === asked) delete this.asking; if (!ear) return; if (this.heard) this.ears.push(ear); else ear.close(); };
    signal.addEventListener('abort', giveBack, {once: true});
    await pause(ear ? REAL_PAUSE : SETTLE, signal);
    signal.removeEventListener('abort', giveBack);
    if (this.asking === asked) delete this.asking;
    asking();
    if (!ear) return this.backup(samples, signal);
    const stop = () => ear.close();
    signal.addEventListener('abort', stop, {once: true});
    try {
      ear.listen(this.heard!, until, true);
      return await ear.answer(this.pair, () => this.backup(samples, signal));
    } catch (reason) {
      signal.throwIfAborted();
      if (reason === 'unheard' && !clear) throw reason;
      return this.backup(samples, signal);
    }
  };

  private async renew(): Promise<Pass> {
    const pass = await this.pass();
    this.good = Date.now() + pass.openBefore - pass.now - SPARE;
    return pass;
  }

  private lost(reason: Refusal | 'refused' | 'blocked') {
    // One that did open shows the network is only slow. Those still trying would send everything late, for nothing.
    if (reason === 'blocked') { if (!this.ears.some(ear => ear.ready && !ear.dead)) { this.restUntil = Date.now() + BLOCKED; this.leave(); } return; }
    // Google being full says nothing about the pass.
    if (reason === 'failed' || reason === 'locked') { delete this.held; this.good = Infinity; }
    // While one connection lives, it is enough. Only a thought that goes on after a long pause waits longer.
    if (reason !== 'offline' && this.ears.length && this.ears.every(ear => ear.dead)) this.restUntil = Date.now() + REST;
  }
}

type Waiting = {
  /** The backup is being asked which language was spoken. */ unclear?: boolean; /** What was heard, in its own letters. */ heard?: string;
  translation?: Translation; timer?: ReturnType<typeof setTimeout>; late?: boolean; said: string; speech: Speech; pair: [Language, Language];
  rescue(): Promise<Translation>; resolve(t: Translation): void; reject(why: unknown): void;
};

/** One connection. It hears one turn from its first word and answers once. */
class Ear {
  dead = false;
  /** Where its turn begins, and how much of it has been sent, in milliseconds of microphone time. */
  from?: number;
  sent = 0;
  private socket?: WebSocket;
  ready = false;
  private begun = false;
  private middle = false;
  /** What it has heard, in words. */
  private words = '';
  private waiting?: Waiting;
  private timer?: ReturnType<typeof setTimeout>;
  private ending?: {heard: Heard; until: number};
  private readonly lost: (reason: Refusal | 'refused' | 'blocked') => void;

  constructor(pass: Promise<Pass>, lost: (reason: Refusal | 'refused' | 'blocked') => void) {
    this.lost = lost;
    pass.then(({token, model}) => {
      if (this.dead) return;
      const socket = this.socket = new WebSocket(GOOGLE + token);
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => socket.send(JSON.stringify({setup: {model}}));
      socket.onmessage = ({data}: MessageEvent<string | ArrayBuffer>) => this.receive(JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data)) as Message);
      socket.onclose = ({code}) => this.die(code === 1011 ? 'refused' : (code === 1007 || code === 1008) && !this.ready ? 'failed' : 'offline');
    }).catch(() => this.die('failed'));
  }

  /** Sends what has been heard since last time. `all` sends even a small rest. */
  listen(heard: Heard, now: number, all: boolean) {
    if (all) this.ending = {heard, until: now};
    if (!this.ready || this.dead || this.from === undefined || this.ending && !all) return;
    if (!all && now - this.sent < PIECE) return;
    if (!this.begun) { this.begun = true; this.tell({activityStart: {}}); }
    while (this.sent < now) {
      const until = Math.min(now, this.sent + MOST);
      this.tell({audio: {data: toBase64(heard(this.sent, until)), mimeType: 'audio/pcm;rate=16000'}});
      this.sent = until;
    }
    if (all) this.tell({activityEnd: {}});
  }

  /** Resolves with the first words. The rest arrives in the same translation. */
  answer(pair: [Language, Language], rescue: () => Promise<Translation>): Promise<Translation> {
    if (this.dead) return Promise.reject(new Error());
    return new Promise((resolve, reject) => {
      this.waiting = {said: '', speech: {pieces: [], rate: LIVE_RATE, marks: [], done: false}, pair, rescue, resolve, reject};
      this.watch(FIRST_WORDS);
    });
  }

  close() { this.dead = true; clearTimeout(this.timer); clearTimeout(this.waiting?.timer); this.waiting?.reject(new Error()); delete this.waiting; this.socket?.close(1000); }

  private receive({setupComplete, toolCall, serverContent: content}: Message) {
    if (setupComplete) { this.ready = true; if (this.ending) this.listen(this.ending.heard, this.ending.until, true); return; }
    if (toolCall) this.middle = true;
    this.words += content?.inputTranscription?.text ?? '';
    const {waiting: w} = this;
    if (!w) return;
    w.said += content?.outputTranscription?.text ?? '';
    for (const {inlineData} of content?.modelTurn?.parts ?? []) if (inlineData?.data) w.speech.pieces.push(fromBase64(inlineData.data));
    if (content) w.speech.marks.push({ms: w.speech.pieces.reduce((sum, p) => sum + p.length, 0) / LIVE_RATE * 1000, letters: w.said.trim().length});
    if (content?.turnComplete) w.speech.done = true;
    const {translation: t} = w;
    if (t) {
      const heard = w.heard ?? this.words.trim(), said = w.said.trim();
      // It began as a translation and went on as something else. Nobody should read that either.
      if (strays(heard, said, t.from, t.to) || (w.speech.done && !direction(heard, said, w.pair, t.from))) return this.broke();
      t.heard = heard; t.said = said;
      if (toolCall) { t.sentence = 'middle'; w.speech.onUnfinished?.(); }
    } else this.judge(w);
    if (!this.waiting) return;
    this.watch(STALLED);
    w.speech.onMore?.();
    if (w.speech.done && !w.unclear) { delete this.waiting; this.close(); }
  }

  /** Whether this is a translation yet, and which way it goes. What was heard decides: a translation may begin with a foreign name. */
  private judge(w: Waiting) {
    const {pair, speech} = w, said = w.said.trim(), heard = this.words.trim();
    if (speech.done && !said && !heard) return this.refuse('unheard');
    if (!speech.done) {
      if (!said || !speech.pieces.length) return;
      w.timer ??= setTimeout(() => { w.late = true; this.judge(w); }, VERDICT);
      if (!w.late && !this.middle) return;
    }
    const most = spokenIn(heard, pair), other = pair.find(l => l !== most)!, way = said ? direction(heard, said, pair) : undefined;
    // More words will tell. In "Good morning محمد" the name comes last.
    if (!speech.done && (!most || !letters(said, other) && letters(telling(said), most) < NAME || !way && pair.every(l => letters(heard, l)))) { if (isUnclear(heard, said, pair)) this.clarify(w); return; }
    clearTimeout(w.timer);
    if (!way && isUnclear(heard, said, pair)) this.clarify(w);
    if (!way || strays(heard, said, way.from, way.to)) return w.unclear ? undefined : this.refuse();
    w.unclear = false;
    w.translation = {...way, heard, said, sentence: this.middle ? 'middle' : 'unknown'};
    // Words without sound are for the phone's own voice.
    if (speech.pieces.length) w.translation.speech = speech;
    w.resolve(w.translation);
  }

  /** The sound may be a good translation, and the backup has no voice of its own. So the backup says what was spoken, and this voice is kept if it fits. */
  private clarify(w: Waiting) {
    if (w.unclear) return;
    w.unclear = true;
    w.rescue().then(whole => {
      // More words told meanwhile.
      if (w.translation) return;
      w.unclear = false;
      const said = w.said.trim();
      if (this.waiting !== w || writtenIn(telling(said), w.pair) !== whole.to || strays(whole.heard, said, whole.from, whole.to)) { w.resolve(whole); if (this.waiting === w) { delete this.waiting; this.close(); } return; }
      w.heard = whole.heard;
      w.translation = {from: whole.from, to: whole.to, heard: whole.heard, said, sentence: whole.sentence, speech: w.speech};
      w.resolve(w.translation);
      if (w.speech.done) { delete this.waiting; this.close(); }
    }, (why: unknown) => { if (w.translation) return; w.reject(why); if (this.waiting === w) { delete this.waiting; this.close(); } });
  }

  private refuse(why: unknown = new Error()) { clearTimeout(this.waiting?.timer); this.waiting?.reject(why); delete this.waiting; this.close(); }

  private watch(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => this.die(this.ready ? 'offline' : 'blocked'), ms); }

  private die(reason: Refusal | 'refused' | 'blocked') {
    if (this.dead) return;
    this.broke();
    this.lost(reason);
  }

  private broke() {
    const {waiting: w} = this, translation = w?.translation;
    // Whoever is waiting gets the backup's words, which are on their way.
    if (w?.unclear) { delete this.waiting; return this.close(); }
    if (!w || !translation) return this.refuse();
    delete this.waiting;
    this.close();
    // Half a translation has been given. The backup says the whole of it again rather than lose the rest.
    const {speech} = w;
    // More is coming, from the backup.
    speech.done = false;
    w.rescue().then(whole => { Object.assign(translation, whole); }, (why: unknown) => { speech.trouble = why === 'limit' || why === 'offline' ? why : 'failed'; })
      .finally(() => { speech.done = speech.lost = true; speech.onMore?.(); });
  }

  private tell(realtimeInput: object) { if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({realtimeInput})); }
}

function toBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

function fromBase64(data: string): Int16Array {
  const text = atob(data), bytes = new Uint8Array(text.length & ~1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}
