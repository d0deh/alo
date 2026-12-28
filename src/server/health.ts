import {backup, isLimit, RATE, translate, WAV_HEADER, writeWavHeader} from './backup.ts';
import {door} from './door.ts';
import type {Env} from './env.ts';
import {MODEL} from './gemini.ts';
import {geminiSetup} from './gemini-setup.ts';
import {geminiToken} from './gemini-token.ts';
import type {Pair} from './languages.ts';
import type {Store} from './limits.ts';

/** `at` is when ALO last asked, in milliseconds. */
export type Health = {broken: string[]; at: number};
/** How long an answer stands. Anyone may ask for it, and nobody can use up the allowances by asking. */
const GOOD = 3_600_000, BAD = 15 * 60_000;
/** What one check of Cloudflare's two models costs, generously, in Neurons. */
export const HEALTH_COST = 10;

/** The last answer, or a new one when that is old. */
export async function health(store: Store, ask: () => Promise<string[]>, now = Date.now()): Promise<Health> {
  const last = store.get<Health>('health');
  if (last && now - last.at < (last.broken.length ? BAD : GOOD)) return last;
  // For the minute this may take, whoever else asks gets the old answer.
  store.put<Health>('health', {broken: last?.broken ?? [], at: now + 60_000 - (last?.broken.length ? BAD : GOOD)});
  const asked = {broken: await ask(), at: now};
  store.put<Health>('health', asked);
  return asked;
}

/** Tries everything ALO leans on. A used-up allowance is not a fault. Nobody's words are involved: only silence and "Good morning". */
export async function broken(env: Env, cloudflare: boolean): Promise<string[]> {
  const pair: Pair = ['ar', 'en'], key = env.GEMINI_API_KEY ?? '', quiet = new Uint8Array(WAV_HEADER + 2 * RATE);
  writeWavHeader(quiet);
  const there = async (model: string) => {
    const {status} = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}`, {headers: {'x-goog-api-key': key}, redirect: 'manual', signal: AbortSignal.timeout(8000)});
    return status === 200 || status === 429;
  };
  const tries: Record<string, () => Promise<boolean>> = {
    door: async () => !!await door(env),
    'google-pass': async () => { const pass = await geminiToken(key, pair, Date.now()); return typeof pass === 'object' || pass === 'limit'; },
    'google-live': () => there(geminiSetup(pair).model.replace('models/', '')),
    'google-backup': () => there(MODEL),
    ...cloudflare && {
      'cloudflare-listening': async () => await backup(env.AI, quiet, pair) !== 'failed',
      'cloudflare-translating': () => translate(env.AI, 'Good morning', pair, AbortSignal.timeout(15_000)).then(({said}) => !!said, isLimit),
    },
  };
  const wrong = await Promise.all(Object.entries(tries).map(async ([name, works]) => await works().catch(() => false) ? '' : name));
  return wrong.filter(Boolean);
}
