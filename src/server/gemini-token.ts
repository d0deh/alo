import type {Trouble} from '../conversation/conversation.ts';
import {geminiSetup, type VoiceName} from './gemini-setup.ts';
import type {Pair} from './languages.ts';

const MINUTE = 60_000;
/** Connections may be opened for this long. Each turn takes two, so one token serves many. */
const OPEN = 10 * MINUTE;
/** And used until this. A turn and its translation are over well within it. */
const TALK = OPEN + 5 * MINUTE;
/** More than anyone can use in that time. A pass that got out is worth no more than this. */
const USES = 200;

/** Times are the server's, in milliseconds. `now` is when it answered, so a phone with a wrong clock can correct them. */
export type GeminiToken = {token: string; model: string; openBefore: number; expiresAt: number; now: number};

/** Asks Google for a token that opens connections with one fixed setup, for a few minutes. */
export async function geminiToken(key: string, pair: Pair, now: number, voice?: VoiceName): Promise<GeminiToken | Trouble> {
  const setup = geminiSetup(pair, voice), openBefore = now + OPEN, expiresAt = now + TALK;
  const answer = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST',
    headers: {'content-type': 'application/json', 'x-goog-api-key': key},
    // No fieldMask: Google then uses this setup whole and ignores the browser's.
    body: JSON.stringify({uses: USES, expireTime: time(expiresAt), newSessionExpireTime: time(openBefore), bidiGenerateContentSetup: setup}),
    // A redirect would carry the key somewhere else.
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  if (answer.status !== 200) return answer.status === 429 ? 'limit' : 'failed';
  const {name} = await answer.json() as {name?: unknown};
  if (typeof name !== 'string' || !name) return 'failed';
  return {token: name, model: setup.model, openBefore, expiresAt, now: Date.now()};
}

const time = (ms: number) => new Date(ms).toISOString().replace(/\.\d+/, '');
