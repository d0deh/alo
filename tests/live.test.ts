import {direction} from '../src/conversation/script.ts';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {LiveInterpreter} from '../src/app/live.ts';
import type {Translation} from '../src/conversation/conversation.ts';

/** Google, as far as a phone can tell. */
class FakeSocket {
  static all: FakeSocket[] = [];
  static readonly OPEN = 1;
  readyState = 0; binaryType = ''; closed = false;
  readonly url: string;
  sent: {setup?: object; realtimeInput?: {activityStart?: object; activityEnd?: object; audio?: {data: string}}}[] = [];
  onopen = () => {}; onclose: (e: {code: number}) => void = () => {}; onmessage: (e: {data: string}) => void = () => {};
  constructor(url: string) { this.url = url; FakeSocket.all.push(this); }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen(); this.say({setupComplete: {}}); }
  say(message: object) { this.onmessage({data: JSON.stringify(message)}); }
  drop(code: number) { this.readyState = 3; this.onclose({code}); }
  /** Milliseconds of sound received. */
  get heard() { return this.sent.reduce((sum, {realtimeInput: r}) => sum + (r?.audio ? atob(r.audio.data).length / 32 : 0), 0); }
  get asked() { return this.sent.some(m => m.realtimeInput?.activityEnd); }
  words(heard: string, said: string, done = false) {
    this.say({serverContent: {inputTranscription: {text: heard}}});
    this.say({serverContent: {outputTranscription: {text: said}, modelTurn: {parts: [{inlineData: {data: btoa('\0'.repeat(4800))}}]}}});
    if (done) this.say({serverContent: {turnComplete: true}});
  }
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const whole: Translation = {from: 'ar', to: 'en', heard: 'كله', said: 'All of it', sentence: 'complete', standIn: true};
let backup: ReturnType<typeof vi.fn<(s: Int16Array, signal: AbortSignal) => Promise<Translation>>>, passes: number;

/** `from`: where the present turn begins. Its two connections are open. */
async function live(from: number | null = 0) {
  const line = new LiveInterpreter(async () => { passes++; return {token: 'pass', model: 'm', openBefore: 600_000, now: 0}; }, backup, async () => [], ['ar', 'en']);
  line.begin((from, until) => new Int16Array((until - from) * 16)); if (from !== null) line.follow(from); await settle();
  for (const s of FakeSocket.all) s.open();
  const work = new AbortController(), asking = vi.fn();
  /** Someone pauses, and is still quiet when it is time to ask. */
  const ask = async (from: number, until: number, clear = true) => {
    const answer = line.interpret(new Int16Array(16), work.signal, {from, until, clear, asking}); answer.catch(() => {});
    vi.advanceTimersByTime(800); await settle(); return {answer};
  };
  return {line, work, ask, asking};
}
beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; passes = 0; backup = vi.fn(async () => ({...whole})); vi.stubGlobal('WebSocket', FakeSocket); vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('removeEventListener', () => {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('keeps one connection ready, opens another when someone talks, and sends nothing before that', async () => {
  const {line} = await live(null); line.hear(960); expect(FakeSocket.all).toHaveLength(1);
  line.follow(1000); await settle();
  expect(FakeSocket.all).toHaveLength(2); expect(passes).toBe(1);
  expect(FakeSocket.all.every(s => s.heard === 0)).toBe(true);
});

it('lets both hear the turn, and asks only one', async () => {
  const {line, ask} = await live(1000), [a, b] = FakeSocket.all as [FakeSocket, FakeSocket];
  line.follow(1000); line.hear(2024); line.hear(3000);
  const {answer} = await ask(1000, 3000);
  expect([a.heard, b.heard, a.asked, b.asked]).toEqual([2000, 2000, true, false]);
  a.words('مرحبا', 'Hello');
  vi.advanceTimersByTime(300);
  const t = await answer;
  expect(t).toMatchObject({from: 'ar', to: 'en', heard: 'مرحبا', said: 'Hello', sentence: 'unknown'});
  a.words(' يا صديقي', ' my friend', true);
  expect(t).toMatchObject({heard: 'مرحبا يا صديقي', said: 'Hello my friend'});
  expect(t.speech).toMatchObject({done: true, marks: [{ms: 0, letters: 0}, {ms: 100, letters: 5}, {ms: 100, letters: 5}, {ms: 200, letters: 15}, {ms: 200, letters: 15}]});
  expect(a.closed).toBe(true);
});

it('loses nothing when it was only a pause', async () => {
  const {line, ask, work} = await live(1000), [a, b] = FakeSocket.all as [FakeSocket, FakeSocket];
  line.follow(1000); line.hear(3000); await ask(1000, 3000);
  line.hear(4000); work.abort(); line.follow(1000); await settle();
  expect(a.closed).toBe(true); expect(b.closed).toBe(false);
  const c = FakeSocket.all[2]!; c.open(); line.hear(5000);
  expect([b.heard, c.heard]).toEqual([4000, 4000]);
});

it('changes its voice for the next turn, and still answers the present one', async () => {
  const {line, ask} = await live(), [a, b] = FakeSocket.all as [FakeSocket, FakeSocket];
  line.follow(0); line.hear(1000); line.renewVoice();
  expect([a.closed, b.closed]).toEqual([false, false]);
  const {answer} = await ask(0, 1000); a.words('مرحبا', 'Hello', true); expect(await answer).toMatchObject({said: 'Hello'});
  line.follow(); expect(b.closed).toBe(true);
  const before = FakeSocket.all.length; line.renewVoice(); await settle();
  expect(FakeSocket.all.length).toBeGreaterThan(before);
});

it('says when the sentence is not finished', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket];
  line.follow(0); line.hear(1000); const {answer} = await ask(0, 1000);
  a.words('The date will be', 'التاريخ'); a.say({toolCall: {functionCalls: [{name: 'more_to_come'}]}});
  expect(await answer).toMatchObject({from: 'en', to: 'ar', sentence: 'middle'});
});

