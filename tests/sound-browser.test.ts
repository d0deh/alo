import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Sound} from '../src/app/contract.ts';
import {openSound} from '../src/sound/sound.ts';

/** A stand-in browser: it proves the order of calls and the clean-up, not the sound. */
class Events {
  readonly listeners = new Map<string, Set<() => void>>();
  addEventListener(name: string, run: () => void) { this.listeners.set(name, (this.listeners.get(name) ?? new Set()).add(run)); }
  removeEventListener(name: string, run: () => void) { this.listeners.get(name)?.delete(run); }
  fire(name: string) { for (const run of [...this.listeners.get(name) ?? []]) run(); }
  get count() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
}
class Track extends Events {
  readyState = 'live'; muted = false; enabled = true;
  stop = vi.fn(() => { this.readyState = 'ended'; });
}
class Stream { readonly track = new Track(); getTracks() { return [this.track]; } getAudioTracks() { return [this.track]; } }
const part = () => ({connect: vi.fn(), disconnect: vi.fn()});
class Context extends Events {
  state = 'suspended'; sampleRate = 48000; currentTime = 1; baseLatency = 0.01; outputLatency = 0.04; destination = {};
  audioWorklet = {addModule: vi.fn(async () => { calls.push('worklet'); })};
  resume = vi.fn(async () => { calls.push('resume'); this.state = 'running'; });
  close = vi.fn(async () => { this.state = 'closed'; });
  createBuffer = () => ({});
  createBufferSource = () => ({...part(), buffer: null, start: () => { calls.push('play'); }});
  createMediaStreamSource = vi.fn(part);
  constructor() { super(); calls.push('context'); remember(this); }
}
class Node {
  port = {onmessage: null as null | ((event: {data: unknown}) => void), postMessage: vi.fn(), close: vi.fn()};
  connect = vi.fn(); disconnect = vi.fn(); onprocessorerror: null | (() => void) = null;
  constructor() { remember(this); }
}

let calls: string[], context: Context, node: Node, streams: Stream[], page: Events & {hidden: boolean};
const remember = (made: Context | Node) => { if (made instanceof Node) node = made; else context = made; };
let microphone: ReturnType<typeof vi.fn<(wanted: unknown) => Promise<Stream>>>;

