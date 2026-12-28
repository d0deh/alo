import {Conversation, type Language, type Order, type Speech, type Translation, type Trouble, type Turn} from '../conversation/conversation.ts';
import {paces, TurnListener, type Pace, type TurnEvent} from '../listening/turn.ts';
import {FRAME, FRAME_MS, type VoiceModel} from '../listening/voice.ts';
import type {Picture, Screen, Side, Service, Sound, SoundProblem, Tap} from './contract.ts';
import {sentences, type Voice} from './device-voice.ts';
import {isEcho} from './echo.ts';
import type {Journal} from './journal.ts';
import {talkPicture} from './picture.ts';
import {missed, stoppedShort} from './second.ts';
import type {Entry, Interpreter, Refusal} from './server.ts';

/** Sound kept from before a voice was noticed: words begin quietly. */
const BEFORE = 320;
/** Sound with no words in it and less clear voice than this was a cough or a door, not a person to ask again. */
const CLEAR_VOICE = 96;
/** How long an echo may trail behind the loudspeaker. */
const TAIL = 300;
/** Frames caught before a tap can still be on their way after it. */
const STALE = 3;
/** While others get through, one that fails is tried again only this often. */
const AGAIN = 30_000;
/** Nobody's voice is held longer than this. */
const KEPT = 180_000;
/** After an interruption, this much of what was already heard is said again. */
const REPEAT = 1000;

export type Parts = {
  screen: Screen;
  journal: Journal;
  near: Language;
  by: Service;
  /** Gives the buttons to the other person. */
  swap(): void;
  server: {isIn(): Promise<boolean>; enter(passcode: string): Promise<Entry>};
  interpreter: Interpreter;
  voice: Voice;
  /** How long to wait after someone stops. It may change at any time. */
  pace(): Pace;
  /** Both are called inside a tap. */
  openSound(): Promise<Sound>;
  keepAwake(on: boolean): void;
  loadModel(): Promise<VoiceModel>;
};
type Kept = {from: number; until: number; samples: Int16Array; clear: number};
/** `ms` is how much of the interpreter's own sound has been heard. */
type Speaking = {turn: number; translation: Translation; progress: number; ms: number; /** The furthest it got, and how often it has begun since. */ furthest?: number; tries?: number; /** A second listener has been asked about it. */ checked?: boolean};

const closed = (problem: unknown) => ({show: 'stopped' as const, why: problem === 'away' ? 'away' as const : 'offline' as const});

export class App {
  private readonly parts: Parts;
  private model?: Promise<VoiceModel>;
  private talk?: Talk;

  constructor(parts: Parts) { this.parts = parts; }

  async open() {
    this.parts.screen.onTap(tap => void this.tapped(tap));
    this.model = this.parts.loadModel();
    this.model.catch(() => {});
    try { this.show(await this.parts.server.isIn() ? this.first() : {show: 'passcode'}); } catch (problem) { this.show(closed(problem)); }
  }

  private first() { return {show: 'first' as const, by: this.parts.by}; }

  private show(picture: Picture) { this.parts.screen.draw(picture); }

  private async tapped(tap: Tap) {
    if (typeof tap === 'object') return 'again' in tap ? this.talk?.again(tap.again) : this.enter(tap.passcode);
    if (tap === 'report') return this.parts.journal.share();
    if (tap === 'swap') return this.parts.swap();
    if (tap === 'start') return this.start();
    if (tap === 'end') { if (!this.talk) return this.open(); this.talk.close(); delete this.talk; return this.show(this.first()); }
    if (tap === 'resume') return this.talk ? this.talk.resume() : this.open();
  }

  private async enter(passcode: string) {
    try {
      const {in: isIn, wrong, waitSeconds} = await this.parts.server.enter(passcode);
      this.show(isIn ? this.first() : {show: 'passcode', wrong, waitSeconds});
    } catch (problem) { this.show(closed(problem)); }
  }