it('waits for letters before deciding who spoke', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket];
  line.follow(0); line.hear(1000); const {answer} = await ask(0, 1000);
  a.words('5', '5'); vi.advanceTimersByTime(400); a.words(' apples', ' تفاحات', true);
  expect(await answer).toMatchObject({from: 'en', said: '5 تفاحات'});
});

it.each([['repeats the speech instead of translating it', (s: FakeSocket) => s.words('Hello there', 'Hello there', true)],
  ['never answers', () => vi.advanceTimersByTime(5000)], ['is cut off before a word', (s: FakeSocket) => s.drop(1006)]])('asks the backup when Google %s', async (_, happens) => {
  const {line, ask} = await live(); line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); happens(FakeSocket.all[0]!);
  expect(await answer).toMatchObject({said: 'All of it', standIn: true}); expect(backup).toHaveBeenCalledOnce();
});

it('has the whole said again when the line breaks inside a translation', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket];
  line.follow(0); line.hear(1000); const {answer} = await ask(0, 1000);
  a.words('اول', 'First'); vi.advanceTimersByTime(300); const t = await answer, {speech} = t; let told = 0;
  speech!.onMore = () => { told++; }; a.drop(1006); await settle();
  expect(speech).toMatchObject({lost: true, done: true}); expect(told).toBe(1); expect(t).toMatchObject({said: 'All of it', standIn: true});
});

it('says so when nobody can finish a broken translation', async () => {
  backup.mockRejectedValue('offline');
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket];
  line.follow(0); line.hear(1000); const {answer} = await ask(0, 1000);
  a.words('اول', 'First'); vi.advanceTimersByTime(300); const t = await answer; a.drop(1006); await settle();
  expect(t.speech).toMatchObject({lost: true, trouble: 'offline'});
});

it('leaves everything to the backup for a while after Google refuses', async () => {
  const {line, ask} = await live(); line.follow(0); line.hear(1000);
  FakeSocket.all[0]!.drop(1011); FakeSocket.all[1]!.drop(1011);
  await (await ask(0, 1000)).answer; expect(backup).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(30_000); line.follow(2000); await settle();
  expect(FakeSocket.all).toHaveLength(4);
});

