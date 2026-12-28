import type {Env} from './env.ts';

const DAYS_INSIDE = 30;
const cookie = (value: string, seconds: number) =>
  `alo=${value}; Max-Age=${seconds}; Path=/; HttpOnly; Secure; SameSite=Strict`;

type Door = {
  opens(passcode: string): Promise<boolean>;
  cookie(now: number): Promise<string>;
  isIn(request: Request, now: number): Promise<boolean>;
  /** The visitor's address, scrambled so it is never stored as it is. */
  address(request: Request): Promise<string>;
};

/** Null when a secret is missing or too weak to sign with, so nobody gets in. */
export async function door({PASSCODE, COOKIE_KEY}: Env): Promise<Door | null> {
  const passcode = PASSCODE && tidy(PASSCODE);
  if (!passcode || !COOKIE_KEY || COOKIE_KEY.length < 32) return null;
  const key = await crypto.subtle.importKey('raw', bytes(COOKIE_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
  const sign = (text: string) => crypto.subtle.sign('HMAC', key, bytes(text));
  // Signed with the passcode too, so changing either secret ends every visit.
  const visit = (until: string) => `in:${until}:${passcode}`;
  return {
    // Comparing signatures takes the same time whatever was typed.
    opens: async typed => crypto.subtle.verify('HMAC', key, await sign(`code:${passcode}`), bytes(`code:${tidy(typed)}`)),
    async cookie(now) {
      const seconds = DAYS_INSIDE * 86_400, until = String(now + seconds * 1000);
      return cookie(`${until}.${hex(await sign(visit(until)))}`, seconds);
    },
    async isIn(request, now) {
      const [, until, signature] = /(?:^|;\s*)alo=(\d{1,15})\.([0-9a-f]{64})(?:;|$)/.exec(request.headers.get('cookie') ?? '') ?? [];
      if (!until || !signature || Number(until) <= now) return false;
      const signed = Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair, 16));
      return crypto.subtle.verify('HMAC', key, signed, bytes(visit(until)));
    },
    address: async request => hex(await sign(`address:${network(request.headers.get('cf-connecting-ip') ?? '')}`)),
  };
}

/** Browsers always send Origin on a POST from a page, and a page cannot change it. */
export const sameOrigin = (request: Request) =>
  request.headers.get('origin') === new URL(request.url).origin &&
  (request.headers.get('sec-fetch-site') ?? 'same-origin') === 'same-origin';

const bytes = (text: string) => new TextEncoder().encode(text);
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');

/** An Arabic keyboard types ٤ where an English one types 4. */
const tidy = (code: string) => code.trim().replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));

/** One home or phone owns a whole IPv6 /64, so its last half says nothing. */
function network(ip: string) {
  if (!ip.includes(':')) return ip;
  const [start, end] = ip.split('::').map(half => half.split(':').filter(Boolean));
  const gap = end ? Array<string>(Math.max(0, 8 - start!.length - end.length)).fill('0') : [];
  return [...start!, ...gap, ...end ?? []].slice(0, 4).map(group => parseInt(group, 16)).join(':');
}
