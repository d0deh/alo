import type {Health} from './health.ts';
import type {Entry, Route} from './limits.ts';

/** What wrangler.jsonc gives the server. A secret that was never set is missing, not empty. */
export type Env = {
  PASSCODE?: string;
  COOKIE_KEY?: string;
  GEMINI_API_KEY?: string;
  AI: {run(model: string, input: Record<string, unknown>, options: {signal: AbortSignal}): Promise<unknown>};
  ASSETS: {fetch(url: URL): Promise<Response>};
  GUARD: {getByName(name: string): {
    enter(address: string, right: boolean): Promise<Entry>;
    spend(route: Route, cost: number): Promise<number>;
    health(): Promise<Health>;
  }};
};