it('goes on with one connection when Google refuses the other', async () => {
  const {line, ask} = await live(), [a, b] = FakeSocket.all as [FakeSocket, FakeSocket];
  a.drop(1011); line.follow(0); line.hear(1000); const {answer} = await ask(0, 1000);
  expect(b.asked).toBe(true); b.words('مرحبا', 'Hello', true);
  expect(await answer).toMatchObject({said: 'Hello'}); expect(backup).not.toHaveBeenCalled();
});

it('hears nothing said as nothing, unless it was clearly a voice', async () => {
  const {line, ask} = await live(); line.follow(0); line.hear(500); const {answer} = await ask(0, 500, false);
  FakeSocket.all[0]!.say({serverContent: {turnComplete: true}});
  await expect(answer).rejects.toBe('unheard'); expect(backup).not.toHaveBeenCalled();
  line.follow(2000); await settle(); FakeSocket.all[1]!.open(); FakeSocket.all[2]!.open(); line.hear(2500);
  const {answer: no} = await ask(2000, 2500), asked = FakeSocket.all.find(s => s.asked && !s.closed)!; asked.say({serverContent: {turnComplete: true}});
  expect(await no).toMatchObject({said: 'All of it', standIn: true});
});

it('closes every connection at the end', async () => {
  const {line} = await live(); line.follow(0); line.close();
  expect(FakeSocket.all.every(s => s.closed)).toBe(true);
});

it('goes on listening on both when a pause ends before it is time to ask', async () => {
  const {line, work, asking} = await live(), [a, b] = FakeSocket.all as [FakeSocket, FakeSocket];
  line.follow(0); line.hear(1000);
  line.interpret(new Int16Array(16), work.signal, {from: 0, until: 1000, clear: true, asking}).catch(() => {});
  vi.advanceTimersByTime(500); line.hear(1500); work.abort(); line.follow(0); line.hear(2000); await settle();
  expect(asking).not.toHaveBeenCalled(); expect(FakeSocket.all).toHaveLength(2);
  expect([a.heard, b.heard, a.asked, b.asked]).toEqual([2000, 2000, false, false]);
});

it('keeps no connection when the conversation ends inside a pause', async () => {
  const {line, work, asking} = await live(); line.follow(0); line.hear(1000);
  line.interpret(new Int16Array(16), work.signal, {from: 0, until: 1000, clear: true, asking}).catch(() => {});
  line.close(); work.abort(); await settle();
  expect(FakeSocket.all.every(s => s.closed)).toBe(true);
});

it('gives an old turn to the backup and leaves the person talking now alone', async () => {
  const {line, ask} = await live(50_000); line.follow(50_000); line.hear(51_000);
  expect(await (await ask(0, 1000)).answer).toMatchObject({standIn: true});
  expect(FakeSocket.all).toHaveLength(2); expect(FakeSocket.all.some(s => s.closed || s.asked)).toBe(false);
});

it('sends no sound from after the turn, however late it asks', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const asked = ask(0, 1000); line.follow(1000); line.hear(3000); await asked;
  expect(a.asked).toBe(true); expect(a.heard).toBe(1000);
});

it('takes the direction from what was heard when a translation begins with a name', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.words('Dallas is far', 'Dallas'); vi.advanceTimersByTime(400); a.words('', ' بعيدة', true);
  expect(await answer).toMatchObject({from: 'en', to: 'ar', said: 'Dallas بعيدة'});
});

it('waits for the Arabic name at the end of an English sentence, and still refuses Arabic said again', async () => {
  let {ask} = await live(), [a] = FakeSocket.all as [FakeSocket];
  let {answer} = await ask(0, 1000);
  a.words('Good morning محمد', 'صباح'); vi.advanceTimersByTime(400); await settle(); a.words('', ' الخير'); vi.advanceTimersByTime(400); await settle();
  a.words('', ' محمد', true);
  expect(await answer).toMatchObject({from: 'en', to: 'ar', said: 'صباح الخير محمد'}); expect(backup).not.toHaveBeenCalled();
  FakeSocket.all = []; ({ask} = await live()); [a] = FakeSocket.all as [FakeSocket]; ({answer} = await ask(0, 1000));
  a.words('عندكم WhatsApp؟', 'هل لديكم'); vi.advanceTimersByTime(400); await settle(); a.words('', ' واتساب؟', true);
  expect(await answer).toMatchObject({said: 'All of it'}); expect(backup).toHaveBeenCalledTimes(1);
});

