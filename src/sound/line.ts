import {Resampler} from './resampler.ts';

/** How far ahead playback starts when nothing is playing, so that late pieces still join. */
const HEAD_START = 0.12;
/** With this much waiting already, nothing can be late and it starts at once. */
const PLENTY = 0.4;
/** Long pieces are converted a little at a time, so no single block of output is late. */
const BITE = 2048;

type Piece = {samples: Int16Array; rate: number};
type Turn = {turn: number; pieces: Piece[]; ended: boolean; resampler?: Resampler; rate?: number};

/** Everything ALO says, as one continuous sound. Turns play in the order they began, each until it is ended. */
export class PlaybackLine {
  private readonly turns: Turn[] = [];
  private dry = true;
  private wait = 0;
  private readonly rate: number;
  private readonly onPlayed: (turn: number, offset: number) => void;

  /** `onPlayed` gets the place in the current block just after the turn's last sample. */
  constructor(rate: number, onPlayed: (turn: number, offset: number) => void) {
    this.rate = rate;
    this.onPlayed = onPlayed;
  }

  add(turn: number, samples: Int16Array, rate: number) {
    const {pieces} = this.find(turn);
    for (let i = 0; i < samples.length; i += BITE) pieces.push({samples: samples.subarray(i, i + BITE), rate});
  }

  end(turn: number) { this.find(turn).ended = true; }

  /** Forgets everything not yet played. */
  clear() { this.turns.length = 0; this.dry = true; this.wait = 0; }

  /** Writes the next block, and returns the place just after its last sample of speech, or 0 without speech. */
  fill(out: Float32Array): number {
    out.fill(0);
    let at = 0, spoken = 0;
    while (at < out.length) {
      const turn = this.turns[0];
      if (!turn || (!turn.pieces.length && !turn.ended)) {
        const rest = this.speak(turn, out, at);
        if (rest) { at += rest; spoken = at; }
        if (at < out.length) this.dry = true;
        break;
      }
      if (this.dry && turn.pieces.length) {
        this.dry = false;
        const ready = turn.pieces.reduce((sum, {samples, rate}) => sum + samples.length / rate, 0);
        this.wait = ready >= PLENTY ? 0 : Math.round(HEAD_START * this.rate);
      }
      if (this.wait) {
        const skipped = Math.min(this.wait, out.length - at);
        this.wait -= skipped; at += skipped;
        continue;
      }
      const made = this.speak(turn, out, at);
      if (made) { at += made; spoken = at; continue; }
      this.feed(turn, at);
    }
    return spoken;
  }

  private speak(turn: Turn | undefined, out: Float32Array, at: number) { return turn?.resampler?.pull(out, at) ?? 0; }

  /** The resampler has given all it can: hand it the next piece, or close it when the turn or its rate ends. */
  private feed(turn: Turn, at: number) {
    const piece = turn.pieces[0];
    if (turn.resampler && piece?.rate !== turn.rate) {
      if (!turn.resampler.finish()) delete turn.resampler;
    } else if (piece) {
      turn.resampler ??= new Resampler(piece.rate, this.rate);
      turn.rate = piece.rate;
      turn.resampler.push(piece.samples, 1 / 32768);
      turn.pieces.shift();
    } else {
      this.turns.shift();
      this.onPlayed(turn.turn, at);
    }
  }

  private find(turn: number): Turn {
    let found = this.turns.find(t => t.turn === turn);
    if (!found) this.turns.push(found = {turn, pieces: [], ended: false});
    return found;
  }
}
