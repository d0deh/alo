import type {Conversation, Language, Turn} from '../conversation/conversation.ts';
import type {Picture, Side} from './contract.ts';

/** What the screen shows for a conversation. `near` is the language of the side with the buttons. */
export function talkPicture(conversation: Conversation, near: Language, progress: number, silent: Language | null = null): Extract<Picture, {show: 'talk'}> {
  const {turns} = conversation, side = (language: Language): Side => language === near ? 'near' : 'far', other = (s: Side): Side => s === 'near' ? 'far' : 'near';
  const words: Record<Side, {large?: string; small?: string; fresh?: boolean}> = {near: {}, far: {}};
  // Whoever is waiting can already read what the other person has finished saying, unless they are still hearing the one before.
  const speaking = turns.find(t => t.state === 'speaking'), talking = turns.findLast(t => t.state === 'talking');
  let newest: Side | null = null;
  // Behind someone who talks on, the next ones can be read already. Half a sentence may still change, and nobody reads ahead of what they are hearing.
  const behind = turns.filter(t => t.state === 'translating' || t.state === 'waiting'), settled = ({translation: t, repeated}: Turn) => t && !repeated && t.sentence !== 'middle' && (!t.speech || t.speech.done && !t.speech.trouble);
  const end = behind.findIndex(t => t.state === 'translating' || !settled(t)), early = (end < 0 ? behind : behind.slice(0, end)).filter(t => t.translation!.to !== speaking?.translation?.to);
  const shown = (turn: Turn) => turn.translation && (turn.state === 'done' || turn.state === 'speaking' || early.includes(turn));
  // What is being said now comes last, even if it was said before the others.
  for (const turn of speaking ? [...turns, speaking] : turns) if (shown(turn)) {
    const {from, to, heard, said} = turn.translation!;
    words[side(to)].large = said; words[side(to)].fresh = turn.state === 'waiting'; words[side(from)].small = heard; newest = side(to);
  }
  // Something heard before is not on its way.
  const coming = behind.find(t => !t.repeated && !early.includes(t));
  return {
    show: 'talk',
    talking: talking ? talking.language ? side(talking.language) : 'unknown' : null,
    coming: !coming ? null : coming.language ? other(side(coming.language)) : talking ? null : 'both',
    words, newest,
    speaking: speaking?.translation ? {side: side(speaking.translation.to), progress} : null,
    // Said only while the words on the screen, or the ones coming, are its work.
    backup: !!(speaking ?? turns.findLast(t => t.translation))?.translation?.standIn,
    silent: silent === null ? null : side(silent),
  };
}
