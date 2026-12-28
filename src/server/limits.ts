/** Every allowance in one place. A day is a UTC day, when Cloudflare's own allowance resets. */
export const allowance = {
  /** Ten minutes of conversation each. */
  token: {perMinute: 10, perDay: 300},
  /** Turns sent whole to Google. It gives 500 a day and 15 a minute. */
  gemini: {perMinute: 14, perDay: 480},
  /** Of those, the ones that only check whether two people spoke. The rest stay free for translating. */
  check: {perMinute: 8, perDay: 300},
  /** In Neurons. Cloudflare gives 10,000 a day; past that it refuses. */
  backup: {perMinute: 200, perDay: 8000},
};
export type Route = keyof typeof allowance;
/** Neurons for one backup translation: Whisper by the minute, then a generous Gemma turn. */
export const backupCost = (seconds: number) => Math.ceil(seconds * 46.63 / 60 + 4);

/** After `free` wrong codes each further one doubles the wait, from `first` to `longest` seconds. */
const patience = {
  address: {free: 4, first: 5, longest: 300},
  everyone: {free: 20, first: 5, longest: 30},
};
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** Wrong codes are forgotten after this long without another. */
const FORGET = HOUR;
const REMEMBER = 30 * DAY;

/** `wrong` only when the code was judged; one refused during a wait was not. */
export type Entry = {in: boolean; wrong: boolean; waitSeconds: number};
/** The part of a Durable Object's storage used here. Synchronous, so each decision below is atomic. */
export type Store = {
  get<T>(key: string): T | undefined;
  put<T>(key: string, value: T): void;
  delete(key: string): boolean;
  list<T>(options: {prefix: string}): Iterable<[string, T]>;
};
type Wrong = {count: number; last: number};
type Spent = {day: number; today: number; minute: number; now: number};

/** Remembers wrong codes and what has been spent. Addresses arrive already scrambled. */
export class Limits {
  private readonly store: Store;
  constructor(store: Store) { this.store = store; }

  /** During a wait even the right code is refused, so waiting cannot be skipped by guessing in parallel. */
  enter(address: string, right: boolean, now = Date.now()): Entry {
    const here = `wrong:${address}`, known = `known:${address}`;
    // Someone who has been in from this address is not held up by strangers guessing elsewhere.
    const stranger = this.store.get(known) === undefined;
    const wait = () => Math.max(this.wait(here, patience.address, now), stranger ? this.wait('everyone', patience.everyone, now) : 0);
    const waitSeconds = wait();
    if (waitSeconds) return {in: false, wrong: false, waitSeconds};
    this.tidy(now);
    if (right) {
      this.store.delete(here);
      this.store.put(known, now);
      return {in: true, wrong: false, waitSeconds: 0};
    }
    for (const key of [here, 'everyone']) this.store.put(key, {count: this.wrong(key, now).count + 1, last: now});
    return {in: false, wrong: true, waitSeconds: wait()};
  }

  /** Forgets old addresses. Returns whether any are left. */
  tidy(now = Date.now()): boolean {
    this.forget<number>('known:', at => now - at > REMEMBER);
    this.forget<Wrong>('wrong:', wrong => now - wrong.last > FORGET);
    return [...this.store.list({prefix: 'known:'}), ...this.store.list({prefix: 'wrong:'})].length > 0;
  }

  /** Takes `cost` from the allowance and returns 0, or takes nothing and returns the seconds to wait. */
  spend(route: Route, cost: number, now = Date.now()): number {
    const {perMinute, perDay} = allowance[route], day = Math.floor(now / DAY), minute = Math.floor(now / 60_000);
    const spent = this.store.get<Spent>(`spent:${route}`);
    const today = (spent?.day === day ? spent.today : 0) + cost;
    const thisMinute = (spent?.minute === minute ? spent.now : 0) + cost;
    if (today > perDay) return Math.ceil(((day + 1) * DAY - now) / 1000);
    if (thisMinute > perMinute) return Math.ceil(((minute + 1) * 60_000 - now) / 1000);
    this.store.put<Spent>(`spent:${route}`, {day, today, minute, now: thisMinute});
    return 0;
  }

  private wrong(key: string, now: number): Wrong {
    const wrong = this.store.get<Wrong>(key);
    return wrong && now - wrong.last <= FORGET ? wrong : {count: 0, last: 0};
  }

  private wait(key: string, rule: typeof patience.address, now: number): number {
    const {count, last} = this.wrong(key, now);
    if (count < rule.free) return 0;
    const seconds = Math.min(rule.first * 2 ** (count - rule.free), rule.longest);
    return Math.max(0, Math.ceil((last + seconds * 1000 - now) / 1000));
  }

  private forget<T>(prefix: string, old: (value: T) => boolean) {
    for (const [key, value] of [...this.store.list<T>({prefix})]) if (old(value)) this.store.delete(key);
  }
}