  /** Everything a phone only allows inside a tap comes before the first `await`. */
  private async start() {
    const {voice, openSound, keepAwake, journal} = this.parts;
    voice.unlock(); keepAwake(true);
    const opening = openSound();
    opening.catch(() => {});
    this.show({...this.first(), starting: true});
    let model: VoiceModel;
    try { model = await (this.model ??= this.parts.loadModel()); } catch {
      delete this.model;
      keepAwake(false);
      opening.then(sound => sound.close(), () => {});
      return this.show({show: 'stopped', why: 'offline'});
    }
    try {
      const sound = await opening;
      journal.note('opened');
      model.reset();
      this.talk = new Talk(this.parts, sound, model, picture => this.show(picture), picture => { delete this.talk; this.show(picture); });
    } catch (problem) {
      journal.note(problem === 'offline' ? 'offline' : 'refused');
      keepAwake(false);
      if (problem === 'offline') return this.show({show: 'stopped', why: 'offline'});
      this.show({...this.first(), problem: typeof problem === 'string' ? problem as SoundProblem : 'unsupported'});
    }
  }
}

/** How long ALO tries to get the microphone back before it says so. */
const GRACE = 1500;
/** A shorter wait than this is not worth a word on the screen. */
const NOTICED = 400;
/** Whoever begins this soon after a gap was already talking in it. */
const THROUGH = 500;
/** An iPhone takes the microphone away up to this long after its own voice began, even if it has finished by then. Later than this, it is a call. */
const OWN = 3000;
/** A translation cut off this often without getting any further is not begun again. */
const TRIES = 3;
/** ALO came back without a tap, so someone may still be talking. It says nothing until this much quiet, */
const HUSH = 300;
/** or until this long has gone by. */
const HUSH_MOST = 30_000;

/** One conversation, from the first tap until someone ends it. Joins the microphone, the turns, the interpreter and the voice. */
class Talk {
  private readonly parts: Parts;
  private readonly sound: Sound;
  private readonly show: (picture: Picture) => void;
  /** The conversation can't go on. */
  private readonly over: (picture: Picture) => void;
  private readonly conversation = new Conversation();
  private readonly listener = new TurnListener();
  private readonly drafts = new Map<number, AbortController>();
  /** Sound of turns not yet translated, so trying again never depends on how long ago it was. */
  private readonly kept = new Map<number, Kept>();
  /** What ALO said lately, and when, in microphone time. */
  private said: {translation: Translation; from: number; until: number}[] = [];
  private now = 0;
  /** Milliseconds of unmistakable voice in the present turn, and since the last quiet. */
  private clear = 0;
  private run = 0;
  /** Nothing the microphone caught in these times may be sent: ALO had said it was not listening. */
  private readonly deaf: {from: number; until: number}[] = [];
  /** Where the turn the interpreter is listening to begins. */
  private followed?: number;
  private interrupted = false;
  /** How often the microphone was taken away. */
  private cuts = 0;
  private returning = false;
  /** The people have been told that the microphone stopped. */
  private gone = false;
  /** Someone tapped while ALO was trying by itself. */
  private tapped = false;
  private grace?: ReturnType<typeof setTimeout>;
  /** Someone was talking when the microphone went, and nobody was told. Part of it is missing, so they are asked to say it again. */
  private lost = false;
  /** The microphone last came back without a tap. */
  private alone = false;
  /** People have been asked for a moment. */
  private waiting?: ReturnType<typeof setTimeout>;
  private asked = false;
  /** Quiet still needed before ALO may say anything. */
  private hush = 0;
  private stale = 0;
  /** When a failed turn was last tried again. */
  private retried = -Infinity;
  /** How often the microphone was refused in a row. During a phone call that is normal, so once means nothing. */
  private refused = 0;
  private closed = false;
  /** What is being said aloud, or was when the microphone was taken away. */
  private speaking?: Speaking;
  private onPlayed?: (turn: number) => void;
  private silent: Language | null = null;
  /** When the phone's own voice last began, and whether it is speaking. Starting ALO makes it speak too, without a word. */
  private phoned = performance.now();
  private phoning = false;
  /** The microphone went because the phone's own voice spoke. iPhones do that. */
  private own = false;
  /** Failures the people have seen: what they were told, and how many translations had been spoken by then. */
  private readonly told = new Map<number, {trouble?: Trouble; spoken: number}>();
  /** One-word answers that repeat what ALO said. */
  private readonly answers = new WeakSet<Translation>();
  private spoken = 0;

