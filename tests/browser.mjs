// node tests/browser.mjs [chromium|webkit]: a whole visit to the built app, on the real Worker code, in both languages.
// Only the translation itself is a stand-in, so nothing leaves this computer. Run `npm run build` first.
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {chromium, webkit} from 'playwright';
import ts from 'typescript';

const PORT = 8799, HOME = `http://localhost:${PORT}/`, CODE = 'test-code-only', axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const SAID = {ar: 'رقمي 248-555-0171، وجوازي A1234567، وحسابي SA03 8000 0000 6080 1016 7519.', en: 'My number is 248-555-0171, my passport A1234567, my account SA03 8000 0000 6080 1016 7519.'}, CODES = ['248-555-0171', 'A1234567', 'SA03 8000 0000 6080 1016 7519'];
const T = {
  ar: {wrong: 'الرمز غير صحيح', start: 'ابدؤوا الترجمة', talk: 'تفضّلوا بالكلام', end: 'إنهاء', stopped: 'توقّف الميكروفون', settings: 'الإعدادات', yellow: 'أصفر', long: 'طويل', done: 'تم'},
  en: {wrong: 'Wrong passcode', start: 'Start translating', talk: 'Go ahead, talk', end: 'End', stopped: 'The microphone stopped', settings: 'Settings', yellow: 'Yellow', long: 'Long', done: 'Done'},
};

