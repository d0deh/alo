import type {Trouble} from '../conversation/conversation.ts';
import {backup, LONGEST, RATE, WAV_HEADER, writeWavHeader} from './backup.ts';
import {door, sameOrigin} from './door.ts';
import type {Env} from './env.ts';
import {gemini} from './gemini.ts';
import {isVoice} from './gemini-setup.ts';
import {geminiToken} from './gemini-token.ts';
import {everywhere} from './headers.ts';
import {isPair} from './languages.ts';
import {backupCost, type Route} from './limits.ts';

/** Nothing here is ever logged: an error may carry a key or someone's words. */
export async function handle(request: Request, env: Env): Promise<Response> {
  let response: Response;
  try {
    const {pathname} = new URL(request.url);
    response = pathname.startsWith('/api/') ? await api(pathname, request, env) : await notAFile(pathname, env);
  } catch {
    response = trouble('failed', 500);
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(everywhere)) headers.set(name, value);
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, {status: response.status, headers});
}

const routes: Record<string, {method: 'GET' | 'POST'; answer: (request: Request, env: Env) => Promise<Response>}> = {
  '/api/me': {method: 'GET', answer: me},
  '/api/enter': {method: 'POST', answer: enter},
  '/api/health': {method: 'GET', answer: async (_, env) => { const {broken, at} = await guard(env).health(); return Response.json({ok: !broken.length, broken, asked: new Date(at).toISOString()}); }},
  '/api/gemini-token': {method: 'POST', answer: mint},
  '/api/backup': {method: 'POST', answer: translate},
};

async function api(path: string, request: Request, env: Env) {
  const route = Object.hasOwn(routes, path) ? routes[path] : undefined;
  if (!route) return trouble('failed', 404);
  if (request.method !== route.method) return trouble('failed', 405, {Allow: route.method});
  if (route.method === 'POST' && !sameOrigin(request)) return trouble('failed', 403);
  return route.answer(request, env);
}

/** Google's free service may not be offered in the EEA, Switzerland or the UK. Asked only when ALO opens, so that no conversation is ever cut. */
const AWAY = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE AX GF GP MF MQ RE YT CH GB'.split(' ');
const isAway = (request: Request) => AWAY.includes((request as {cf?: {country?: string}}).cf?.country ?? '');

async function me(request: Request, env: Env) {
  return isAway(request) ? trouble('away', 451) : Response.json({in: await isIn(request, env)});
}

async function enter(request: Request, env: Env) {
  if (isAway(request)) return trouble('away', 451);
  const entrance = await door(env);
  if (!entrance) return trouble('failed', 503);
  const {passcode} = await json(request);
  if (typeof passcode !== 'string') return trouble('failed', 400);
  const right = await entrance.opens(passcode);
  const entry = await guard(env).enter(await entrance.address(request), right);
  if (entry.in) return Response.json({in: true}, {headers: {'Set-Cookie': await entrance.cookie(Date.now())}});
  return Response.json(entry, {status: entry.wrong ? 401 : 429, headers: retryAfter(entry.waitSeconds)});
}

async function mint(request: Request, env: Env) {
  if (!await isIn(request, env)) return trouble('failed', 401);
  if (!env.GEMINI_API_KEY) return trouble('failed', 503);
  const {from, to, voice = 'woman'} = await json(request), pair = [from, to];
  if (!isPair(pair) || !isVoice(voice)) return trouble('failed', 400);
  return await refused(env, 'token', 1) ?? reply(await geminiToken(env.GEMINI_API_KEY, pair, Date.now(), voice));
}

async function translate(request: Request, env: Env) {
  if (!await isIn(request, env)) return trouble('failed', 401);
  const {searchParams} = new URL(request.url), pair = searchParams.get('languages')?.split(',') ?? [], check = searchParams.has('check');
  if (!isPair(pair)) return trouble('failed', 400);
  const sound = await body(request, LONGEST, WAV_HEADER);
  if (!sound) return trouble('failed', 413);
  const size = sound.byteLength - WAV_HEADER;
  if (!size || size % 2) return trouble('failed', 400);
  writeWavHeader(sound);
  if (check) {
    if (!env.GEMINI_API_KEY) return trouble('failed', 503);
    // Now and then Google never answers, and does when asked again. Nobody waits for this: a translation is being said meanwhile.
    const ask = async () => await refused(env, 'check', 1) ?? await refused(env, 'gemini', 1) ?? await gemini(env.GEMINI_API_KEY!, sound, pair);
    let answer = await ask();
    if (answer === 'failed') answer = await ask();
    return answer instanceof Response ? answer : reply(answer);
  }
  // Google hears Saudi speech far better. Cloudflare takes over when Google is slow, used up or down.
  if (env.GEMINI_API_KEY && !await guard(env).spend('gemini', 1)) {
    const translation = await gemini(env.GEMINI_API_KEY, sound, pair);
    if (typeof translation === 'object' || translation === 'unheard') return reply(translation);
  }
  return await refused(env, 'backup', backupCost(size / 2 / RATE)) ?? reply(await backup(env.AI, sound, pair));
}

/** Not a file and not the API. */
async function notAFile(path: string, env: Env) {
  if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n');
  const page = await env.ASSETS.fetch(new URL('https://files/404'));
  return new Response(page.ok ? page.body : 'Not found', {status: 404, headers: {'Content-Type': page.ok ? 'text/html; charset=utf-8' : 'text/plain'}});
}

const guard = (env: Env) => env.GUARD.getByName('alo');
const isIn = async (request: Request, env: Env) => await (await door(env))?.isIn(request, Date.now()) ?? false;

async function refused(env: Env, route: Route, cost: number) {
  const wait = await guard(env).spend(route, cost);
  return wait ? Response.json({trouble: 'limit', waitSeconds: wait}, {status: 429, headers: retryAfter(wait)}) : null;
}

const status: Record<Trouble, number> = {limit: 429, unheard: 422, failed: 502, offline: 502};
const reply = (result: object | Trouble) =>
  typeof result === 'string' ? trouble(result, status[result]) : Response.json(result);
const trouble = (why: Trouble | 'away', status: number, headers?: Record<string, string>) => Response.json({trouble: why}, {status, headers});
const retryAfter = (seconds: number): Record<string, string> => seconds ? {'Retry-After': String(seconds)} : {};

/** A small JSON object, or an empty one if that is not what was sent. */
async function json(request: Request): Promise<Record<string, unknown>> {
  try {
    const sent = await body(request, 1000);
    const value: unknown = sent && JSON.parse(new TextDecoder().decode(sent));
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

/** Reads at most `most` bytes, leaving `spare` empty ones in front. Null if there is more. */
async function body(request: Request, most: number, spare = 0): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length')) > most) return null;
  const bytes = new Uint8Array(spare + most), reader = request.body?.getReader();
  let end = spare;
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    if (end + part.value.byteLength > bytes.byteLength) { await reader?.cancel(); return null; }
    bytes.set(part.value, end);
    end += part.value.byteLength;
  }
  return bytes.subarray(0, end);
}