  constructor(parts: Parts, sound: Sound, model: VoiceModel, show: (picture: Picture) => void, over: (picture: Picture) => void) {
    this.parts = parts; this.sound = sound; this.show = show; this.over = over;
    let next = 0;
    parts.interpreter.begin((from, until) => sound.heard(from, until));
    sound.onPlayed(turn => this.onPlayed?.(turn));
    sound.onFrame((frame, at, playing) => {
      if (this.closed) return;
      // Some phones keep recording while ALO is hidden. It said it stopped, so it doesn't listen.
      if (this.interrupted || this.stale) { if (!this.interrupted) this.stale--; next = at + FRAME_MS; const gap = this.deaf.at(-1); if (gap) gap.until = next; return; }
      // The microphone opens before ALO is ready. People who start talking at once are heard too.
      if (!next && at) for (const past = this.sound.heard(0, at); next < at; next += FRAME_MS) {
        const from = next / FRAME_MS * FRAME;
        this.hear(Float32Array.from(past.subarray(from, from + FRAME), v => v / 32768), next, model);
      }
      if (playing) this.advance();
      this.hear(frame, at, model);
      next = at + FRAME_MS;
    });
    sound.onInterrupted(reason => {
      parts.journal.note(reason);
      this.interrupted = true; this.cuts++;
      this.own = reason !== 'hidden' && performance.now() - this.phoned < OWN;
      const last = this.said.at(-1), finishing = this.own && this.phoning;
      // Whoever seems to have begun during ALO's own voice was most likely that voice.
      this.lost ||= this.conversation.turns.some(t => t.state === 'talking' && !(this.own && last && t.from >= last.from));
      // Stopping the phone's voice and beginning again would only take the microphone away again, for ever.
      if (!finishing) parts.voice.stop();
      sound.stopPlay();
      if (last) last.until = Math.min(last.until, this.now);
      this.listener.cut();
      // What was said until now is saved first. Nothing after it may be used.
      this.obey(this.conversation.interrupted(this.now));
      if (this.deaf.at(-1)?.from !== this.now) this.deaf.push({from: this.now, until: this.now});
      parts.interpreter.leave();
      model.reset();
      if (reason === 'hidden') { this.gone = true; this.draw(); } else this.returnAlone();
    }, () => this.conversation.turns.some(t => t.state === 'talking'));
    // Whoever comes back to ALO, or whose call is over, need not ask for the microphone again.
    sound.onAble(() => this.returnAlone());
    addEventListener('online', this.onOnline);
    this.draw();
  }

  private hear(frame: Float32Array, at: number, model: VoiceModel) {
    this.now = at + FRAME_MS;
    this.listener.patience = paces[this.parts.pace()];
    const voice = model.hear(frame), event = this.listener.frame(voice, at);
    if (voice >= .9) { this.clear += FRAME_MS; this.run += FRAME_MS; } else if (voice < .35) this.run = 0;
    this.parts.screen.level(voice < .3 ? 0 : loudness(frame));
    if (event) this.happened(event);
    this.parts.interpreter.hear(this.now);
    for (const [id, {until}] of this.kept) if (this.now - until > KEPT) this.kept.delete(id);
    const orders = this.conversation.tick(this.now);
    // Someone who talks without a pause has been divided. The next part has its own connections from here on.
    if (orders.length) { this.obey(orders); this.follow(); this.draw(); }
    if (!this.hush) return;
    this.hush = this.now - (this.deaf.at(-1)?.until ?? 0) > HUSH_MOST ? 0 : voice < .35 ? Math.max(0, this.hush - FRAME_MS) : HUSH;
    // A pause in the middle of a sentence is not yet an end.
    if (!this.hush && this.now - (this.deaf.at(-1)?.until ?? 0) <= HUSH_MOST && this.conversation.turns.some(t => t.state === 'talking')) this.hush = FRAME_MS;
    if (!this.hush && this.speaking) void this.say(this.speaking);
  }

  /** Tells the interpreter whose sound to listen to. `always` even if it is the same turn, as after a pause it needs a new spare connection. */
  private follow(always = false) {
    // The connections are for others while nobody can be heard.
    if (this.interrupted) return;
    const turn = this.conversation.turns.findLast(t => t.state === 'talking');
    if (!always && turn?.from === this.followed) return;
    this.followed = turn?.from;
    this.parts.interpreter.follow(turn?.from, turn && this.start(turn.id, turn.from));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.parts.journal.note('ended');
    this.arrived();
    removeEventListener('online', this.onOnline);
    for (const draft of this.drafts.values()) draft.abort();
    this.parts.interpreter.close();
    this.parts.voice.stop(); this.sound.close(); this.parts.keepAwake(false);
    this.kept.clear();
  }

