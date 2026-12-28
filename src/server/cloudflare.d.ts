/** The one runtime module the server imports. Declared here so Cloudflare's globals never reach the browser code. */
declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env> {
    protected env: Env;
    protected ctx: {storage: {kv: import('./limits.ts').Store; getAlarm(): Promise<number | null>; setAlarm(at: number): Promise<void>}};
    constructor(ctx: unknown, env: Env);
  }
}
