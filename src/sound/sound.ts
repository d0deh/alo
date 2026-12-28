/// <reference types="vite/client" />
import type {Sound, SoundProblem} from '../app/contract.ts';
import {FRAME_MS} from '../listening/voice.ts';
import {SoundMemory} from './memory.ts';
import {askForMicrophone, release} from './microphone.ts';
import type {FromWorklet, ToWorklet} from './worklet.ts';
import workletUrl from './worklet.ts?worker&url';

type Reason = Parameters<Parameters<Sound['onInterrupted']>[0]>[0];

const KEPT_SECONDS = 180;
/** Sound must be arriving this soon after opening or coming back. */
const PATIENCE_MS = 3000;
/** Phones take the microphone or the loudspeaker away for a moment, as when a message arrives, and give it back. */
const BLINK_MS = 700;
/** More of it missing than this could be a word. */
const MISSED_MS = 200;
/** The sound code is small. If it has not come by now, the network is gone. */
const DOWNLOAD_MS = 15_000;
/** For iPhones before iOS 18.4, which don't say how late their loudspeaker is. */
const UNKNOWN_LATENCY = 0.05;

/** Fetches the sound code when the page opens, so that starting later needs no network, and a newer version of ALO changes nothing here. */
export const prepareSound = () => { fetch(workletUrl, {credentials: 'omit'}).catch(() => {}); };

/** Rejects with a `SoundProblem`, or `offline` when its code can't be fetched. Everything before the first `await` runs inside the tap, as iPhones require. */
export async function openSound(): Promise<Sound> {
  const unsupported: SoundProblem = 'unsupported';
  if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioWorkletNode) throw unsupported;
  // Tells an iPhone at the start that it will both play and record, so opening the microphone doesn't change the route.
  const {audioSession} = navigator as {audioSession?: {type: string}};
  if (audioSession) audioSession.type = 'play-and-record';
  const context = new AudioContext({latencyHint: 'interactive'});
  wake(context);
  const microphone = askForMicrophone();
  let sound: OpenSound | undefined;
  try {
    const [stream] = await Promise.all([microphone, load(context)]);
    // The question about the microphone can leave an iPhone's sound asleep.
    if (context.state !== 'running') wake(context);
    sound = new OpenSound(context, stream);
    await sound.arrive();
    return sound;
  } catch (error) {
    microphone.then(release, () => {});
    if (sound) sound.close(); else void context.close();
    throw typeof error === 'string' ? error : unsupported;
  }
}

function load(context: AudioContext) {
  return new Promise<void>((resolve, reject) => {
    const offline = () => { clearTimeout(timer); reject('offline' as never); }, timer = setTimeout(offline, DOWNLOAD_MS);
    context.audioWorklet.addModule(workletUrl, {credentials: 'omit'}).then(() => { clearTimeout(timer); resolve(); }, offline);
  });
}

function wake(context: AudioContext) {
  // During a phone call this fails or never settles; `arrive` is what decides.
  context.resume().catch(() => {});
  const silence = context.createBufferSource();
  silence.buffer = context.createBuffer(1, 1, context.sampleRate);
  silence.connect(context.destination);
  silence.start();
}

class OpenSound implements Sound {
  private readonly memory = new SoundMemory(KEPT_SECONDS);
  private node: AudioWorkletNode;
  private crashed = false;
  private readonly context: AudioContext;
  private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode;
  private frames = 0;
  /** Frames that came while the microphone was really on. A muted one goes on sending silence. */
  private good = 0;
  private interrupted?: Reason;
  private closed = false;
  private resuming?: Promise<void>;
  private arrived?: () => void;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly frameListeners: Parameters<Sound['onFrame']>[0][] = [];
  private readonly playedListeners: Parameters<Sound['onPlayed']>[0][] = [];
  private readonly interruptedListeners: Parameters<Sound['onInterrupted']>[0][] = [];
  private talking = () => true;
  private readonly ableListeners: (() => void)[] = [];
  private blink?: ReturnType<typeof setTimeout>;

  constructor(context: AudioContext, stream: MediaStream) {
    this.context = context;
    this.node = this.worklet();
    this.listenTo(stream);
    context.addEventListener('statechange', this.onState);
    document.addEventListener('visibilitychange', this.onHidden);
  }

  onFrame(listener: Parameters<Sound['onFrame']>[0]) { this.frameListeners.push(listener); }
  onPlayed(listener: Parameters<Sound['onPlayed']>[0]) { this.playedListeners.push(listener); }
  onInterrupted(listener: Parameters<Sound['onInterrupted']>[0], talking = () => true) {
    this.talking = talking;
    this.interruptedListeners.push(listener);
    if (this.interrupted) listener(this.interrupted);
  }

  onAble(listener: () => void) { this.ableListeners.push(listener); }

  heard(from: number, until: number) { return this.memory.read(from, until); }

  play(turn: number, samples: Int16Array, rate: number) {
    const copy = samples.slice();
    this.tell({turn, samples: copy, rate}, [copy.buffer]);
  }

  endPlay(turn: number) { this.tell({turn}); }

  stopPlay() { this.tell('stop'); }

