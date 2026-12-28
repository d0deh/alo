import {execSync} from 'node:child_process';
import {defineConfig} from 'vitest/config';

/** The commit this was built from, for problem reports. A copy without git has none. */
const version = (() => { try { return execSync('git describe --always --dirty', {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim(); } catch { return 'unknown'; } })();

export default defineConfig({
  // The security policy blocks data: files and anything inline.
  build: {assetsInlineLimit: 0, modulePreload: {polyfill: false}, target: 'es2022', rolldownOptions: {input: ['index.html']}},
  define: {VERSION: JSON.stringify(version)},
  worker: {format: 'es'},
  test: {dir: 'tests'},
});
