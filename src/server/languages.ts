import type {Language} from '../conversation/conversation.ts';

/** Only languages that have been tested. `locale` is what to listen for, `speech` how a translation into it should sound, `manners` how to speak to a stranger in it. */
const languages: Record<Language, {name: string; locale: string; speech: string; manners?: string}> = {
  ar: {name: 'Arabic', locale: 'ar-SA', speech: 'everyday polite Saudi Arabic, the way people talk, not formal written Arabic',
    manners: 'In Arabic, "please" is لو سمحت, never تكفى or تكفين, and "sir" or "ma\'am" is left out. Unless you know, do not guess whether someone is a man or a woman.'},
  en: {name: 'English', locale: 'en-US', speech: 'everyday polite spoken English'},
};
export type Pair = [Language, Language];

export const language = (code: Language) => languages[code]!;
export const manners = (pair: Pair) => pair.map(code => language(code).manners).filter(Boolean).map(text => text + ' ').join('');
export const isPair = (codes: unknown[]): codes is Pair =>
  codes.length === 2 && codes[0] !== codes[1] && codes.every(c => typeof c === 'string' && Object.hasOwn(languages, c));
