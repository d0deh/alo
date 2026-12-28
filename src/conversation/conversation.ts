import {UNFINISHED, type Sentence} from '../listening/turn.ts';

export type Language = string;
export type Translation = {
  from: Language; to: Language; heard: string; said: string; sentence: Sentence;
  /** Its sound, when the interpreter speaks. `heard` and `said` grow until it is done. */
  speech?: Speech;
  /** The last backup made it, which makes more mistakes. */
  standIn?: boolean;
  /** What else was said in the same sound: the other person answered at once. */
  also?: Translation[];
};
export type Speech = {
  pieces: Int16Array[];
  rate: number;
  /** How many letters had been said by how many milliseconds. */
  marks: {ms: number; letters: number}[];
  done: boolean;
  /** The sound broke off. The words were made whole another way, unless there is `trouble`. */
  lost?: boolean;
  trouble?: Trouble;
  onMore?: () => void;
  /** Google said only now that the sentence is not finished. */
  onUnfinished?: () => void;
};
export type Trouble = 'limit' | 'offline' | 'unheard' | 'failed';

export type Turn = {
  id: number;
  /** Speech in this turn, as positions in the microphone recording, in milliseconds. */
  from: number;
  until: number;
  state: 'talking' | 'translating' | 'waiting' | 'speaking' | 'done' | 'trouble';
  /** What this person speaks. Known from the first draft on, even while they are still talking. */
  language?: Language;
  /** Began before the turn in front of it was spoken, so it may be the same thought continued. */
  mayContinue?: boolean;
  /** Not spoken before this. The words read as unfinished only after the turn had ended. */
  notBefore?: number;
  translation?: Translation;
  /** Since when it has been ready to be spoken. */
  since?: number;
  trouble?: Trouble;
  /** Someone spoke again after a pause in it. That may have been the other person. */
  carriedOn?: boolean;
  /** It was heard before, and is being said once more. */
  repeated?: boolean;
};

/** Past this, a turn is divided at its next pause. Interpreters take a minute of sound at most. */
const LONG = 40_000;
/** Someone who has not paused by now is divided anyway. */
const LONGEST = 55_000;
/** The microphone's memory is three minutes long. Older turns are no longer joined. */
const JOINABLE = 150_000;
/** A turn that could not be translated is given up after this long. Nobody's voice is kept longer. */
const GIVEN_UP = 180_000;
/** Nobody waits longer than this to hear a translation because someone talks on, or a television does. */
const WAITED = 30_000;
/** Spoken turns kept for the screen. */
const REMEMBERED = 20;

/** What the outside world must do. The conversation never touches audio, the network or a clock. */
export type Order =
  | {do: 'interpret'; turn: number; draft: number; from: number; until: number}
  /** Stop working on every draft of this turn. */
  | {do: 'drop'; turn: number}
  | {do: 'speak'; turn: number; text: string; language: Language}
  /** The words of the current pause have been read. */
  | {do: 'read'; sentence: Sentence};

/**
 * Two people talking through ALO. The microphone is always open, so a turn can begin at any
 * moment, including over a translation. One translation is spoken at a time, in order.
 */
export class Conversation {
  readonly turns: Turn[] = [];
  private ids = 0;
  private now = 0;
  private drafts = 0;
  /** The microphone was taken away since the last turn. Nothing goes on across that: the sound in between is not ALO's to use. */
  private cut = false;
  /** The newest draft of each unfinished turn. Older answers are ignored. */
  private readonly latest = new Map<number, number>();

  started(at: number): Order[] {
    const last = this.turns.at(-1);
    this.begin(at, !this.cut && (last?.state === 'translating' || last?.state === 'waiting'));
    this.cut = false;
    return [];
  }

  paused(at: number): Order[] {
    const turn = this.talking();
    if (!turn) return [];
    turn.until = at;
    return [this.interpret(turn)];
  }

  /** `someoneElse` when the voice before the pause was probably not this person's. */
  resumed(at: number, someoneElse = false): Order[] {
    const turn = this.talking();
    // What came before the pause was not a person after all.
    if (!turn) return this.started(at);
    // They had said something whole, so this may be the other person's quick answer.
    const whole = someoneElse || turn.translation?.sentence === 'complete';
    if (whole || turn.until - turn.from >= LONG) { this.close(turn); this.begin(at, whole); return []; }
    const orders = this.dropDraft(turn);
    delete turn.translation;
    turn.carriedOn = true;
    return orders;
  }

