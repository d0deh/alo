import {wordsOf} from '../conversation/script.ts';

/**
 * Whether what the microphone heard is ALO's own voice coming back. Every word must have just been said, in the same
 * order, give or take a misheard letter in a longer sentence. One different word is a person correcting what ALO said, and is kept: an echo
 * translated by mistake does less harm than a correction nobody hears.
 */
export function isEcho(heard: string, said: string): boolean {
  const a = wordsOf(heard), b = wordsOf(said);
  // A single word is more likely a person's "yes" or "no".
  if (!a.length || a.length === 1 && b.length > 1) return false;
  let at = 0;
  // A short piece must match as it stands. In a longer one the microphone may have missed a word or two.
  if (a.length < 4) return b.some((_, start) => a.every((word, i) => word === b[start + i]) && !turns(b[start - 1]) && !turns(b[start + a.length]));
  for (const word of a) {
    const found = b.findIndex((other, i) => i >= at && i < at + 4 + (at ? 0 : b.length) && (a.length < FEW ? word === other : same(word, other)));
    if (found < 0 || at && b.slice(at, found).some(matters) || !at && turns(b[found - 1])) return false;
    at = found + 1;
  }
  return !turns(b[at]);
}

/** In fewer words than this, one letter may be the correction: "my name is Marie" answers "my name is Maria". */
const FEW = 6;
/** Without this word next to it, the same words say the opposite: "it needs a booking" answers "it doesn't need a booking". */
const turns = (word = '') => NOT.has(word);
const NOT = new Set('no not nor t never without cannot لا ما مو مب مهو مهب مش موب لم لن ليس ليست بدون غير بلا'.split(' '));
/** Number words must match exactly: eight and eighty are one letter apart. */
const NUMBER = /^(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twel|thir|fif|twent|hundred|thousand|million|half|quarter)|^(ال|و|ب|ل)*(صفر|واحد|اثن|ثنت|ثلا|اربع|خمس|ست|سبع|ثما|تسع|عشر|ميه|ميت|مئ|الف$|الفين|الاف|نص|ربع)/;

/** A word whose absence makes a different sentence: "I do want it" answers "I do not want it". */
const matters = (word: string) => word.length > 3 || /\p{N}/u.test(word) || SMALL.has(word);
const SMALL = new Set('no not nor t one two six ten لا ما مو مب لم لن ولا مش موب ست'.split(' '));

/** Numbers must match exactly. Longer words may differ by a letter. */
function same(a: string, b = ''): boolean {
  if (a === b) return true;
  if (/\p{N}/u.test(a + b) || NUMBER.test(a) || NUMBER.test(b) || Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let start = 0, end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return Math.max(a.length, b.length) - start - end <= 1;
}
