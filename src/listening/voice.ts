export const RATE = 16000;
/** One frame of sound: 32 ms, the size the voice model was trained on. */
export const FRAME = 512;
export const FRAME_MS = FRAME * 1000 / RATE;

const CONTEXT = 64, WINDOW = 256, HOP = 128, STEPS = 4, CELLS = 128;

type Layer = {weight: Float32Array; bias: Float32Array; stride: number};
/** `steps` columns of `size` values each. */
type Columns = {data: Float32Array; size: number; steps: number};

/**
 * Silero VAD v6.3 (MIT), written out so a phone need not download a 15 MB model runtime.
 * Says how likely one frame holds a voice, 0 to 1. It remembers the sound before it, so use one per
 * microphone, and `reset` it when the sound is not continuous, such as after a phone call.
 */
export class VoiceModel {
  private readonly waves: Float32Array;
  private readonly layers: Layer[];
  private readonly fromInput: Layer;
  private readonly fromMemory: Layer;
  private readonly last: Layer;
  private readonly sound = new Float32Array(CONTEXT + FRAME + CONTEXT);
  private readonly hidden = new Float32Array(CELLS);
  private readonly cell = new Float32Array(CELLS);
  private readonly gates = new Float32Array(CELLS * 4);

  /** `file` is `silero_vad_16k.safetensors`. */
  constructor(file: ArrayBuffer) {
    const start = 8 + Number(new DataView(file).getBigUint64(0, true));
    const index: Record<string, {data_offsets: [number, number]}> = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, start - 8)));
    const read = (name: string) => { const [from, to] = index[name]!.data_offsets; return new Float32Array(file.slice(start + from, start + to)); };
    const layer = (name: string, stride = 1): Layer => ({weight: read(`${name}.weight`), bias: read(`${name}.bias`), stride});
    this.waves = read('stft_conv.weight');
    this.layers = [layer('conv1'), layer('conv2', 2), layer('conv3', 2), layer('conv4')];
    this.fromInput = {weight: read('lstm_cell.weight_ih'), bias: read('lstm_cell.bias_ih'), stride: 1};
    this.fromMemory = {weight: read('lstm_cell.weight_hh'), bias: read('lstm_cell.bias_hh'), stride: 1};
    this.last = layer('final_conv');
  }

  hear(frame: Float32Array): number {
    const {sound} = this, end = CONTEXT + FRAME;
    sound.set(frame, CONTEXT);
    for (let i = 0; i < CONTEXT; i++) sound[end + i] = sound[end - 2 - i]!;
    let columns = this.spectrum();
    sound.copyWithin(0, FRAME, end);
    for (const layer of this.layers) columns = convolve(columns, layer);
    return this.remember(columns.data);
  }

  reset() { for (const memory of [this.sound, this.hidden, this.cell]) memory.fill(0); }

  private spectrum(): Columns {
    const size = WINDOW / 2 + 1, data = new Float32Array(size * STEPS);
    for (let step = 0; step < STEPS; step++) for (let k = 0; k < size; k++) {
      let re = 0, im = 0;
      const a = k * WINDOW, b = (k + size) * WINDOW, from = step * HOP;
      for (let i = 0; i < WINDOW; i++) { const v = this.sound[from + i]!; re += v * this.waves[a + i]!; im += v * this.waves[b + i]!; }
      data[step * size + k] = Math.sqrt(re * re + im * im);
    }
    return {data, size, steps: STEPS};
  }

  private remember(input: Float32Array): number {
    const {gates, hidden, cell, fromInput, fromMemory, last} = this;
    for (let g = 0; g < gates.length; g++) {
      let sum = fromInput.bias[g]! + fromMemory.bias[g]!;
      const row = g * CELLS;
      for (let i = 0; i < CELLS; i++) sum += fromInput.weight[row + i]! * input[i]! + fromMemory.weight[row + i]! * hidden[i]!;
      gates[g] = sum;
    }
    let out = last.bias[0]!;
    for (let c = 0; c < CELLS; c++) {
      cell[c] = sigmoid(gates[CELLS + c]!) * cell[c]! + sigmoid(gates[c]!) * Math.tanh(gates[2 * CELLS + c]!);
      hidden[c] = sigmoid(gates[3 * CELLS + c]!) * Math.tanh(cell[c]!);
      if (hidden[c]! > 0) out += last.weight[c]! * hidden[c]!;
    }
    return sigmoid(out);
  }
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Width 3, one column of silence either side, negatives cut to zero. */
function convolve({data, size, steps}: Columns, {weight, bias, stride}: Layer): Columns {
  const outSize = bias.length, outSteps = Math.ceil(steps / stride), out = new Float32Array(outSize * outSteps);
  for (let step = 0; step < outSteps; step++) for (let o = 0; o < outSize; o++) {
    let sum = bias[o]!;
    for (let k = 0; k < 3; k++) {
      const column = step * stride + k - 1;
      if (column < 0 || column >= steps) continue;
      for (let i = 0; i < size; i++) sum += weight[(o * size + i) * 3 + k]! * data[column * size + i]!;
    }
    if (sum > 0) out[step * outSize + o] = sum;
  }
  return {data: out, size: outSize, steps: outSteps};
}
