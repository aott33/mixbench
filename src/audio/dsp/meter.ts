// Peak/RMS meter kernel. Pure, DOM-free, allocation-free in process()/read().
import { MIN_DB } from './math';

export interface MeterReading {
  peakDb: number[]; // per channel, peak since last read (dBFS)
  rmsDb: number[]; // per channel, RMS over the samples since last read (dBFS)
}

export function createMeterReading(channels: number): MeterReading {
  return {
    peakDb: new Array<number>(channels).fill(MIN_DB),
    rmsDb: new Array<number>(channels).fill(MIN_DB),
  };
}

export class MeterKernel {
  readonly channels: number;
  private readonly peak: Float64Array;
  private readonly sumSq: Float64Array;
  private count = 0;

  constructor(
    readonly sampleRate: number,
    channels: 1 | 2 = 2,
  ) {
    this.channels = channels;
    this.peak = new Float64Array(channels);
    this.sumSq = new Float64Array(channels);
  }

  /**
   * Accumulate `n` frames. If `outputs` is given the input is copied through unchanged
   * (so the node can sit inline as well as on a tap).
   */
  process(inputs: Float32Array[], outputs: Float32Array[] | null, n: number): void {
    const nch = Math.min(this.channels, inputs.length);
    for (let c = 0; c < nch; c++) {
      const inp = inputs[c]!;
      const out = outputs && c < outputs.length ? outputs[c]! : null;
      let pk = this.peak[c]!;
      let ss = this.sumSq[c]!;
      for (let i = 0; i < n; i++) {
        const x = inp[i]!;
        const a = x < 0 ? -x : x;
        if (a > pk) pk = a;
        ss += x * x;
        if (out) out[i] = x;
      }
      this.peak[c] = pk;
      this.sumSq[c] = ss;
    }
    // Pass through any output channels we have no input for (silence) and copy for unmetered extras.
    if (outputs) {
      for (let c = nch; c < outputs.length; c++) {
        const out = outputs[c]!;
        const src = inputs[c];
        if (src) for (let i = 0; i < n; i++) out[i] = src[i]!;
        else out.fill(0, 0, n);
      }
    }
    this.count += n;
  }

  /** Fill `out` with dB values for each channel and reset the accumulators. */
  read(out: MeterReading): void {
    const cnt = this.count;
    for (let c = 0; c < this.channels; c++) {
      const pk = this.peak[c]!;
      out.peakDb[c] = pk > 0 ? Math.max(MIN_DB, 20 * Math.log10(pk)) : MIN_DB;
      const ms = cnt > 0 ? this.sumSq[c]! / cnt : 0;
      out.rmsDb[c] = ms > 0 ? Math.max(MIN_DB, 10 * Math.log10(ms)) : MIN_DB;
      this.peak[c] = 0;
      this.sumSq[c] = 0;
    }
    this.count = 0;
  }
}