  resume(alone = false, own = false) {
    // An iPhone may only allow sound inside the tap, even while ALO is already coming back by itself.
    if (!alone && !this.closed) wake(this.context);
    return this.resuming ??= this.comeBack(alone, own).finally(() => { delete this.resuming; });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.context.removeEventListener('statechange', this.onState);
    document.removeEventListener('visibilitychange', this.onHidden);
    this.letGo();
    this.node.port.onmessage = null;
    this.node.port.close();
    this.node.disconnect();
    for (const timer of this.timers) clearTimeout(timer);
    this.arrived?.();
    void this.context.close();
  }

  /** Resolves when sound really arrives. A context can say it is running while an iPhone gives it nothing. */
  async arrive() {
    await new Promise<void>((resolve, reject) => {
      const problem: SoundProblem = 'no-microphone';
      const timer = this.later(PATIENCE_MS, () => reject(problem));
      this.arrived = () => { clearTimeout(timer); this.timers.delete(timer); delete this.arrived; resolve(); };
    });
    delete this.interrupted;
    this.onHidden();
    // It may have been muted again meanwhile, or never have been given back.
    if (!this.works()) this.onTaken();
  }

  private async comeBack(alone: boolean, own: boolean) {
    if (this.closed) return;
    const track = this.stream?.getAudioTracks()[0], problem: SoundProblem = 'no-microphone';
    // Whoever is on the phone keeps the microphone. After its own voice an iPhone never gives it back, and has to be asked for it afresh.
    if (alone && (document.hidden || !own && track?.muted && track.readyState === 'live')) throw problem;
    wake(this.context);
    if (this.crashed) { this.crashed = false; this.node.disconnect(); this.node = this.worklet(); if (this.source) this.source.connect(this.node); }
    if (!track || track.readyState === 'ended' || track.muted) {
      const stream = await askForMicrophone();
      if (this.closed) return release(stream);
      this.listenTo(stream);
      if (this.context.state !== 'running') wake(this.context);
    }
    // A microphone that says it is live and gives nothing is asked for afresh next time.
    try { await this.arrive(); } catch (problem) { this.letGo(); throw problem; }
  }

  private worklet() {
    const node = new AudioWorkletNode(this.context, 'alo-sound', {outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit'});
    node.port.onmessage = ({data}: MessageEvent<FromWorklet>) => this.receive(data);
    // A crashed worklet never runs again.
    node.onprocessorerror = () => { this.crashed = true; this.interrupt('microphone'); };
    node.connect(this.context.destination);
    return node;
  }

  private receive(message: FromWorklet) {
    if ('played' in message) {
      const left = message.at + this.latency() - this.context.currentTime;
      this.later(1000 * left, () => { for (const listener of this.playedListeners) listener(message.played); });
      return;
    }
    this.memory.add(message.frame);
    if (this.works()) this.good++;
    const at = this.frames++ * FRAME_MS;
    const playing = message.end - FRAME_MS / 1000 <= message.spoken + this.latency();
    this.arrived?.();
    for (const listener of this.frameListeners) listener(message.frame, at, playing);
  }

  /** Seconds from the worklet to the loudspeaker. */
  private latency() { return (this.context.baseLatency ?? 0) + (this.context.outputLatency ?? UNKNOWN_LATENCY); }

  private listenTo(stream: MediaStream) {
    this.letGo();
    this.stream = stream;
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', this.onLost);
      track.addEventListener('mute', this.onTaken);
      track.addEventListener('unmute', this.onGiven);
    }
    this.source = this.context.createMediaStreamSource(stream);
    this.source.connect(this.node);
  }

  private letGo() {
    this.source?.disconnect();
    if (!this.stream) return;
    for (const track of this.stream.getAudioTracks()) {
      track.removeEventListener('ended', this.onLost);
      track.removeEventListener('mute', this.onTaken);
      track.removeEventListener('unmute', this.onGiven);
    }
    release(this.stream);
  }

  private interrupt(reason: Reason) {
    if (this.interrupted || this.closed) return;
    this.interrupted = reason;
    for (const listener of this.interruptedListeners) listener(reason);
  }

  private readonly onLost = () => this.interrupt('microphone');
  private readonly onTaken = () => {
    if (document.hidden) return this.interrupt('hidden');
    if (this.interrupted) return;
    this.context.resume().catch(() => {});
    if (this.blink) return;
    const {good} = this;
    this.blink = this.later(BLINK_MS, () => {
      delete this.blink;
      // Sound must really have come, and nearly all of it while someone talks: a missing word would be translated as if it was never said.
      // While a translation plays, stopping for so little would only make it stutter.
      const missed = BLINK_MS - (this.good - good) * FRAME_MS;
      if (!this.works() || missed > (this.talking() ? MISSED_MS : BLINK_MS / 2)) this.interrupt('call');
    });
  };
  private readonly onGiven = () => { if (this.interrupted && !document.hidden) for (const listener of this.ableListeners) listener(); };
  private readonly onState = () => { if (this.context.state === 'running') this.onGiven(); else this.onTaken(); };
  private readonly onHidden = () => { if (document.hidden) this.interrupt('hidden'); else this.onGiven(); };
  private works() { const track = this.stream?.getAudioTracks()[0]; return this.context.state === 'running' && track?.readyState === 'live' && !track.muted; }

  private later(ms: number, run: () => void) {
    const timer = setTimeout(() => { this.timers.delete(timer); run(); }, ms);
    this.timers.add(timer);
    return timer;
  }

  private tell(message: ToWorklet, transfer: Transferable[] = []) { this.node.port.postMessage(message, transfer); }
}
