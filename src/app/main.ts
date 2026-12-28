import type {Settings} from './contract.ts';
import {COLOURS} from '../screen/looks.ts';
import {createScreen} from '../screen/screen.ts';
import {openSound, prepareSound} from '../sound/sound.ts';
import {VoiceModel} from '../listening/voice.ts';
import {App} from './app.ts';
import {DeviceVoice} from './device-voice.ts';
import {Journal} from './journal.ts';
import {LiveInterpreter} from './live.ts';
import {backup, check, enter, isIn, pass} from './server.ts';

/** Who holds the phone: their last choice, or else the first of its languages that ALO speaks. */
const CHOICE = 'alo-near', FACING = 'alo-facing', SETTINGS = 'alo-settings';
const near = [localStorage.getItem(CHOICE) ?? '', ...navigator.languages].map(l => l.slice(0, 2)).find(l => l === 'ar' || l === 'en') ?? 'en', far = near === 'ar' ? 'en' : 'ar';
document.documentElement.lang = near;
document.documentElement.dir = near === 'ar' ? 'rtl' : 'ltr';

const settings = chosen();
/** Only choices this version knows: an older or newer ALO may have saved others. */
function chosen(): Settings {
  const known: {[K in keyof Settings]: Settings[K][]} = {colour: COLOURS, light: ['auto', 'light', 'dark'], voice: ['woman', 'man'], pace: ['normal', 'quick', 'patient']};
  let saved: Record<string, unknown> = {};
  try { saved = Object(JSON.parse(localStorage.getItem(SETTINGS) ?? '{}')) as typeof saved; } catch { /* Not ours. */ }
  return Object.fromEntries(Object.entries(known).map(([name, values]) => [name, (values as unknown[]).includes(saved[name]) ? saved[name] : values[0]])) as Settings;
}

async function loadModel() {
  const answer = await fetch('/models/silero_vad_16k.safetensors', {signal: AbortSignal.timeout(30_000)});
  if (!answer.ok) throw new Error();
  return new VoiceModel(await answer.arrayBuffer());
}

/** The screen would otherwise go dark while people talk. Phones let go of it whenever ALO is hidden. */
let lock: Promise<WakeLockSentinel> | undefined;
const keepAwake = (on: boolean) => {
  lock?.then(held => held.release()).catch(() => {});
  lock = on ? navigator.wakeLock?.request('screen') : undefined;
  lock?.catch(() => {});
};
prepareSound();

const journal = new Journal();
addEventListener('error', ({error}) => journal.crash(error));
addEventListener('unhandledrejection', ({reason}) => journal.crash(reason));

const interpreter = new LiveInterpreter(() => pass(near, far, settings.voice), backup(near, far), check(near, far), [near, far]);
let {voice} = settings;

void new App({
  screen: createScreen(document.getElementById('alo')!, {near, far, facing: (localStorage.getItem(FACING) ?? String(Math.min(screen.width, screen.height) < 768)) === 'true', onTurn: facing => localStorage.setItem(FACING, String(facing)),
    settings, onSettings() { localStorage.setItem(SETTINGS, JSON.stringify(settings)); if (voice !== settings.voice) { ({voice} = settings); interpreter.renewVoice(); } }}),
  journal, near, by: 'google', server: {isIn, enter}, interpreter, pace: () => settings.pace, voice: new DeviceVoice(), openSound, keepAwake, loadModel,
  swap() { localStorage.setItem(CHOICE, far); location.reload(); },
}).open();
