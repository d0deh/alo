import {DurableObject} from 'cloudflare:workers';
import type {Env} from './env.ts';
import {broken, health, HEALTH_COST} from './health.ts';
import {handle} from './server.ts';
import {Limits, type Route} from './limits.ts';

const DAY = 86_400_000;

/** One object for the whole app: two people never keep it busy, and one count cannot be dodged. */
export class Guard extends DurableObject<Env> {
  private readonly limits = new Limits(this.ctx.storage.kv);
  async enter(address: string, right: boolean) {
    const entry = this.limits.enter(address, right);
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
    return entry;
  }
  /** Old addresses go even if nobody comes back. */
  async alarm() { if (this.limits.tidy()) await this.ctx.storage.setAlarm(Date.now() + DAY); }
  spend(route: Route, cost: number) { return this.limits.spend(route, cost); }
  health() { return health(this.ctx.storage.kv, () => broken(this.env, !this.limits.spend('backup', HEALTH_COST))); }
}

export default {fetch: handle};