  /** Called inside a tap. */
  async resume() {
    if (this.interrupted && !await this.comeBack(false)) return;
    // They asked, so they are told if it fails again.
    for (const {id, trouble} of this.troubled()) if (trouble !== 'unheard') this.told.delete(id);
    this.tryAgain(['offline', 'failed', 'limit']);
    this.forgetUnheard();
    this.draw();
  }

  private returnAlone() {
    if (!this.interrupted || this.closed || this.own && this.phoning) return;
    // A microphone that comes and goes does not put this off, or people would never be told.
    if (this.grace === undefined) {
      this.gone = false;
      this.waiting = setTimeout(() => { this.asked = true; this.draw(); }, NOTICED);
      this.grace = setTimeout(() => { this.gone = true; this.draw(); }, GRACE);
    }
    this.draw();
    void this.comeBack(true);
  }

  private arrived() { clearTimeout(this.grace); clearTimeout(this.waiting); delete this.grace; delete this.waiting; this.asked = false; }

  /** Gets the microphone back and carries on from the sentence that was cut off. `alone`: nobody tapped. */
  private async comeBack(alone: boolean): Promise<boolean> {
    if (!alone) { this.parts.voice.unlock(); this.tapped = true; }
    // The phone may still be asking about the microphone.
    if (this.returning && !alone) this.sound.resume().catch(() => {});
    if (this.returning || !this.interrupted || this.closed) return false;
    this.returning = true; this.tapped = false;
    this.parts.keepAwake(true);
    const {cuts} = this;
    try { await this.sound.resume(alone, this.own); this.refused = 0; } catch (problem) {
      this.returning = false;
      if (this.closed) return false;
      if (!alone && problem === 'refused' && ++this.refused > 1) { this.close(); this.over({show: 'first', by: this.parts.by, problem}); return false; }
      if (this.tapped) return this.comeBack(false);
      this.parts.keepAwake(false);
      if (!alone) this.gone = true;
      this.draw();
      return false;
    }
    this.returning = false;
    // Ended, or taken away again. Until it is back nothing is said, or it would be said twice.
    if (this.closed || this.cuts !== cuts) return false;
    this.interrupted = this.own = false; this.stale = STALE;
    this.arrived();
    this.alone = alone; this.hush = alone ? HUSH : 0;
    // Whoever tapped had read that the microphone stopped.
    if (!alone) this.lost = false;
    this.parts.journal.note(alone ? 'returned' : 'back');
    this.follow(true);
    if (this.speaking) void this.say(this.speaking);
    else this.obey(this.conversation.tick(this.now));
    this.draw();
    return true;
  }

  again(side: Side) {
    const {near} = this.parts;
    this.obey(this.conversation.again(side === 'near' ? near : this.conversation.turns.find(t => t.translation?.to !== near && t.translation)?.translation?.to ?? near));
    this.draw();
  }

  private readonly onOnline = () => this.tryAgain(['offline', 'failed']);

  private happened(event: TurnEvent) {
    const {conversation: c} = this;
    this.parts.journal.note(event.type);
    if (event.type === 'started') { this.clear = this.run; this.lost = this.alone && event.at - (this.deaf.at(-1)?.until ?? -Infinity) < THROUGH; this.forgetUnheard(); this.obey(c.started(event.at)); }
    if (event.type === 'paused') this.obey(c.paused(event.at));
    if (event.type === 'resumed') {
      // The voice before this pause may have been ALO's own, and this the answer to it.
      const {from = Infinity} = c.turns.findLast(t => t.state === 'talking') ?? {}, last = this.said.at(-1);
      const before = c.turns.at(-1)?.id;
      this.obey(c.resumed(event.at, !!last && from >= last.from && from < last.until + TAIL && event.at > last.until));
      if (c.turns.at(-1)?.id !== before) this.clear = this.run;
    }
    if (event.type === 'finished') this.obey(c.finished());
    if (event.type !== 'paused') this.follow(true);
    this.draw();
  }

  private obey(orders: Order[]) {
    for (const order of orders) {
      if (order.do === 'read') this.listener.read(order.sentence);
      if (order.do === 'drop') { this.drafts.get(order.turn)?.abort(); this.drafts.delete(order.turn); if (!this.conversation.turns.some(t => t.id === order.turn)) this.kept.delete(order.turn); this.parts.journal.note('dropped'); }
      if (order.do === 'interpret') void this.interpret(order);
      if (order.do === 'speak') void this.say(this.speaking = {turn: order.turn, translation: this.conversation.turns.find(t => t.id === order.turn)!.translation!, progress: 0, ms: 0});
    }
  }