it('does not trust a translation of nothing', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.words('', 'Thank you', true);
  expect(await answer).toMatchObject({standIn: true});
});

it('finishes even when the unfinished signal comes before the first word', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.say({toolCall: {}}); a.words('The date is', 'التاريخ'); const t = await answer, {speech} = t;
  expect(t.sentence).toBe('middle'); a.words(' the sixth', ' ستة'); expect(speech!.pieces).toHaveLength(2);
  a.words('', ' I am leaving from Dallas to Los Angeles today', true); await settle();
  expect(speech).toMatchObject({done: true, lost: true}); expect(t).toMatchObject({said: 'All of it'});
});

it('lets Google hear the silence before it is asked, but nothing of the next turn', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const asked = ask(0, 1000); line.hear(1500); line.follow(); line.hear(3000); await asked;
  expect(a.asked).toBe(true); expect(a.heard).toBe(1500);
});

it('keeps its pass when Google is full, and gets a new one after a long sleep', async () => {
  const {line} = await live(); for (const s of FakeSocket.all) s.drop(1011);
  vi.advanceTimersByTime(30_000); line.follow(0); await settle(); expect(passes).toBe(1);
  vi.advanceTimersByTime(600_000); for (const s of FakeSocket.all) s.drop(1000); line.follow(900_000); await settle(); expect(passes).toBe(2);
});

it('leaves words that came without sound to the phone', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.say({serverContent: {inputTranscription: {text: 'مرحبا'}, outputTranscription: {text: 'Hello'}, turnComplete: true}});
  const t = await answer; expect(t.said).toBe('Hello'); expect(t.speech).toBeUndefined();
});

it('lets go of its connections while nobody can be heard, but still answers', async () => {
  const {line, ask} = await live(), [a, b] = FakeSocket.all as [FakeSocket, FakeSocket]; line.follow(0); line.hear(1000);
  const asked = ask(0, 1000); line.leave(); const {answer} = await asked; a.words('مرحبا', 'Hello', true);
  expect(b.closed).toBe(true); expect(await answer).toMatchObject({said: 'Hello'});
});

it('stops a translation that turns into something else, and has it said by the backup', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.words('The internet is down in the whole building', 'النت طافي'); vi.advanceTimersByTime(300); const t = await answer;
  a.words('', ' Company Name'); expect(a.closed).toBe(false);
  a.words('', ' and here is how to write a program that reads a file'); await settle();
  expect(a.closed).toBe(true); expect(t).toMatchObject({said: 'All of it', standIn: true}); expect(t.speech).toMatchObject({lost: true, done: true});
});

it.each([
  ['ORD-5749', 'ORD-5749', {from: 'en', to: 'ar'}],
  ['S-T-E-P-H-E-N', 'S-T-E-P-H-E-N', {from: 'en', to: 'ar'}],
  ['It is robert.anderson3@example.com', 'هو robert.anderson3@example.com', {from: 'en', to: 'ar'}],
  ['My email is a.b@example.com', 'My email is a.b@example.com', {standIn: true}],
  ['Okay.Thanks.', 'Okay.Thanks.', {standIn: true}],
  ["It's S-T-E-P-H-E-N", 'هو S-T-E-P-H-E-N', {from: 'en', to: 'ar'}],
  ['Email: a.b.c@x.co.uk', 'إيميلي a.b.c@x.co.uk', {from: 'en', to: 'ar'}],
  ['Website: www.shop.riyadh.com.sa', 'الموقع www.shop.riyadh.com.sa', {from: 'en', to: 'ar'}],
  ['وين Starbucks؟', 'Where is Starbucks?', {from: 'ar', to: 'en'}],
  ['إيميلي ali@example.com', 'إيميلي ali@example.com', {standIn: true}],
  ['إيميلي ali@example.com', 'My email is ali@example.com', {from: 'ar', to: 'en'}],
  ['ممكن ترسل الملف على WhatsApp لو سمحت؟', 'ممكن ترسل الملف علي WhatsApp لو سمحت', {standIn: true}],
  ['ممكن ترسل الملف على WhatsApp لو سمحت؟', 'هل يمكنك إرسال الملف عبر واتساب من فضلك؟', {standIn: true}],
  ['ممكن ترسل الملف على WhatsApp لو سمحت؟', 'Could you send the file on WhatsApp, please?', {from: 'ar', to: 'en'}],
  ['R, O, B, E, R, T', 'R, O, B, E, R, T', {from: 'en', to: 'ar'}],
  ['غرفة 12', 'غرفة 12', {standIn: true}],
  ['الساعة 5', 'الساعة 5', {standIn: true}],
  ['9 2 4 7', 'تسعة اثنين أربعة سبعة', {from: 'en', to: 'ar'}],
  ['Hello there', 'Hello there', {standIn: true}],
])('takes a code or a number for what it is: %s', async (heard, said, expected) => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.words(heard, said, true);
  expect(await answer).toMatchObject(expected);
});

