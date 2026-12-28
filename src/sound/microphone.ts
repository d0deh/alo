import type {SoundProblem} from '../app/contract.ts';

export async function askForMicrophone(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true}});
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    const problem: SoundProblem = name === 'NotAllowedError' || name === 'SecurityError' ? 'refused' : 'no-microphone';
    throw problem;
  }
}

export const release = (stream: MediaStream) => { for (const track of stream.getTracks()) track.stop(); };