  private async interpret({turn, draft, from, until}: Extract<Order, {do: 'interpret'}>) {
    this.drafts.get(turn)?.abort();
    const work = new AbortController(), {conversation: c, parts: {journal, interpreter}} = this;
    this.drafts.set(turn, work);
    let orders: Order[];
    try {
      const samples = this.keep(turn, from, until);
      let sent = 0;
      const asking = () => { sent = performance.now(); journal.note('sent', until - from); };
      const translation = await interpreter.interpret(samples, work.signal, {from, until, clear: this.kept.get(turn)!.clear >= CLEAR_VOICE, asking});
      if (work.signal.aborted || this.closed) return;
      journal.note('answered', performance.now() - sent);
      const near = this.said.filter(s => from < s.until + TAIL && until > s.from), aloud = near.map(s => s.translation.said).join(' ');
      // One word said just after ALO's own is an answer: "Tomorrow?" "Tomorrow." Only once, or a late echo would go back and forth.
      const answer = () => !/\s/.test(translation.heard.trim()) && near.every(s => from >= s.until && !this.answers.has(s.translation));
      const echo = () => !!aloud && isEcho(translation.heard, aloud) && !answer();
      // It may go on as an answer to what ALO said. Only the whole of it can be dismissed.
      const few = !!aloud && translation.heard.trim().split(/\s+/).length < 3;
      if ((echo() || few) && translation.speech) await whole(translation.speech);
      if (work.signal.aborted || this.closed) return;
      if (echo() && !translation.speech?.trouble) {
        journal.note('echo');
        orders = c.ignore(turn);
      } else {
        if (aloud && isEcho(translation.heard, aloud)) this.answers.add(translation);
        if (translation.speech) translation.speech.onUnfinished = () => { this.obey(c.unfinished(turn)); };
        orders = c.interpreted(draft, translation);
      }
      this.obey(orders);
      this.follow();
      void this.alsoLater(turn, translation);
      // What failed goes first if it now works. If not, it must not hold up everyone who comes after it.
      if (this.troubled().some(t => t.trouble !== 'unheard') && this.now - this.retried > AGAIN) { this.retried = this.now; this.tryAgain(['offline', 'failed', 'limit']); }
    } catch (reason) {
      if (work.signal.aborted || this.closed) return;
      const why = (typeof reason === 'string' ? reason : 'failed') as Refusal;
      this.drafts.delete(turn);
      if (why === 'locked') { journal.note('locked'); this.close(); return this.over({show: 'passcode'}); }
      const noise = why === 'unheard' && (this.kept.get(turn)?.clear ?? 0) < CLEAR_VOICE;
      journal.note(noise ? 'noise' : why);
      this.obey(noise ? c.ignore(turn) : c.failed(draft, why));
    }
    this.draw();
  }

  /** Once the live answer is whole. If it broke off, the backup may have heard a second person too. */
  private async alsoLater(id: number, translation: Translation) {
    const {speech, also} = translation;
    if (!speech) return;
    await whole(speech);
    // Someone may be reading it already.
    this.draw();
    if (also) return;
    const turn = this.conversation.turns.find(t => t.id === id);
    // Someone still talking brings it along when their turn ends.
    if (this.closed || !translation.also || turn?.translation !== translation || turn.state === 'talking') return;
    this.obey(this.conversation.also(id, translation.also));
    this.draw();
  }

  /** Words begin quietly, so sound from just before counts too, unless it went with the turn before. */
  private start(turn: number, from: number) {
    const {turns} = this.conversation, before = turns[turns.findIndex(t => t.id === turn) - 1]?.until ?? 0;
    // What began before an interruption also ended before it.
    return Math.max(this.deaf.findLast(gap => gap.from <= from)?.until ?? 0, Math.min(from, Math.max(before, from - BEFORE)));
  }

  /** The sound of a turn. Read while the microphone still remembers it. */
  private keep(turn: number, from: number, until: number): Int16Array {
    const have = this.kept.get(turn);
    if (have?.from === from && have.until === until) return have.samples;
    const {turns} = this.conversation, samples = this.sound.heard(this.start(turn, from), until);
    this.kept.set(turn, {from, until, samples, clear: this.clear});
    for (const id of this.kept.keys()) if (!turns.some(t => t.id === id && t.state !== 'done')) this.kept.delete(id);
    return samples;
  }