it('is not misled by an address at the start of what someone says', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.say({serverContent: {inputTranscription: {text: 'robert.anderson3@example.com هذا إيميلي الجديد'}}});
  for (const part of ['robert.', 'anderson3', '@example', '.com', ' is my', ' new email.']) { a.words('', part); vi.advanceTimersByTime(200); await settle(); }
  a.say({serverContent: {turnComplete: true}}); await settle();
  expect(await answer).toMatchObject({from: 'ar', to: 'en'});
});

it('never shows or trusts words that stray at the very end', async () => {
  const {line, ask} = await live(), [a] = FakeSocket.all as [FakeSocket]; line.follow(0); line.hear(1000);
  const {answer} = await ask(0, 1000); a.words('No', 'لا، ' + 'وهذا كلام ما قاله أحد '.repeat(5), true);
  expect(await answer).toMatchObject({said: 'All of it', standIn: true});
});

it('stops waiting for Google on a network that silently blocks it', async () => {
  const line = new LiveInterpreter(async () => ({token: 'pass', model: 'm', openBefore: 600_000, now: 0}), backup, async () => [], ['ar', 'en']), waits: number[] = [];
  line.begin((from, until) => new Int16Array((until - from) * 16)); await settle();
  for (const from of [0, 20_000]) {
    const began = Date.now(); let done = false; line.follow(from); await settle(); line.hear(from + 1000);
    void line.interpret(new Int16Array(16), new AbortController().signal, {from, until: from + 1000, clear: true, asking() {}}).then(() => { done = true; });
    while (!done) { vi.advanceTimersByTime(100); await settle(); }
    waits.push(Date.now() - began); line.follow(); await settle();
  }
  expect(waits[0]).toBeGreaterThan(5000); expect(waits[1]).toBeLessThan(1000);
});

it('after one slow connection, the other does not stream for a minute with nobody asking', async () => {
  const line = new LiveInterpreter(async () => ({token: 'pass', model: 'm', openBefore: 600_000, now: 0}), backup, async () => [], ['ar', 'en']);
  line.begin((from, until) => new Int16Array((until - from) * 16)); await settle();
  line.follow(0); await settle(); line.hear(1000);
  const done = line.interpret(new Int16Array(16), new AbortController().signal, {from: 0, until: 1000, clear: true, asking() {}});
  for (let i = 0; i < 60; i++) { vi.advanceTimersByTime(100); await settle(); }
  await done; expect(backup).toHaveBeenCalledTimes(1);
  line.follow(); // the turn is over, nobody talks
  const [, b] = FakeSocket.all as [FakeSocket, FakeSocket]; b.open(); // slow line: it opens after 6 s
  let now = 7000;
  for (let i = 0; i < 53; i++) { now += 1000; line.hear(now); if (i === 20) line.follow(now); vi.advanceTimersByTime(1000); await settle(); }
  expect(b.heard).toBeLessThanOrEqual(1000);
});

