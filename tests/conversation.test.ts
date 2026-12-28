import {describe, expect, it} from 'vitest';
import {Conversation, type Order, type Translation} from '../src/conversation/conversation.ts';

const says = (said: string, sentence: Translation['sentence'] = 'complete'): Translation => ({from: 'ar', to: 'en', heard: '…', said, sentence});
const draftOf = (orders: Order[]) => { const o = orders.find(o => o.do === 'interpret'); if (o?.do !== 'interpret') throw new Error('no draft'); return o; };
const spoken = (orders: Order[]) => orders.flatMap(o => o.do === 'speak' ? [o.text] : []);

describe('conversation', () => {
  it('has the translation ready before the turn finishes, and speaks at once', () => {
    const c = new Conversation(); c.started(0);
    const {draft} = draftOf(c.paused(2000));
    expect(c.interpreted(draft, says('Hello'))).toEqual([{do: 'read', sentence: 'complete'}]);
    expect(spoken(c.finished())).toEqual(['Hello']);
  });
  it('throws a draft away when the person goes on, and translates the whole turn', () => {
    const c = new Conversation(); c.started(0);
    const first = draftOf(c.paused(1000));
    expect(c.resumed(2000)).toEqual([{do: 'drop', turn: 1}]);
    expect(c.interpreted(first.draft, says('I want'))).toEqual([]);
    const second = draftOf(c.paused(3000));
    expect(second).toMatchObject({from: 0, until: 3000});
    c.interpreted(second.draft, says('I want tea'));
    expect(spoken(c.finished())).toEqual(['I want tea']);
  });
  it('joins one thought cut in two before it was spoken', () => {
    const c = new Conversation(); c.started(0);
    const first = draftOf(c.paused(1000)); c.finished(); c.started(2500);
    expect(c.interpreted(first.draft, says('I want', 'middle'))).toEqual([]);
    const second = draftOf(c.paused(4000)), whole = c.interpreted(second.draft, says('tea'));
    expect(c.turns).toHaveLength(1);
    expect(draftOf(whole)).toMatchObject({from: 0, until: 4000});
    c.finished();
    expect(spoken(c.interpreted(draftOf(whole).draft, says('I want tea')))).toEqual(['I want tea']);
  });
  it('joins them too when the first answer comes last', () => {
    const c = new Conversation(); c.started(0);
    const first = draftOf(c.paused(1000)); c.finished(); c.started(2500);
    c.interpreted(draftOf(c.paused(4000)).draft, says('tea')); c.finished();
    expect(draftOf(c.interpreted(first.draft, says('I want', 'middle')))).toMatchObject({from: 0, until: 4000});
  });
  it('never joins two people, even if the first stopped in the middle', () => {
    const c = new Conversation(); c.started(0);
    const first = draftOf(c.paused(1000)); c.finished(); c.started(2500);
    c.interpreted(first.draft, says('I want', 'middle'));
    c.interpreted(draftOf(c.paused(4000)).draft, {...says('وش تبي؟'), from: 'en', to: 'ar'});
    c.finished();
    expect(spoken(c.tick(6000))).toEqual(['I want']);
    expect(spoken(c.spoken(1))).toEqual(['وش تبي؟']);
  });
  it('divides a long story at a pause, and speaks all of it in order', () => {
    const c = new Conversation(); c.started(0);
    c.interpreted(draftOf(c.paused(45_000)).draft, says('part one', 'middle')); c.resumed(46_000);
    expect(c.turns.map(t => t.state)).toEqual(['waiting', 'talking']);
    c.interpreted(draftOf(c.paused(50_000)).draft, says('part two'));
    c.finished();
    expect(spoken(c.tick(52_000))).toEqual(['part one']);
    expect(spoken(c.spoken(1))).toEqual(['part two']);
  });
  it('divides someone who never pauses, without a gap', () => {
    const c = new Conversation(); c.started(0);
    expect(c.tick(54_000)).toEqual([]);
    expect(draftOf(c.tick(55_000))).toMatchObject({from: 0, until: 55_000});
    expect(c.turns.at(-1)).toMatchObject({from: 55_000, state: 'talking'});
  });
  it('waits the full time when it learns late that a sentence was unfinished', () => {
    const c = new Conversation(); c.started(0);
    const {draft} = draftOf(c.paused(1000)); c.tick(3000); c.finished();
    expect(spoken(c.interpreted(draft, says('I need to go to', 'middle')))).toEqual([]);
    expect(c.tick(4000)).toEqual([]);
    expect(spoken(c.tick(4300))).toEqual(['I need to go to']);
  });
  it('takes a voice after a whole sentence as possibly someone else', () => {
    const c = new Conversation(); c.started(0);
    c.interpreted(draftOf(c.paused(1000)).draft, says('Are you coming?')); c.resumed(1800);
    c.interpreted(draftOf(c.paused(2500)).draft, {...says('إيه'), from: 'en', to: 'ar'});
    expect(spoken(c.finished())).toEqual(['Are you coming?']);
    expect(spoken(c.spoken(1))).toEqual(['إيه']);
  });
  it('does not translate a turn twice when the microphone is taken away', () => {
    const c = new Conversation(); c.started(0);
    c.interpreted(draftOf(c.paused(1000)).draft, says('Hello'));
    expect(c.interrupted(1500)).toEqual([{do: 'speak', turn: 1, text: 'Hello', language: 'en'}]);
    const d = new Conversation(); d.started(0);
    expect(draftOf(d.interrupted(800))).toMatchObject({from: 0, until: 800});
  });
  it('hears a person who carries on after an echo', () => {
    const c = new Conversation(); c.started(0); c.paused(1000);
    c.ignore(1);
    expect(c.turns).toEqual([]);
    c.resumed(1500);
    expect(c.turns).toMatchObject([{from: 1500, state: 'talking'}]);
  });
  it('keeps what is said over a translation, and speaks it next', () => {
    const c = new Conversation(); c.started(0);
    c.interpreted(draftOf(c.paused(1000)).draft, says('first')); c.finished();
    c.started(3000);
    c.interpreted(draftOf(c.paused(4000)).draft, says('second'));
    expect(c.finished()).toEqual([]);
    expect(spoken(c.spoken(1))).toEqual(['second']);
  });
  it('does not start speaking over someone', () => {
    const c = new Conversation(); c.started(0);
    c.interpreted(draftOf(c.paused(1000)).draft, says('first')); c.finished();
    c.started(3000); const slow = draftOf(c.paused(4000)); c.finished();
    c.spoken(1); c.interpreted(slow.draft, says('second'));
    expect(c.turns[1]!.state).toBe('speaking');
    c.started(6000); c.interpreted(draftOf(c.paused(7000)).draft, says('third')); c.finished();
    c.started(9000);
    expect(c.spoken(2)).toEqual([]);
  });
  it('keeps a failed turn so it can be tried again, and lets later turns through', () => {
    const c = new Conversation(); c.started(0);
    const {draft} = draftOf(c.paused(1000)); c.finished(); c.failed(draft, 'offline');
    expect(c.turns[0]).toMatchObject({state: 'trouble', trouble: 'offline'});
    c.started(5000); c.interpreted(draftOf(c.paused(6000)).draft, says('later'));
    expect(spoken(c.finished())).toEqual(['later']);
    c.spoken(2);
    const again = draftOf(c.retry(1));
    expect(again).toMatchObject({from: 0, until: 1000});
    // It was said before the other, so it is not left as the last word.
    expect(spoken(c.interpreted(again.draft, says('recovered')))).toEqual(['recovered']);
    expect(spoken(c.spoken(1))).toEqual(['later']);
    expect(spoken(c.spoken(3))).toEqual([]);
  });
  it('never joins across the time the microphone was away', () => {
    const c = new Conversation(); c.started(0);
    const {draft} = draftOf(c.interrupted(1000));
    c.started(9000); expect(c.interpreted(draft, says('I want', 'middle')).filter(o => o.do === 'interpret')).toEqual([]);
    expect(draftOf(c.paused(10_000))).toMatchObject({from: 9000, until: 10_000});
  });
  it('never loses or repeats a turn over a long random conversation', () => {
    let seed = 7; const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const c = new Conversation(), heard: string[] = []; let speaking: number | null = null, at = 0, expected = 0;
    const take = (orders: Order[]) => { for (const o of orders) if (o.do === 'speak') { expect(speaking).toBeNull(); speaking = o.turn; heard.push(o.text); } };
    const hush = () => { if (speaking !== null) { const id = speaking; speaking = null; take(c.spoken(id)); } };
    for (let i = 0; i < 2000; i++) {
      take(c.started(at += 500));
      let draft = draftOf(c.paused(at += 1000));
      while (random() < .4) { if (random() < .5) take(c.interpreted(draft.draft, says('stale', 'middle'))); take(c.resumed(at)); draft = draftOf(c.paused(at += 1000)); }
      if (random() < .5) hush();
      const text = `turn ${++expected}`;
      if (random() < .5) { take(c.interpreted(draft.draft, says(text))); take(c.finished()); } else { take(c.finished()); take(c.interpreted(draft.draft, says(text))); }
      while (c.turns.at(-1)!.state === 'waiting') hush();
    }
    while (speaking !== null) hush();
    expect(heard).toEqual(Array.from({length: expected}, (_, i) => `turn ${i + 1}`));
    expect(c.turns.every(t => t.state === 'done')).toBe(true);
  });
});