  /** Time goes on. Called for every frame. */
  tick(at: number): Order[] {
    this.now = at;
    const old = this.turns.find(t => t.state === 'trouble' && t.trouble !== 'unheard' && at - t.until > GIVEN_UP);
    // The people are asked to say it again. Until they have been, it is not forgotten.
    if (old) { old.trouble = 'unheard'; return [{do: 'drop', turn: old.id}, ...this.next()]; }
    const turn = this.talking();
    if (!turn) return this.next();
    if (at - turn.from < LONGEST || this.isPaused(turn)) return this.next();
    turn.until = at;
    const order = this.interpret(turn);
    this.close(turn); this.begin(at, false);
    return [order];
  }

  /** The microphone was taken away. */
  interrupted(at: number): Order[] {
    const turn = this.talking();
    this.cut = true;
    return [...turn && !this.isPaused(turn) ? this.paused(at) : [], ...this.finished()];
  }

  finished(): Order[] {
    const turn = this.talking();
    if (!turn) return [];
    this.close(turn);
    return this.next();
  }

  interpreted(draft: number, translation: Translation): Order[] {
    const turn = this.answered(draft);
    if (!turn) return [];
    turn.translation = translation; turn.language = translation.from;
    delete turn.trouble;
    const orders: Order[] = turn.state === 'talking' ? [{do: 'read', sentence: translation.sentence}] : [];
    if (turn.state !== 'talking') { turn.state = 'waiting'; turn.since = this.now; }
    if (translation.sentence === 'middle') turn.notBefore = turn.until + UNFINISHED; else delete turn.notBefore;
    // While they may still go on, the next draft brings it again.
    if (turn.state === 'waiting') this.insert(turn, translation.also);
    return [...orders, ...this.join(), ...this.next()];
  }

  /** The sentence turned out to be unfinished after its translation had begun to arrive. */
  unfinished(id: number): Order[] {
    const turn = this.turns.find(t => t.id === id), {translation} = turn ?? {};
    if (!turn || !translation || (turn.state !== 'talking' && turn.state !== 'waiting')) return [];
    translation.sentence = 'middle'; turn.notBefore = turn.until + UNFINISHED;
    return [...turn.state === 'talking' ? [{do: 'read', sentence: 'middle'} as const] : [], ...this.join()];
  }

  /** The other person's words were in that turn too. They get turns of their own, right after it. */
  also(id: number, translations: Translation[]): Order[] {
    const turn = this.turns.find(t => t.id === id);
    if (turn) this.insert(turn, translations);
    return this.next();
  }

  private insert({id, until}: Turn, translations: Translation[] = []) {
    const at = this.turns.findIndex(t => t.id === id) + 1;
    this.turns.splice(at, 0, ...translations.map((translation): Turn => ({id: ++this.ids, from: until, until, state: 'waiting', since: this.now, language: translation.from, translation: {...translation, sentence: 'complete'}})));
  }

  /** Someone wants to hear the last translation into their language once more. */
  again(to: Language): Order[] {
    const turn = this.turns.findLast(t => t.state === 'done' && t.translation?.to === to);
    if (turn) this.repeat(turn);
    return this.next();
  }

  /** Says it once more, before anything that came after it. */
  private repeat(turn: Turn) {
    const {turns} = this, {translation, until, language} = turn;
    if (turns.some(t => t.translation === translation && t.state !== 'done')) return;
    // It was said in full, so nothing is ever joined to it.
    translation!.sentence = 'complete';
    turns.splice(turns.indexOf(turn) + 1, 0, {id: ++this.ids, from: until, until, state: 'waiting', since: this.now, language, translation, repeated: true});
  }

  /** It was not a person talking: an echo of ALO, or a cough. */
  ignore(id: number): Order[] {
    const at = this.turns.findIndex(t => t.id === id);
    if (at < 0) return [];
    const orders = this.dropDraft(this.turns[at]!);
    this.turns.splice(at, 1);
    return [...orders, ...this.next()];
  }

  failed(draft: number, trouble: Trouble): Order[] {
    const turn = this.answered(draft);
    if (!turn) return [];
    turn.trouble = trouble;
    if (turn.state !== 'talking') turn.state = 'trouble';
    return this.next();
  }