it('asks the connection that is open, not one still opening, after someone hesitates', async () => {
  const line = new LiveInterpreter(async () => ({token: 'pass', model: 'm', openBefore: 600_000, now: 0}), backup, async () => [], ['ar', 'en']), waits: number[] = [];
  line.begin((from, until) => new Int16Array((until - from) * 16)); await settle(); FakeSocket.all[0]!.open();
  for (const from of [0, 20_000, 40_000]) {
    line.follow(from); await settle(); line.hear(from + 500); const um = new AbortController();
    line.interpret(new Int16Array(16), um.signal, {from, until: from + 500, clear: true, asking() {}}).catch(() => {});
    vi.advanceTimersByTime(400); um.abort(); line.follow(from); await settle(); line.hear(from + 2500);
    const began = Date.now(); let done = false;
    void line.interpret(new Int16Array(16), new AbortController().signal, {from, until: from + 2500, clear: true, asking() {}}).then(() => { done = true; });
    while (!done) { vi.advanceTimersByTime(100); await settle(); const r = FakeSocket.all.find(s => s.asked && !s.closed); r?.words('مرحبا', 'Hello', true); }
    waits.push(Date.now() - began); line.follow(); await settle();
    // Between turns the spare has all the time it needs.
    vi.advanceTimersByTime(8000); for (const s of FakeSocket.all) if (!s.closed && s.readyState === 0) s.open();
  }
  expect(Math.max(...waits)).toBeLessThan(1500);
});

it('does not believe a backup that calls an Arabic sentence with some English in it English', () => {
  // Arabic with English words in it, said again in other Arabic words, is no translation, whatever the interpreter claims.
  for (const [heard, said] of [['عندكم WhatsApp؟', 'هل لديكم واتساب؟'], ['فيه Wi-Fi؟', 'هل يوجد واي فاي؟'], ['مشكلة بالـ Internet', 'هناك مشكلة في الإنترنت'],
    ['ابغى book appointment مع doctor tomorrow', 'أريد حجز موعد مع الطبيب غدًا'], ['أنا أشتغل في قسم الـ IT', 'أعمل في إدارة تقنية المعلومات'], ['الاجتماع الساعة 9 AM بكرة', 'موعد الاجتماع غداً التاسعة صباحاً'],
    ['ابغى iPhone 15 Pro Max Black', 'أريد آيفون خمسة عشر برو ماكس أسود'], ['عندكم Wi-Fi؟', 'هل عندكم واي فاي؟'], ['الـ meeting الساعة 3 PM', 'الاجتماع الساعة 3 مساءً'], ['الـ Wi-Fi is not working', 'الواي فاي لا يعمل'], ['ممكن Wi-Fi password؟', 'ممكن تعطيني كلمة سر الواي فاي؟'], ['الـ meeting is cancelled يا شباب بكرة', 'الاجتماع ملغي غداً'], ['وين الـ gate حق flight SV 1020 to London', 'أين بوابة الرحلة المتجهة إلى لندن']] as const)
    for (const claimed of [undefined, 'en', 'ar']) expect(direction(heard, said, ['ar', 'en'], claimed), heard).toBeUndefined();
  expect(direction('عندكم WhatsApp؟', 'Do you have WhatsApp?', ['ar', 'en'])).toEqual({from: 'ar', to: 'en'});
  // English with an Arabic name or dish in it keeps that in the translation, and must never be refused.
  for (const [heard, said] of [['My name is خالد الحربي', 'اسمي خالد الحربي'], ['Good morning محمد', 'صباح الخير محمد'], ['Thanks محمد', 'شكراً محمد'], ['Please call أبو محمد', 'اتصل على أبو محمد لو سمحت'],
    ['Turn left at شارع التحلية', 'لف يسار عند شارع التحلية'], ['Two tickets to الدرعية please', 'تذكرتين للدرعية لو سمحت'], ['The appointment with الدكتورة نورة القحطاني', 'الموعد مع الدكتورة نورة القحطاني'],
    ['One كبسة, one مندي', 'واحد كبسة وواحد مندي'], ['Two كبسة please', 'كبستين لو سمحت'], ['Three كنافة please', 'ثلاث كنافات لو سمحت'], ['Call نورة please', 'اتصل على نورا لو سمحت'], ['Hello يا محمد', 'هلا محمد'], ['Go to حي الورود', 'روح لحي الورود'], ['Is there a مشكلة with my booking', 'فيه مشكلة في حجزي؟'], ['Hello أخي', 'هلا يا أخوي'], ['Call أبو فهد', 'اتصل على أبا فهد'], ['Two شاورما please', 'شاورمتين لو سمحت'], ['Meeting بالملز', 'الاجتماع في الملز'], ['Go للدرعية', 'روح إلى الدرعية'], ['Not today, إن شاء الله tomorrow', 'مو اليوم، إن شاء الله بكرة'], ['Where is شارع الأمير محمد بن عبدالعزيز', 'وين شارع الأمير محمد بن عبدالعزيز']] as const)
    for (const claimed of [undefined, 'en', 'ar']) expect(direction(heard, said, ['ar', 'en'], claimed), heard).toEqual({from: 'en', to: 'ar'});
  expect(direction('إيميلي ali@example.com', 'بريدي الإلكتروني هو ali@example.com', ['ar', 'en'], 'en')).toBeUndefined();
  expect(direction('ممكن ترسل الملف على WhatsApp لو سمحت؟', 'هل يمكنك إرسال الملف عبر واتساب من فضلك؟', ['ar', 'en'], 'en')).toBeUndefined();
  expect(direction('ممكن ترسل الملف على WhatsApp لو سمحت؟', 'Could you send the file on WhatsApp, please?', ['ar', 'en'], 'en')).toEqual({from: 'ar', to: 'en'});
});

