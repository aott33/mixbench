// AudioWorklet entry: compressor. Bundled by Vite via `?worker&url`; see ./index.ts.
/// <reference path="./worklet-globals.d.ts" />
import { CompressorKernel, type CompParams } from '../dsp/compressor';
import { MIN_DB } from '../dsp/math';
import { COMP_PROCESSOR, type CompMeterMessage, type CompParamsMessage } from '../types';

export interface DynamicsProcessorOptions {
  channels?: 1 | 2;
}

/**
 * Meter messages per second. A tap that has read nothing but silence for QUIET_POSTS
 * messages stops posting until signal returns: the main thread then handles no
 * messages for empty slots or a stopped transport. The hold on the main thread
 * is 1.5 s, so 2 s of silent messages let it run out first.
 */
const METER_HZ = 20;
const QUIET_POSTS = 2 * METER_HZ;

class CompressorProcessor extends AudioWorkletProcessor {
  private readonly kernel: CompressorKernel;
  private readonly meterInterval: number;
  private framesSinceMeter = 0;
  private readonly msg: CompMeterMessage = { type: 'meter', inDb: MIN_DB, grDb: 0 };
  private peakInDb = MIN_DB;
  private minGrDb = 0;
  private quietPosts = 0;

  constructor(options?: AudioWorkletNodeOptions) {
    super(options);
    // processorOptions is typed `any` in lib.dom; narrow it to our shape.
    const po = (options?.processorOptions ?? {}) as DynamicsProcessorOptions;
    const channels: 1 | 2 = po.channels === 1 ? 1 : 2;
    this.kernel = new CompressorKernel(sampleRate, channels);
    this.meterInterval = Math.max(128, Math.round(sampleRate / METER_HZ));
    this.port.onmessage = (ev: MessageEvent<CompParamsMessage>) => {
      const data = ev.data;
      if (data && data.type === 'params') this.kernel.setParams(data.params as CompParams);
    };
  }

  override process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !output) return true;
    const n = output[0]?.length ?? 0;
    if (input.length === 0 || n === 0) {
      // Nothing connected: output stays silent (buffers are zero-filled by the engine).
      this.tickMeter(n);
      return true;
    }
    this.kernel.process(input, output, n);
    const det = this.kernel.detectorDb;
    if (det > this.peakInDb) this.peakInDb = det;
    const gr = this.kernel.grDb;
    if (gr < this.minGrDb) this.minGrDb = gr;
    this.tickMeter(n);
    return true;
  }

  private tickMeter(n: number): void {
    this.framesSinceMeter += n;
    if (this.framesSinceMeter < this.meterInterval) return;
    this.framesSinceMeter = 0;
    this.msg.inDb = this.peakInDb;
    this.msg.grDb = this.minGrDb;
    this.quietPosts = this.peakInDb <= MIN_DB && this.minGrDb === 0 ? this.quietPosts + 1 : 0;
    if (this.quietPosts <= QUIET_POSTS) this.port.postMessage(this.msg);
    this.peakInDb = MIN_DB;
    this.minGrDb = 0;
  }
}

registerProcessor(COMP_PROCESSOR, CompressorProcessor);
