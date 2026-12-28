import type {Language, Trouble} from '../conversation/conversation.ts';
import type {Pace} from '../listening/turn.ts';

/** Two people, one on each side of the cord. */
export type Side = 'near' | 'far';

/** Microphone and loudspeaker. `openSound` is called directly inside a tap, before anything is awaited. */
export type Sound = {
  /** 512 samples at 16 kHz, with the time of the first sample in milliseconds since opening. Never stops during playback. */
  onFrame(listener: (frame: Float32Array, at: number, playing: boolean) => void): void;
  /** Sound already heard, for sending or sending again. Positions in milliseconds, as given to `onFrame`. */
  heard(from: number, until: number): Int16Array;
  /** Adds speech to one turn's playback. Pieces join without a gap. */
  play(turn: number, samples: Int16Array, rate: number): void;
  /** Silences everything at once. `onPlayed` never fires for it. */
  stopPlay(): void;
  /** No more pieces for this turn. `onPlayed` fires when the last of it has been heard. */
  endPlay(turn: number): void;
  onPlayed(listener: (turn: number) => void): void;
  /** A phone call, a lost microphone, or a suspended page. Not for a moment's gap that mends itself. */
  /** `talking`: whether someone is in the middle of saying something. A short gap matters only then. */
  onInterrupted(listener: (reason: 'call' | 'microphone' | 'hidden') => void, talking?: () => boolean): void;
  /** What was in the way seems to be gone, so coming back may work without a tap. */
  onAble(listener: () => void): void;
  /** Inside a tap, or `alone`: then it never takes the microphone from something that is still using it, unless that was the phone's `own` voice, for ALO. */
  resume(alone?: boolean, own?: boolean): Promise<void>;
  close(): void;
};
/** Who translates, so people are told the truth about where their words go. */
export type Service = 'google' | 'cloudflare';
export type SoundProblem = 'refused' | 'no-microphone' | 'unsupported';

/** Everything the screen shows. The screen holds no conversation logic. */
export type Picture =
  | {show: 'passcode'; wrong?: boolean; waitSeconds?: number}
  | {show: 'first'; starting?: boolean; problem?: SoundProblem; by: Service}
  | {show: 'talk';
      /** Which side a voice belongs to, or `unknown` until the words say. Null when nobody is talking. */
      talking: Side | 'unknown' | null;
      /** Someone has finished and the translation for this side is on its way. `both` until the words say whose it is. */
      coming: Side | 'both' | null;
      /** Words on each side: `large` is a translation to read, `small` is what that person said. `fresh`: not spoken yet. */
      words: Record<Side, {large?: string; small?: string; fresh?: boolean}>;
      /** The side whose translation is being spoken, and how much of it has been heard, 0 to 1. */
      speaking: {side: Side; progress: number} | null;
      /** The side whose last translation could not be said aloud on this phone. */
      silent?: Side | null;
      /** The side whose translation is the newest. The other side's belongs to something said before. */
      newest?: Side | null;
      /** Someone was not understood, and is asked to say it again. The words of before stay. */
      unheard?: boolean;
      /** The microphone is away for a moment, and ALO is getting it back. */
      wait?: boolean;
      /** The last backup is translating, which makes more mistakes. */
      backup?: boolean}
  /** `begun`: a conversation is under way, and unless it was interrupted the microphone still listens. */
  | {show: 'stopped'; why: Exclude<Trouble, 'unheard'> | 'interrupted' | /** In a country where ALO may not be used. */ 'away'; begun?: boolean};

export type Tap = 'swap' | 'start' | 'resume' | 'end' | 'turn-around' | 'report' | {passcode: string} | {again: Side};

export type Screen = {
  draw(picture: Picture): void;
  /** Loudness of the microphone now, 0 to 1. Called for every frame; must be cheap. */
  level(value: number): void;
  onTap(listener: (tap: Tap) => void): void;
};
export type ScreenOptions = {near: Language; far: Language; facing: boolean; /** The far half was turned. */ onTurn?: (facing: boolean) => void;
  /** Changed in place when someone chooses. */
  settings: Settings; onSettings?: () => void};

export type Colour = 'blue' | 'red' | 'yellow' | 'green';
/** What the holder of the phone has chosen. `pace` is how long ALO waits after someone stops. */
export type Settings = {colour: Colour; light: 'auto' | 'light' | 'dark'; voice: 'woman' | 'man'; pace: Pace};
