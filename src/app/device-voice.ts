import type {Language} from '../conversation/conversation.ts';

/** Says a translation aloud. */
export type Voice = {
  /** Called inside a tap: iPhones stay silent otherwise. */
  unlock(): void;
  /** Resolves when it has been said, or with `false` if this phone couldn't. */
  say(text: string, language: Language, heard: (progress: number) => void): Promise<boolean>;
  stop(): void;
};

const ACCENT: Record<Language, string> = {ar: 'ar-SA', en: 'en-US'};
/** Some phones never report that speech ended. */
const SLOWEST_LETTER = 160, SPARE = 4000;

/** The phone's own voice. Costs nothing and works offline, but how good it sounds is up to the phone. */
export class DeviceVoice implements Voice {
  private stopped = 0;
  private unlocked = false;
  /** Held so the browser cannot throw away speech that is still playing. */
  private playing?: SpeechSynthesisUtterance;
  private finish?: (said: boolean) => void;

  unlock() {
    // Once is enough, and on an iPhone even this may take the microphone away.
    if (this.unlocked || !('speechSynthesis' in window)) return;
    this.unlocked = true;
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  }

  async say(text: string, language: Language, heard: (progress: number) => void) {
    if (!('speechSynthesis' in window)) return false;
    const accent = ACCENT[language] ?? language, voices = speechSynthesis.getVoices().filter(v => v.lang.replace('_', '-').startsWith(language));
    // Without a voice for this language some phones read it in another one, which is worse than silence.
    if (speechSynthesis.getVoices().length && !voices.length) return false;
    // A voice on the phone keeps the words on the phone. That matters more than the accent.
    const score = (v: SpeechSynthesisVoice) => (v.lang.replace('_', '-') === accent ? 1 : 0) + (v.localService ? 2 : 0);
    const voice = voices.sort((a, b) => score(b) - score(a))[0], run = this.stopped;
    let before = 0;
    // Chrome gives up on long speech, so it is said a sentence at a time.
    for (const part of sentences(text)) {
      if (run !== this.stopped) return true;
      const start = before;
      if (!await this.part(part, accent, voice, at => heard((start + at) / text.length)) && run === this.stopped) return false;
      before += part.length;
      if (run === this.stopped) heard(before / text.length);
    }
    return true;
  }

  stop() {
    this.stopped++;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    // Some phones never say that cancelled speech ended.
    this.finish?.(true);
  }

  private part(text: string, accent: string, voice: SpeechSynthesisVoice | undefined, heard: (letters: number) => void): Promise<boolean> {
    return new Promise(resolve => {
      const speech = new SpeechSynthesisUtterance(text);
      const done = (said: boolean) => { clearTimeout(timer); if (this.playing === speech) { delete this.playing; delete this.finish; } resolve(said); };
      this.playing = speech; this.finish = done;
      speech.lang = accent; if (voice) speech.voice = voice;
      let started = false;
      // Some phones never say it ended. One that never began was not heard.
      const timer = setTimeout(() => { speechSynthesis.cancel(); done(started); }, SPARE + text.length * SLOWEST_LETTER);
      speech.onboundary = event => heard(event.charIndex);
      speech.onstart = () => { started = true; };
      speech.onend = () => done(true); speech.onerror = () => done(false);
      speechSynthesis.speak(speech);
    });
  }
}

/** Divides after sentence marks, and long sentences at a comma or space. Joined again they are the same text. */
export function sentences(text: string, longest = 180): string[] {
  const parts: string[] = [];
  for (const sentence of text.match(/[^.!?؟…\n]+[.!?؟…\n]*\s*|[.!?؟…\n]+\s*/g) ?? []) {
    let rest = sentence;
    while (rest.length > longest) {
      const room = rest.slice(0, longest), at = Math.max(room.lastIndexOf('،'), room.lastIndexOf(','), room.lastIndexOf('؛')), cut = (at > longest / 3 ? at : room.lastIndexOf(' ')) + 1 || longest;
      parts.push(rest.slice(0, cut)); rest = rest.slice(cut);
    }
    // "3.5" and "a.m." are not ends of sentences.
    const last = parts.at(-1);
    if (last && !/\s$/.test(last) && last.length + rest.length <= longest) parts[parts.length - 1] = last + rest; else if (rest) parts.push(rest);
  }
  return parts;
}