  /** Only half of it could be said, and there is no other half. Nothing counts as said. */
  broke(id: number, trouble: Trouble): Order[] {
    const turn = this.turns.find(t => t.id === id && t.state === 'speaking');
    if (!turn) return [];
    turn.state = 'trouble'; turn.trouble = trouble; delete turn.translation;
    return this.next();
  }

  /** Try a turn in trouble again. Its sound is still held. */
  retry(id: number): Order[] {
    const turn = this.turns.find(t => t.id === id && t.state === 'trouble');
    if (!turn) return [];
    turn.state = 'translating'; delete turn.trouble;
    return [this.interpret(turn)];
  }

  spoken(id: number): Order[] {
    const turn = this.turns.find(t => t.id === id && t.state === 'speaking');
    if (!turn) return [];
    turn.state = 'done';
    const done = this.turns.filter(t => t.state === 'done');
    for (const old of done.slice(0, -REMEMBERED)) this.turns.splice(this.turns.indexOf(old), 1);
    return this.next();
  }

  /** One thought, cut in two by a long pause, is translated again as a whole. Two people never are. */
  private join(): Order[] {
    const at = this.turns.findIndex((second, i) => {
      const first = this.turns[i - 1];
      return first && second.mayContinue && first.state === 'waiting' && first.translation?.sentence === 'middle' &&
        first.language === second.language && ['talking', 'translating', 'waiting'].includes(second.state) &&
        (this.isPaused(second) ? second.until : this.now) - first.from < LONG && this.now - first.from < JOINABLE;
    });
    if (at < 0) return [];
    const first = this.turns[at - 1]!, second = this.turns[at]!, paused = this.isPaused(second);
    this.turns.splice(at - 1, 1);
    second.from = first.from; second.mayContinue = first.mayContinue; second.carriedOn = true;
    if (!paused) return [{do: 'drop', turn: first.id}];
    const orders = this.dropDraft(second);
    delete second.translation;
    if (second.state === 'waiting') second.state = 'translating';
    return [{do: 'drop', turn: first.id}, ...orders, this.interpret(second)];
  }

  private begin(at: number, mayContinue: boolean) {
    this.turns.push({id: ++this.ids, from: at, until: at, state: 'talking', mayContinue});
  }

  private close(turn: Turn) {
    turn.state = turn.trouble ? 'trouble' : turn.translation ? 'waiting' : 'translating';
    if (turn.state === 'waiting') { turn.since = this.now; this.insert(turn, turn.translation!.also); }
  }

  private isPaused(turn: Turn) { return this.latest.has(turn.id) || !!turn.translation || !!turn.trouble; }

  /** Speaks the oldest waiting translation, unless one is playing or someone is talking. After a long wait it takes the next pause for breath. */
  private next(): Order[] {
    if (this.turns.some(t => t.state === 'speaking')) return [];
    const turn = this.turns.find(t => t.state === 'translating' || t.state === 'waiting');
    if (turn?.state !== 'waiting' || !turn.translation || this.now < (turn.notBefore ?? 0)) return [];
    const talking = this.talking(), waited = this.now - turn.since!;
    if (talking && !(waited > WAITED && this.isPaused(talking)) && waited < LONGEST) return [];
    turn.state = 'speaking';
    // It comes late, after a newer one was heard. "Send it" must not be the last word when "no, cancel it" was.
    const newer = this.turns.slice(this.turns.indexOf(turn) + 1).findLast(t => t.state === 'done' && t.translation?.to === turn.translation!.to);
    if (newer && !turn.repeated) this.repeat(newer);
    return [{do: 'speak', turn: turn.id, text: turn.translation.said, language: turn.translation.to}];
  }

  private talking() { return this.turns.findLast(t => t.state === 'talking'); }

  private interpret(turn: Turn): Order {
    const draft = ++this.drafts;
    this.latest.set(turn.id, draft);
    delete turn.trouble;
    return {do: 'interpret', turn: turn.id, draft, from: turn.from, until: turn.until};
  }

  private dropDraft(turn: Turn): Order[] {
    delete turn.trouble;
    // An answer may still be arriving after its first words.
    return this.latest.delete(turn.id) || turn.translation ? [{do: 'drop', turn: turn.id}] : [];
  }

  private answered(draft: number) {
    const id = [...this.latest].find(([, d]) => d === draft)?.[0];
    if (id === undefined) return;
    this.latest.delete(id);
    return this.turns.find(t => t.id === id && (t.state === 'talking' || t.state === 'translating'));
  }
}
