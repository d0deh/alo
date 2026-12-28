import {FRAME_MS} from './voice.ts';

/** What the words so far say about the sentence. `unknown` until a transcript has been read. */
export type Sentence = 'complete' | 'middle' | 'unknown';

/** Milliseconds of quiet before a turn ends, counted from the last voiced sound, never from a transcript. */
export type Patience = {
  least: number;
  /** Someone who has paused will do it again. ALO waits this much longer than their longest pause in this turn, */
  extra: number;
  /** but no longer than this. */
  most: number;
};
export type Pace = 'quick' | 'normal' | 'patient';
/** Chosen on the tuning recordings; see docs/measurements.md. */
export const paces: Record<Pace, Patience> = {
  quick: {least: 1200, extra: 600, most: 2000},
  normal: {least: 1600, extra: 1200, most: 2200},
  patient: {least: 2000, extra: 1200, most: 3200},
};
/** The words show that the sentence is not finished. */
export const UNFINISHED = 3200;

const VOICE_ON = .5, VOICE_OFF = .35;
/** A click or a bump is shorter than this. "No" and "إيه" are longer. */
const SHORTEST_VOICE = 96;
/** Long enough to be a pause and not the gap inside a word. */
const SHORTEST_PAUSE = 192;
/** A quiet word can flicker while it begins. */
const FLICKER = 64;

export type TurnEvent =
  /** Someone began to talk. */
  | {type: 'started'; at: number}
  /** A pause: time to prepare a translation in case this was the end. */
  | {type: 'paused'; at: number}
  /** It was only a pause. Anything prepared is out of date. */
  | {type: 'resumed'; at: number; pause: number}
  /** They have finished. */
  | {type: 'finished'; at: number; soundEnded: number};

/** Decides when one person has finished talking. Its only clock is the microphone's. */
export class TurnListener {
  private now = 0;
  private voiced = 0;
  private began = 0;
  private flicker = 0;
  private lastVoice = 0;
  private state: 'quiet' | 'talking' | 'pausing' = 'quiet';
  private sentence: Sentence = 'unknown';
  /** Their longest pause in this turn. */
  private longest = 0;
  patience: Patience;

  constructor(patience: Patience = paces.normal) { this.patience = patience; }

  /** One frame of sound, as the voice model's 0 to 1, and when it began in microphone time. */
  frame(voice: number, at: number): TurnEvent | null {
    this.now = at + FRAME_MS;
    return voice >= (this.state === 'talking' ? VOICE_OFF : VOICE_ON) ? this.voice() : this.silence();
  }

  /** What the words of the current pause say. Ignored once the person is talking again. */
  read(sentence: Sentence) { if (this.state === 'pausing') this.sentence = sentence; }

  /** The microphone was taken away. Whatever was said until now is a turn. */
  cut(): TurnEvent | null {
    if (this.state === 'quiet') return null;
    this.state = 'quiet'; this.voiced = 0;
    return {type: 'finished', at: this.now, soundEnded: this.lastVoice};
  }

  private voice(): TurnEvent | null {
    if (!this.voiced) this.began = this.now - FRAME_MS;
    this.voiced += FRAME_MS; this.flicker = 0;
    if (this.state === 'talking') { this.lastVoice = this.now; return null; }
    if (this.voiced < SHORTEST_VOICE) return null;
    const pausing = this.state === 'pausing', {began} = this, pause = began - this.lastVoice;
    this.longest = pausing ? Math.max(this.longest, pause) : 0;
    this.state = 'talking'; this.sentence = 'unknown'; this.lastVoice = this.now;
    return pausing ? {type: 'resumed', at: began, pause} : {type: 'started', at: began};
  }

  private silence(): TurnEvent | null {
    if (this.state === 'talking' || (this.flicker += FRAME_MS) > FLICKER) this.voiced = 0;
    const quiet = this.now - this.lastVoice;
    if (this.state === 'talking' && quiet >= SHORTEST_PAUSE) { this.state = 'pausing'; return {type: 'paused', at: this.now}; }
    // Not while a voice may just be starting.
    if (this.state === 'pausing' && !this.voiced && quiet >= this.wait()) {
      this.state = 'quiet';
      return {type: 'finished', at: this.now, soundEnded: this.lastVoice};
    }
    return null;
  }

  private wait() {
    const {least, extra, most} = this.patience;
    if (this.sentence === 'middle') return UNFINISHED;
    return this.sentence === 'complete' ? least : Math.min(most, Math.max(least, this.longest ? this.longest + extra : 0));
  }
}