  /** After an interruption this carries on from the sentence that was cut off. */
  private async say(speaking: Speaking) {
    if (this.interrupted || this.hush || this.closed) return;
    const {translation} = speaking, {voice, journal} = this.parts, aloudBefore = this.said, saying = {translation, from: this.now, until: Infinity};
    this.said = [...this.said.filter(s => this.now - s.until < 60_000), saying];
    this.silent = null;
    this.draw();
    journal.note('speaking');
    if (speaking.progress > (speaking.furthest ?? -1)) { speaking.furthest = speaking.progress; speaking.tries = 0; }
    // Something on this phone stops it every time. The words are there to read.
    const hopeless = (speaking.tries = speaking.tries! + 1) > TRIES;
    const again = !!translation.speech && !speaking.checked;
    speaking.checked = true;
    // An answer from before an interruption must not end what is being said now.
    const current = () => !this.closed && (!this.interrupted || this.own) && this.said.at(-1) === saying;
    const {speech} = translation;
    const playing = !hopeless && speech && this.play(speaking, speech, current);
    // After playing has begun: both wait for the sound to arrive.
    if (again) void this.listenAgain(speaking.turn, translation, aloudBefore);
    let aloud = !!playing && await playing;
    if (speech?.trouble && current()) {
      saying.until = this.now;
      journal.note(speech.trouble);
      delete this.speaking; this.drafts.delete(speaking.turn);
      this.obey(this.conversation.broke(speaking.turn, speech.trouble));
      return this.draw();
    }
    if (!aloud && !hopeless && current()) {
      const text = translation.said, begin = unsaid(text, speaking.progress);
      // The backup may have changed the words.
      this.draw();
      this.phoned = performance.now(); this.phoning = true;
      aloud = await voice.say(text.slice(begin), translation.to, share => {
        if (!current()) return;
        speaking.progress = (begin + share * (text.length - begin)) / text.length;
        this.draw();
      });
      this.phoning = false;
    }
    saying.until = Math.min(saying.until, this.now);
    if (!current()) return;
    journal.note(aloud ? 'spoken' : 'silent');
    if (!aloud) this.silent = translation.to;
    delete this.speaking;
    // The last one for each person can be heard again.
    const {turns} = this.conversation, needed = new Set(turns.filter(t => t.state !== 'done').map(t => t.translation));
    for (const {translation: t} of turns) if (t && !needed.has(t) && t !== translation && t.to === translation.to) delete t.speech;
    this.drafts.delete(speaking.turn);
    this.spoken++;
    this.obey(this.conversation.spoken(speaking.turn));
    this.draw();
    if (this.own) this.returnAlone();
  }

  /** Google may translate only one of two people, or stop partway. While its translation plays, someone else is asked. */
  private async listenAgain(id: number, translation: Translation, before: typeof this.said) {
    const {conversation: c} = this, {speech} = translation, turn = c.turns.find(t => t.id === id), sound = this.kept.get(id);
    if (!turn || !sound) return;
    if (!turn.carriedOn) {
      if (speech) await whole(speech);
      if (this.closed || speech?.lost || !stoppedShort(translation, sound.clear)) return;
    }
    if (speech?.lost) return;
    const everyone = await this.parts.interpreter.check(sound.samples).catch(() => []);
    if (this.closed || !everyone.length) return;
    if (speech) await whole(speech);
    // The backup has already heard all of it.
    if (speech?.lost) return;
    const aloud = before.filter(s => sound.from < s.until + TAIL && sound.until > s.from).map(s => s.translation.said).join(' ');
    const others = missed(translation, everyone, sound.clear).filter(t => !aloud || !isEcho(t.heard, aloud));
    // One that failed is made again whole.
    if (this.closed || !others.length || turn.state === 'trouble') return;
    this.parts.journal.note('second');
    this.obey(c.also(id, others));
    this.draw();
  }