beforeEach(() => {
  vi.useFakeTimers();
  calls = []; streams = [];
  page = Object.assign(new Events(), {hidden: false});
  microphone = vi.fn(async () => { calls.push('microphone'); const stream = new Stream(); streams.push(stream); return stream; });
  vi.stubGlobal('navigator', {mediaDevices: {getUserMedia: microphone}});
  vi.stubGlobal('document', page);
  vi.stubGlobal('AudioContext', Context);
  vi.stubGlobal('AudioWorkletNode', Node);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const frame = (end = 1, spoken = -Infinity) => node.port.onmessage?.({data: {frame: new Float32Array(512).fill(0.5), end, spoken}});
/** Sound arrives for this long. */
const hears = async (ms: number) => { for (let t = 0; t < ms; t += 32) { frame(); await vi.advanceTimersByTimeAsync(32); } };
const settle = () => vi.advanceTimersByTimeAsync(0);
const open = async (): Promise<Sound> => { const opening = openSound(); await settle(); frame(); return opening; };
const reasons = (sound: Sound) => { const seen: string[] = []; sound.onInterrupted(reason => seen.push(reason)); return seen; };
const refuse = (name: string) => microphone.mockImplementationOnce(async () => { throw Object.assign(new Error(), {name}); });

describe('opening', () => {
  it('begins everything a tap allows before anything is awaited', async () => {
    const opening = openSound();
    expect(calls).toEqual(['context', 'resume', 'play', 'microphone', 'worklet']);
    expect(microphone).toHaveBeenCalledWith({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true}});
    await settle(); frame(); await opening;
  });
  it('says why it could not open, and leaves nothing behind', async () => {
    for (const [name, problem] of [['NotAllowedError', 'refused'], ['NotFoundError', 'no-microphone'], ['NotReadableError', 'no-microphone']] as const) {
      refuse(name);
      await expect(openSound()).rejects.toBe(problem);
      expect(context.close).toHaveBeenCalledOnce();
    }
    vi.stubGlobal('navigator', {});
    await expect(openSound()).rejects.toBe('unsupported');
  });
  it('releases the microphone when the worklet cannot load or no sound arrives', async () => {
    const opening = openSound(), failed = expect(opening).rejects.toBe('no-microphone');
    await vi.advanceTimersByTimeAsync(3000); await failed;
    expect(streams[0]!.track.stop).toHaveBeenCalled();
    expect(context.close).toHaveBeenCalledOnce();
    vi.stubGlobal('AudioContext', class extends Context { constructor() { super(); this.audioWorklet.addModule = vi.fn(async () => { throw new Error(); }); } });
    await expect(openSound()).rejects.toBe('offline');
    await settle();
    expect(streams[1]!.track.stop).toHaveBeenCalled();
  });
  it('gives up on a download that hangs', async () => {
    vi.stubGlobal('AudioContext', class extends Context { constructor() { super(); this.audioWorklet.addModule = vi.fn(() => new Promise<never>(() => {})); } });
    const failed = expect(openSound()).rejects.toBe('offline'); await vi.advanceTimersByTimeAsync(15_000); await failed;
  });
});

describe('listening and playing', () => {
  it('numbers frames in time and keeps them', async () => {
    const sound = await open(), times: number[] = [];
    sound.onFrame((samples, at) => { times.push(at); expect(sound.heard(at, at + 32)).toHaveLength(samples.length); });
    frame(); frame();
    expect(times).toEqual([32, 64]);
  });
  it('calls a frame playing until the loudspeaker has finished', async () => {
    const sound = await open(), seen: boolean[] = [];
    sound.onFrame((_, __, playing) => seen.push(playing));
    for (const end of [2, 2.04, 2.08, 2.09]) frame(end, 2);
    expect(seen).toEqual([true, true, true, false]);
  });
  it('reports a turn played once it has been heard, and never touches the track', async () => {
    const sound = await open(), played: number[] = [], samples = Int16Array.of(1, 2, 3);
    sound.onPlayed(turn => played.push(turn));
    sound.play(7, samples, 24000); sound.endPlay(7);
    expect(samples).toHaveLength(3);
    expect(node.port.postMessage.mock.calls.map(([message]) => message)).toEqual([{turn: 7, samples, rate: 24000}, {turn: 7}]);
    node.port.onmessage!({data: {played: 7, at: 1.1}});
    await vi.advanceTimersByTimeAsync(148);
    expect(played).toEqual([]);
    await vi.advanceTimersByTimeAsync(3);
    expect(played).toEqual([7]);
    expect(streams[0]!.track).toMatchObject({enabled: true, readyState: 'live'});
  });
});

describe('interruptions', () => {
  it('names the reason, once', async () => {
    const causes: [string, () => void][] = [
      ['microphone', () => { streams.at(-1)!.track.readyState = 'ended'; streams.at(-1)!.track.fire('ended'); }],
      ['call', () => { streams.at(-1)!.track.muted = true; streams.at(-1)!.track.fire('mute'); }],
      ['call', () => { context.resume.mockImplementation(async () => {}); context.state = 'interrupted'; context.fire('statechange'); }],
      ['hidden', () => { page.hidden = true; page.fire('visibilitychange'); context.state = 'suspended'; context.fire('statechange'); }],
    ];
    for (const [reason, cause] of causes) {
      const sound = await open(), seen = reasons(sound);
      cause(); cause(); context.resume.mockImplementation(async () => {});
      await vi.advanceTimersByTimeAsync(700);
      expect(seen).toEqual([reason]);
      sound.close(); page.hidden = false;
    }
  });
  it('comes back with the same microphone if it still works', async () => {
    const sound = await open(), seen = reasons(sound);
    const working = context.resume.getMockImplementation()!, taken = async () => { context.resume.mockImplementation(async () => {}); context.state = 'interrupted'; context.fire('statechange'); await vi.advanceTimersByTimeAsync(700); context.resume.mockImplementation(working); };
    await taken();
    const back = sound.resume();
    expect(sound.resume()).toBe(back);
    await settle(); frame(); await back;
    expect(streams).toHaveLength(1);
    await taken();
    expect(seen).toEqual(['call', 'call']);
  });
  it('does not stop for a moment without the microphone', async () => {
    const sound = await open(), seen = reasons(sound), {track} = streams[0]!;
    track.muted = true; track.fire('mute'); await hears(96); track.muted = false; track.fire('unmute'); await hears(640);
    context.state = 'suspended'; context.fire('statechange');
    await hears(5000);
    expect(seen).toEqual([]); expect(context.state).toBe('running');
  });
  it('says so when a word may be missing, though the microphone is back', async () => {
    const sound = await open(), seen = reasons(sound), {track} = streams[0]!;
    track.muted = true; track.fire('mute'); await hears(384); track.muted = false; track.fire('unmute'); await hears(640);
    expect(seen).toEqual(['call']);
  });
  it('lets a translation play on through a short gap while nobody talks, but not through silence', async () => {
    const sound = await open(), seen: string[] = [], {track} = streams[0]!; sound.onInterrupted(reason => seen.push(reason), () => false);
    track.muted = true; track.fire('mute'); await hears(288); track.muted = false; track.fire('unmute'); await hears(640);
    expect(seen).toEqual([]);
    context.state = 'interrupted'; context.fire('statechange'); await vi.advanceTimersByTimeAsync(1000); expect(seen).toEqual(['call']);
  });
  it('notices a microphone that says it is back and gives nothing', async () => {
    const sound = await open(), seen = reasons(sound);
    context.state = 'interrupted'; context.fire('statechange'); await vi.advanceTimersByTimeAsync(5000);
    expect(context.state).toBe('running'); expect(seen).toEqual(['call']);
  });
  it('notices a microphone that was muted while it came back', async () => {
    const sound = await open(), seen = reasons(sound), {track} = streams[0]!;
    context.state = 'interrupted'; context.fire('statechange'); await vi.advanceTimersByTimeAsync(700);
    const back = sound.resume(true); await settle(); track.muted = true; track.fire('mute'); frame(); await back;
    await hears(800); expect(seen).toEqual(['call', 'call']);
  });
  it('wakes the sound inside a tap, even while it is already coming back', async () => {
    const sound = await open(); reasons(sound);
    context.state = 'interrupted'; context.fire('statechange'); await vi.advanceTimersByTimeAsync(700);
    const back = sound.resume(true); await settle(); const {length} = calls;
    void sound.resume(); expect(calls.slice(length)).toContain('resume'); frame(); await back;
  });
  it('says when it can come back, and alone never takes the microphone from a call', async () => {
    const sound = await open(), {track} = streams[0]!; let able = 0; reasons(sound); sound.onAble(() => { able++; });
    track.muted = true; track.fire('mute'); await vi.advanceTimersByTimeAsync(700);
    await expect(sound.resume(true)).rejects.toBe('no-microphone'); expect(microphone).toHaveBeenCalledTimes(1);
    track.muted = false; track.fire('unmute'); expect(able).toBe(1);
    const back = sound.resume(true); await settle(); frame(); await back; expect(microphone).toHaveBeenCalledTimes(1);
  });
  it('asks for the microphone afresh when the phone\'s own voice made it mute', async () => {
    const sound = await open(), {track} = streams[0]!; reasons(sound);
    track.muted = true; track.fire('mute'); await vi.advanceTimersByTimeAsync(700);
    const back = sound.resume(true, true); await settle(); frame(); await back;
    expect(microphone).toHaveBeenCalledTimes(2); expect(track.stop).toHaveBeenCalled();
  });
  it('opens the microphone again inside the tap if its track ended', async () => {
    const sound = await open(), old = streams[0]!.track;
    old.readyState = 'ended'; old.fire('ended');
    const back = sound.resume();
    expect(microphone).toHaveBeenCalledTimes(2);
    await settle(); frame(); await back;
    expect(old.count).toBe(0);
    expect(context.createMediaStreamSource).toHaveBeenCalledTimes(2);
  });
  it('can be tried again when coming back fails', async () => {
    const sound = await open(); reasons(sound);
    streams[0]!.track.readyState = 'ended'; streams[0]!.track.fire('ended');
    refuse('NotReadableError');
    await expect(sound.resume()).rejects.toBe('no-microphone');
    const back = sound.resume(); await settle(); frame(); await back;
  });
});

it('releases everything on close', async () => {
  const sound = await open(), seen = reasons(sound), {track} = streams[0]!;
  sound.onPlayed(() => seen.push('played'));
  node.port.onmessage!({data: {played: 1, at: 5}});
  sound.close(); sound.close();
  expect([track.count, page.count, context.count, vi.getTimerCount()]).toEqual([0, 0, 0, 0]);
  expect(track.stop).toHaveBeenCalled();
  expect(node.disconnect).toHaveBeenCalled();
  expect(context.close).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(seen).toEqual([]);
});
