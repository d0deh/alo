import type {Translation} from '../conversation/conversation.ts';
import {letters, wordsOf} from '../conversation/script.ts';

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether most of these words are in that text. Two interpreters never write speech down in quite the same way. */
const includes = (text: string, part: string) => { const all = new Set(words(text)), some = words(part); return some.filter(w => all.has(w)).length * 3 >= some.length; };

const digits = (text: string) => text.match(/\p{N}/gu)?.length ?? 0;
/** Number words that stand for one digit, also in "two hundred and forty-eight", and those for two. Whole words only: الثلاثاء, الاثنين and الفندق are no numbers. */
const ONE = /^(zero|oh|one|two|three|four|five|six|seven|eight|nine|(twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|و?(اثنين|اثنان|ثنتين)|(و|ال)*(صفر|واحد|واحده|وحده|(ثلاث|اربع|خمس|ست|سبع|ثمان|تسع)(ه|يه|ين|ون|ميه|مايه)?|عشرين|عشرون|ميه|مايه|ميتين|مايتين))$/;
const TWO = /^(ten|eleven|twelve|(thir|four|fif|six|seven|eigh|nine)teen|(و|ال)*(عشره?|(احد|اثن)عشر?|(ثلاث|اربع|خمس|ست|سبع|ثمان|تسع)ط?عشر?|صفرين))$/;
/** The month of a date is often said by its name, and a time in words. */
const DATE = /(^|[^\p{N}])\p{N}{1,2}[/:]\p{N}{1,2}(?:[/, ]+\p{N}{4})?(?!\p{N})/gu;
const inWords = (text: string) => wordsOf(text).reduce((sum, w) => sum + (ONE.test(w) ? 1 : TWO.test(w) ? 2 : 0), 0);
/** Whether some of a long number is missing. It may also be said in words, but "between nine and ten" was no part of it. */
const lostDigits = ({heard, said}: Pick<Translation, 'heard' | 'said'>) => {
  const all = digits(heard.replace(DATE, ''));
  return all >= 7 && digits(said.replace(DATE, '')) + Math.max(0, inWords(said) - inWords(heard)) < all;
};

/**
 * Whether a finished translation is so much shorter than what was heard that the interpreter may have stopped partway.
 * Arabic usually needs three letters for four of English, so this also asks about some that are only brief.
 * Someone who spoke for a while and has hardly any words written down was heard only in part. A digit is a whole word.
 */
export const stoppedShort = ({heard, said, from, to}: Translation, clear = 0) =>
  lostDigits({heard, said}) || letters(heard, from) >= 40 && letters(said, to) < letters(heard, from) * (to === 'en' ? 0.95 : 0.66) ||
  clear >= 3000 && (heard.match(/\p{L}/gu)?.length ?? 0) + 4 * digits(heard) < clear / 200;

/**
 * What the live interpreter left out: the second of two people, or the end of a long turn. `everyone` is what a second
 * interpreter heard, `clear` how many milliseconds of clear voice there were. An unfinished translation is said again whole,
 * because half a sentence on its own means nothing.
 */
export function missed(translation: Translation, everyone: Translation[], clear = 0): Translation[] {
  if (everyone.every(t => t.from === everyone[0]?.from)) {
    const [first] = everyone, said = everyone.map(t => t.said).join(' ');
    if (!first || first.from !== translation.from || !stoppedShort(translation, clear)) return [];
    const digitsBack = lostDigits(translation) && !lostDigits({heard: translation.heard, said});
    if (!digitsBack && letters(translation.said, translation.to) * 1.25 > letters(said, translation.to)) return [];
    return [{...first, heard: everyone.map(t => t.heard).join(' '), said}];
  }
  return everyone.filter(t => t.from === translation.from ? !includes(translation.heard, t.heard) : letters(translation.said, t.to) * 2 < letters(t.said, t.to) || !includes(translation.said, t.said));
}