/** Replaces the microphone with a second and a half of speech-like sound every six seconds: a buzz through changing vowels. */
function microphone() {
  if (!navigator.mediaDevices || !globalThis.AudioContext) return;
  // So that the test can take the sound away, as a phone does.
  const Node = globalThis.AudioWorkletNode;
  if (Node) globalThis.AudioWorkletNode = class extends Node { constructor(context, ...rest) { super(context, ...rest); globalThis.aloSound = context; } };
  // On the prototype: Safari's engine forgets what is put on the object itself.
  MediaDevices.prototype.getUserMedia = async () => {
    const context = new AudioContext(), rate = context.sampleRate, buffer = context.createBuffer(1, 6 * rate, rate), out = buffer.getChannelData(0);
    const vowels = [[730, 1090, 2440], [270, 2290, 3010], [300, 870, 2240], [530, 1840, 2480], [570, 840, 2410]], mem = [0, 0, 0, 0, 0, 0];
    let phase = 0, most = 0;
    for (let i = 0; i < 1.5 * rate; i++) {
      const t = i / rate, step = Math.floor(t / 0.22), w = t / 0.22 - step, from = vowels[step % 5], to = vowels[(step + 1) % 5];
      phase += (125 + 25 * Math.sin(t * 2.1) + 10 * Math.sin(t * 9)) / rate;
      const push = (phase % 1 < 0.1 ? 0.9 : -0.1) + (Math.random() - 0.5) * 0.05;
      let sum = 0;
      for (let k = 0; k < 3; k++) {
        const r = Math.exp(-Math.PI * (60 + 40 * k) / rate), c = 2 * r * Math.cos(2 * Math.PI * (from[k] + (to[k] - from[k]) * w ** 3) / rate);
        const next = push * (1 - r) + c * mem[2 * k] - r * r * mem[2 * k + 1];
        mem[2 * k + 1] = mem[2 * k]; mem[2 * k] = next; sum += next * [1, 0.6, 0.35][k];
      }
      out[i] = w < 0.85 ? sum * Math.sin(Math.PI * w / 0.85) ** 0.6 : 0;
      most = Math.max(most, Math.abs(out[i]));
    }
    for (let i = 0; i < out.length; i++) out[i] *= 0.5 / most;
    const source = context.createBufferSource(), destination = context.createMediaStreamDestination();
    source.buffer = buffer; source.loop = true; source.connect(destination); source.start(0, 5);
    context.resume().catch(problem => console.error('stand-in microphone:', String(problem)));
    return destination.stream;
  };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const expect = (right, what) => { if (!right) throw new Error(what); };

async function visit(engine, near) {
  const browser = await engine.launch(engine === chromium ? {args: ['--autoplay-policy=no-user-gesture-required'], ...process.env.CI ? {} : {channel: 'chrome'}} : {}), far = near === 'ar' ? 'en' : 'ar';
  const context = await browser.newContext({locale: near === 'ar' ? 'ar-SA' : 'en-US', viewport: {width: 375, height: 812}, bypassCSP: false}), page = await context.newPage(), problems = [];
  // Expected answers of the server, such as a wrong passcode, are also written to the console.
  page.on('console', m => { if (m.type() === 'error' && !/status of (401|404|503)/.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', error => problems.push(String(error)));
  await page.addInitScript(microphone);
  await page.route('**/api/backup**', route => route.fulfill({json: {from: near, to: far, heard: SAID[near], said: SAID[far], sentence: 'complete'}}));
  const see = text => page.getByText(text, {exact: false}).locator('visible=true').first().waitFor({timeout: 15_000});
  const look = async where => {
    // The page's own policy refuses added scripts, as it should. This goes around the page, not through it.
    const {violations} = await page.evaluate(`${axe}; axe.run(document)`);
    expect(!violations.length, `${where}: ${violations.map(v => `${v.id} ${v.nodes[0].html.slice(0, 120)}`).join('; ')}`);
  };
  try {
    await page.goto(HOME);
    await page.locator('input[type=password]').waitFor(); await look('passcode');
    await page.locator('input[type=password]').fill('wrong'); await page.keyboard.press('Enter'); await see(T[near].wrong);
    await page.locator('input[type=password]').fill(CODE); await page.keyboard.press('Enter'); await see(T[near].start); await look('first screen');
    // What is chosen is there again next time.
    const open = () => page.getByRole('button', {name: T[near].settings, exact: true}).click(), chosen = name => page.getByRole('radio', {name: T[near][name], exact: true});
    const ground = () => page.evaluate(() => getComputedStyle(document.querySelector('.near.half')).getPropertyValue('--ground'));
    const before = await ground();
    await open(); await look('settings'); await chosen('yellow').check({force: true}); await chosen('long').check({force: true});
    await page.getByRole('button', {name: T[near].done, exact: true}).click(); const after = await ground();
    await page.reload();
    // Safari's engine keeps no secure cookie from a plain http page, so on this computer it asks again. The real site is https.
    if (engine === webkit) { await page.locator('input[type=password]').fill(CODE); await page.keyboard.press('Enter'); }
    await see(T[near].start); await open();
    expect(before !== after && await ground() === after && await chosen('yellow').isChecked() && await chosen('long').isChecked(), 'A choice was not kept.');
    await page.getByRole('button', {name: T[near].done, exact: true}).click();
    if (await page.evaluate(() => typeof AudioWorkletNode === 'undefined')) {
      expect(!process.env.CI, 'This browser has no sound.');
      console.log('  no sound in this copy of the browser: the conversation was skipped');
    } else {
      await page.getByText(T[near].start).click(); await see(T[near].talk);
      await page.getByText('248-555-0171').first().waitFor({timeout: 20_000}); await look('translation');
      // The phone takes the sound away, or ALO goes out of sight. It comes back by itself: nobody has to tap.
      const listening = async what => { await page.waitForFunction(() => aloSound.state === 'running'); expect(!await page.getByText(T[near].stopped).locator('visible=true').count(), `${what}: ALO still says it has stopped.`); };
      await page.evaluate(() => aloSound.suspend()); await wait(2500); await listening('sound taken');
      const hide = hidden => page.evaluate(on => { Object.defineProperty(document, 'hidden', {configurable: true, value: on}); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
      await hide(true); await see(T[near].stopped); await hide(false); await wait(1000); await listening('out of sight');
      // Left to right as the eye meets them, line by line, whatever language stands around them.
      const seen = await page.evaluate(() => [...document.querySelectorAll('.near bdo')].map(({firstChild: text}) => [...text.data].map((letter, i) => {
        const range = document.createRange(); range.setStart(text, i); range.setEnd(text, i + 1);
        const {top, left} = range.getBoundingClientRect(); return {letter, top: Math.round(top), left};
      }).sort((a, b) => a.top - b.top || a.left - b.left).map(({letter}) => letter).join('').replace(/\s/g, '')));
      expect(seen.join() === CODES.join().replace(/\s/g, ''), `Numbers are drawn as ${seen.join(', ')}`);
      await page.getByRole('button', {name: T[near].end, exact: true}).click(); await see(T[near].start);
    }
    for (const [path, status] of [['privacy', 200], ['nothing-here', 404]]) { const answer = await page.goto(HOME + path); expect(answer.status() === status, `${path} answers ${answer.status()}`); await look(path); }
    expect(!problems.length, problems.join('\n'));
  } catch (error) { console.error(problems.join('\n')); await page.screenshot({path: 'browser-test-failure.png'}).catch(() => {}); throw error; } finally { await browser.close(); }
}

const home = mkdtempSync(join(tmpdir(), 'alo-test-')), secrets = join(home, 'env');
writeFileSync(secrets, `PASSCODE=${CODE}\nCOOKIE_KEY=${'only-for-tests-'.repeat(4)}\n`);
// The real settings, without the AI: Cloudflare can't run that on this computer.
const settings = ts.parseConfigFileTextToJson('wrangler.jsonc', readFileSync('wrangler.jsonc', 'utf8')).config, config = resolve('.wrangler/test.json');
mkdirSync('.wrangler', {recursive: true});
writeFileSync(config, JSON.stringify({...settings, ai: undefined, main: resolve(settings.main), assets: {...settings.assets, directory: resolve(settings.assets.directory)}}));
const server = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--config', config, '--port', String(PORT), '--env-file', secrets, '--persist-to', home, '--show-interactive-dev-session=false'], {stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, WRANGLER_SEND_METRICS: 'false'}});
let log = ''; for (const out of [server.stdout, server.stderr]) out.on('data', data => { log += data; });
let failed = false;
try {
  for (let i = 0; ; i++) { try { if ((await fetch(HOME)).ok) break; } catch { /* not up yet */ } if (i > 120) throw new Error('The server did not start.\n' + log.slice(-2000)); await wait(500); }
  for (const engine of [chromium, webkit]) if (!process.argv[2] || process.argv[2] === engine.name()) for (const near of ['ar', 'en']) { console.log(engine.name(), near); await visit(engine, near); console.log('  fine'); }
} catch (error) { failed = true; console.error(error instanceof Error ? error.message : error); } finally {
  server.kill(); await wait(500); try { rmSync(home, {recursive: true, force: true}); } catch { /* still held for a moment on Windows */ }
}
process.exit(failed ? 1 : 0);