it('keeps Google\'s voice when an Arabic greeting is written in Latin letters', async () => {
  backup = vi.fn(async () => ({...whole, heard: 'وعليكم السلام', said: 'Peace be upon you too.'}));
  const {ask} = await live(), [a] = FakeSocket.all as [FakeSocket], {answer} = await ask(0, 1000);
  a.words('Waalaikumsalam', 'And upon you be peace.'); vi.advanceTimersByTime(400); await settle();
  const t = await answer;
  expect(t).toMatchObject({from: 'ar', to: 'en', heard: 'وعليكم السلام', said: 'And upon you be peace.'}); expect(t.standIn).toBeUndefined();
  a.say({serverContent: {modelTurn: {parts: [{inlineData: {data: btoa('\0'.repeat(4800))}}]}}}); a.say({serverContent: {turnComplete: true}});
  expect(t.speech).toMatchObject({done: true}); expect(t.speech!.lost).toBeFalsy(); expect(t.speech!.pieces).toHaveLength(2); expect(t.heard).toBe('وعليكم السلام');
  expect(backup).toHaveBeenCalledOnce();
});
it('asks which language it was at once, and goes on without the answer when more words tell', async () => {
  let reply: (t: Translation) => void = () => {}; backup = vi.fn(() => new Promise<Translation>(resolve => { reply = resolve; }));
  const {ask} = await live(), [a] = FakeSocket.all as [FakeSocket], {answer} = await ask(0, 1000);
  a.words('My name is Khalid', 'Khalid'); vi.advanceTimersByTime(400); await settle(); expect(backup).toHaveBeenCalledOnce();
  a.words('', ' اسمي خالد يا هلا فيك', true); await settle();
  const t = await answer; reply({...whole}); await settle();
  expect(t).toMatchObject({from: 'en', to: 'ar', said: 'Khalid اسمي خالد يا هلا فيك'}); expect(t.speech!.done).toBe(true);
});
it('takes the backup\'s words when Google answered instead of translating, or was cut off', async () => {
  const right: Translation = {from: 'en', to: 'ar', heard: 'How are you today?', said: 'كيف حالك اليوم؟', sentence: 'complete'};
  backup = vi.fn(async () => ({...right}));
  const one = await live(), [a] = FakeSocket.all as [FakeSocket], first = await one.ask(0, 1000);
  a.words('How are you today?', 'I am doing very well, thank you.', true); vi.advanceTimersByTime(400); await settle();
  expect(await first.answer).toEqual(right); expect(backup).toHaveBeenCalledOnce(); expect(a.closed).toBe(true);
  FakeSocket.all = []; let reply: (t: Translation) => void = () => {}; backup = vi.fn(() => new Promise<Translation>(resolve => { reply = resolve; }));
  const two = await live(), [b] = FakeSocket.all as [FakeSocket], second = await two.ask(0, 1000);
  b.words('Waalaikumsalam', 'And upon you be peace.'); vi.advanceTimersByTime(400); await settle(); b.drop(1006); reply({...whole}); await settle();
  expect(await second.answer).toEqual(whole); expect(backup).toHaveBeenCalledOnce();
});