  /** Plays the interpreter's own voice while it is still arriving. Resolves with `false` if it broke off: the words are then said again in full. */
  private play(speaking: Speaking, speech: Speech, current: () => boolean): Promise<boolean> {
    const {turn} = speaking, {sound} = this;
    speaking.ms = Math.max(0, speaking.ms - REPEAT);
    let sent = 0, skip = Math.round(speaking.ms * speech.rate / 1000);
    return new Promise(resolve => {
      const more = () => {
        if (!current()) return;
        if (speech.lost) { this.parts.journal.note('broke'); sound.stopPlay(); speaking.progress = 0; delete speaking.translation.speech; return resolve(false); }
        for (; sent < speech.pieces.length; sent++) {
          const piece = speech.pieces[sent]!, rest = piece.subarray(skip);
          skip -= piece.length - rest.length;
          if (rest.length) sound.play(turn, rest, speech.rate);
        }
        if (speech.done) sound.endPlay(turn);
        this.draw();
      };
      this.onPlayed = played => { if (played === turn && current()) resolve(true); };
      // Someone may be waiting for the end of it, from before an interruption.
      const {onMore} = speech;
      speech.onMore = () => { onMore?.(); more(); };
      more();
    });
  }

  /** Another frame's worth of the interpreter's voice has been heard. */
  private advance() {
    const {speaking} = this, speech = speaking?.translation.speech;
    if (!speaking || !speech) return;
    speaking.ms += FRAME_MS;
    const said = speaking.translation.said.length, letters = speech.marks.findLast(m => m.ms <= speaking.ms)?.letters ?? 0;
    const progress = said ? Math.min(1, letters / said) : 0;
    if (progress === speaking.progress) return;
    speaking.progress = progress;
    this.draw();
  }

  private tryAgain(reasons: Trouble[]) {
    for (const turn of this.troubled()) if (reasons.includes(turn.trouble!)) this.obey(this.conversation.retry(turn.id));
  }

  /** The person has been told, and is saying it again. */
  private forgetUnheard() { for (const turn of this.troubled()) if (turn.trouble === 'unheard' && this.told.get(turn.id)?.trouble === 'unheard' && this.told.delete(turn.id)) this.obey(this.conversation.ignore(turn.id)); }

  private troubled() { return this.conversation.turns.filter(t => t.state === 'trouble'); }

  private draw() {
    if (this.closed) return;
    // Once told, people need not hear of it again while newer sentences get through.
    const {turns} = this.conversation, seen = (t: Turn) => this.told.get(t.id)?.trouble === t.trouble, troubled = this.troubled().filter(t => !seen(t) || this.told.get(t.id)!.spoken === this.spoken), trouble = (troubled.findLast(t => t.trouble !== 'unheard') ?? troubled.at(-1))?.trouble;
    if (this.interrupted && this.gone) return this.show({show: 'stopped', why: 'interrupted', begun: true});
    const picture = () => talkPicture(this.conversation, this.parts.near, this.speaking?.progress ?? 0, this.silent);
    const over = (t: {state: string}) => t.state === 'trouble' || t.state === 'done';
    // Once people have been told, it stays until something works again, whoever talks meanwhile.
    const known = trouble !== 'unheard' && troubled.some(seen) && turns.every(t => over(t) || t.state === 'talking' || t.state === 'translating');
    if (trouble && (known || turns.every(over))) {
      // Whoever was unclear beside a failure has not been asked yet.
      for (const turn of troubled) if (trouble === 'unheard' || turn.trouble !== 'unheard') this.told.set(turn.id, {trouble: turn.trouble, spoken: this.spoken});
      // Being asked to say it again is no reason to stop.
      if (trouble !== 'unheard') return this.show({show: 'stopped', why: trouble, begun: true});
      return this.show({...picture(), unheard: true});
    }
    this.show({...picture(), ...this.interrupted ? this.asked && {wait: true} : this.lost && {unheard: true}});
  }
}

/** Resolves when nothing more of it will arrive. */
const whole = (speech: Speech) => new Promise<void>(resolve => { const {onMore} = speech, look = () => { onMore?.(); if (speech.done) resolve(); }; if (speech.done) resolve(); else speech.onMore = look; });

/** Ordinary speech at arm's length is about 0.3 to 0.8. */
function loudness(frame: Float32Array): number {
  let sum = 0;
  for (const sample of frame) sum += sample * sample;
  return Math.max(0, Math.min(1, (10 * Math.log10(sum / frame.length + 1e-9) + 50) / 40));
}

/** Where the first sentence not yet heard in full begins. */
function unsaid(text: string, progress: number): number {
  let at = 0;
  for (const {length} of sentences(text)) { if (at + length > progress * text.length + 1) break; at += length; }
  return at < text.length ? at : 0;
}
