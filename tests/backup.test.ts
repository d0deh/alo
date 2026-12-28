import {afterEach, expect, it, vi} from 'vitest';
import {backup} from '../src/app/server.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const answers = (...list: (() => Promise<Response>)[]) => { let i = 0; const fetch = vi.fn(() => list[Math.min(i++, list.length - 1)]!()); vi.stubGlobal('fetch', fetch); return fetch; };
const json = (body: object, status = 200) => async () => Response.json(body, {status}), lost = async () => { throw new TypeError(); };
const waits: number[] = [], ask = (signal = new AbortController().signal) => { waits.length = 0; return backup('ar', 'en', async ms => { waits.push(ms); })(new Int16Array(16), signal); };

it('tries a lost connection again, then says it is offline', async () => {
  const fetch = answers(lost);
  await expect(ask()).rejects.toBe('offline');
  expect(fetch).toHaveBeenCalledTimes(4);
  answers(lost, json({said: 'hi'}));
  await expect(ask()).resolves.toMatchObject({said: 'hi'});
});
it('gives up on a line that hangs before anyone wonders for a minute', async () => {
  vi.useFakeTimers();
  const fetch = answers(async () => { vi.setSystemTime(Date.now() + 25_000); throw new DOMException('', 'TimeoutError'); });
  await expect(ask()).rejects.toBe('failed');
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('waits out a short limit once, and reports a long one', async () => {
  answers(json({trouble: 'limit', waitSeconds: 20}, 429), json({said: 'hi'}));
  await expect(ask()).resolves.toMatchObject({said: 'hi'});
  expect(waits).toEqual([20_000]);
  answers(json({trouble: 'limit', waitSeconds: 20}, 429));
  await expect(ask()).rejects.toBe('limit');
  answers(json({trouble: 'limit', waitSeconds: 9000}, 429));
  await expect(ask()).rejects.toBe('limit');
});
it('asks for the passcode again', async () => {
  answers(json({trouble: 'failed'}, 401));
  await expect(ask()).rejects.toBe('locked');
});
