import type {Language} from './conversation.ts';

const SCRIPT: Record<Language, RegExp> = {ar: /\p{Script=Arabic}/gu, en: /\p{Script=Latin}/gu};
/** How many letters of a language's writing are in a text. */
export const letters = (text: string, language: Language) => text.match(SCRIPT[language]!)?.length ?? 0;
/** Which of two languages a text is mostly written in, if it has letters at all. */
export function writtenIn(text: string, [a, b]: readonly [Language, Language]): Language | undefined {
  const first = letters(text, a), second = letters(text, b);
  return first || second ? first >= second ? a : b : undefined;
}
/** A booking or gate code, such as ORD-5749, is said the same in both languages. "Room 12" and غرفة 12 are not. */
const CODE = 6;
/** An email or web address, and a name spelled out in Latin letters, stay as they are in Arabic too. */
const SAME = /[\w.+-]+@[\w.-]+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|edu|gov|info|app|dev|co|io|uk|sa|ae|kw|qa|bh|om)\b|\b[a-z](?:[-.,\s]+[a-z]\b){2,}/gi;
/** The words that tell which language someone is speaking. */
export const telling = (text: string) => text.replace(SAME, ' ');
/** The language someone is speaking, as far as what was heard tells. */
export const spokenIn = (heard: string, pair: readonly [Language, Language]) => writtenIn(telling(heard), pair) ?? writtenIn(heard, pair);
/** Arabic is written several ways for one sound, and transcripts vary. */
export const wordsOf = (text: string) => text.normalize('NFKD').toLowerCase()
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[\u0622\u0623\u0625]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Nearly the same words. Numbers are left out: they are the same in both languages. */
function sameWords(one: string, other: string) {
  const [a, b] = [one, other].map(text => new Set(wordsOf(text).filter(word => /\p{L}/u.test(word)))) as [Set<string>, Set<string>];
  return [...a].filter(word => b.has(word)).length >= Math.max(a.size, b.size) * 0.8;
}
/** Interpreters sometimes repeat what they heard instead of translating it. A few foreign names in a translation are fine. */
function isRepeated(heard: string, whole: string, from: Language, to: Language) {
  const said = telling(whole);
  return !(/\p{N}/u.test(said) && !/\p{Ll}|\p{Lo}\p{Mn}*\p{Lo}/u.test(said) && letters(said, from) <= CODE) && (letters(said, from) > 2 * letters(said, to) || /\p{L}/u.test(said) && sameWords(said, telling(heard)));
}

/**
 * What was heard and the translation are in one language, but not the same words. Either the interpreter answered instead of translating, or it
 * wrote down one language in the letters of the other: "Waalaikumsalam", "And upon you be peace." Only another interpreter can tell.
 */
export function isUnclear(heard: string, said: string, pair: readonly [Language, Language]) {
  const [one, other] = [heard, said].map(telling) as [string, string], language = writtenIn(one, pair);
  return !!language && language === writtenIn(other, pair) && !sameWords(one, other);
}

/** Longer than a title or a company's name. */
const STRAY = 30;
/** Whether a translation still arriving has turned into something else: a stretch in the language it came from, or far more than was said. */
export function strays(heard: string, said: string, from: Language, to: Language): boolean {
  const since = telling(said.slice([...said.matchAll(SCRIPT[to]!)].at(-1)?.index ?? 0));
  return letters(since, from) > STRAY || letters(said, to) > 4 * ((heard.match(/\p{L}/gu)?.length ?? 0) + 4 * (heard.match(/\p{N}/gu)?.length ?? 0)) + 60;
}

/**
 * Whether a sentence with Arabic in it was said in English all the same. The Arabic is then a name or a dish, which is still there
 * in the translation: "Good morning محمد", صباح الخير محمد. Arabic said again in other words is not: عندكم WhatsApp؟, هل لديكم واتساب؟
 */
function inEnglish(heard: string, said: string) {
  const all = wordsOf(telling(heard)), arabic = all.filter(word => letters(word, 'ar')), theirs = wordsOf(said), there = theirs.join('');
  // الـ meeting: only Arabic puts its "the" before a foreign word.
  if (/(?:^|[^\p{L}])(?:[وبل]?ال|لل)\u0640?\s*\p{Script=Latin}/u.test(heard) || arabic.some(word => ASKING.has(word))) return false;
  return all.filter(word => letters(word, 'en')).length > 3 * arabic.length || arabic.every(word => word === 'يا' || (word.length < 3 ? theirs.some(w => w === word || w.replace(/^[وبل]/, '') === word) : there.includes(root(word))));
}
/** Without what Arabic adds in front and changes at the end: "Two كبسة" is كبستين, and نورة is also written نورا. */
const root = (word: string) => word.replace(/^(?:وال|بال|لل|ال)(?=..)/, '').replace(/^[وبل](?=...)/, '').replace(/(..)(?:ات|[هاوي])$/, '$1');
/** Words that carry an Arabic sentence, and that nobody uses as a name inside an English one. */
const ASKING = new Set('عندكم عندك ممكن وين اين ابغي ابغا ابي نبغي نبي اريد فيه لازم وش ايش ليش متي'.split(' '));

/** Someone who says only a number is written down in digits, which belong to no language. The translation's own words tell. */
function digitsSpoken(heard: string, said: string, pair: readonly [Language, Language]) {
  const to = /\p{N}/u.test(heard) ? writtenIn(said, pair) : undefined;
  return to && pair.find(l => l !== to);
}

/**
 * Which way a translation goes, or nothing if it only repeats what was heard. What was heard decides: a language with no
 * letters in it was not spoken, whatever the interpreter says. Among those that are there, the interpreter's word comes first.
 */
export function direction(heard: string, said: string, pair: readonly [Language, Language], claimed?: Language): {from: Language; to: Language} | undefined {
  const most = spokenIn(heard, pair);
  const spoken = most ? [claimed, most, ...pair].filter(l => l && letters(heard, l) && (l !== 'en' || inEnglish(heard, said))) : [claimed ?? digitsSpoken(heard, said, pair)];
  for (const from of spoken) {
    const to = pair.find(l => l !== from)!;
    if (from && !isRepeated(heard, said, from, to)) return {from, to};
  }
}
