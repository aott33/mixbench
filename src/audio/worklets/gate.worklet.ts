// AudioWorklet entry: gate. Bundled by Vite via `?worker&url`; see ./index.ts.
/// <reference path="./worklet-globals.d.ts" />
import { GateKernel, type GateParams } from '../dsp/gate';
import { GATE_PROCESSOR, type GateMeterMessage, type GateParamsMessage } from '../types';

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

class GateProcessor extends AudioWorkletProcessor {
  private readonly kernel: GateKernel;
  private readonly meterInterval: number;
  private framesSinceMeter = 0;
  private readonly msg: GateMeterMessage = { type: 'meter', open: true, grDb: 0 };
  private minGrDb = 0;
  private quietPosts = 0;
  private lastOpen = true;

  constructor(options?: AudioWorkletNodeOptions) {
    super(options);
    // processorOptions is typed `any` in lib.dom; narrow it to our shape.
    const po = (options?.processorOptions ?? {}) as DynamicsProcessorOptions;
    const channels: 1 | 2 = po.channels === 1 ? 1 : 2;
    this.kernel = new GateKernel(sampleRate, channels);
    this.meterInterval = Math.max(128, Math.round(sampleRate / METER_HZ));
    this.port.onmessage = (ev: MessageEvent<GateParamsMessage>) => {
      const data = ev.data;
      if (data && data.type === 'params') this.kernel.setParams(data.params as GateParams);
    };
  }

  override process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !output) return true;
    const n = output[0]?.length ?? 0;
    if (input.length === 0 || n === 0) {
      this.tickMeter(n);
      return true;
    }
    this.kernel.process(input, output, n);
    const gr = this.kernel.grDb;
    if (gr < this.minGrDb) this.minGrDb = gr;
    this.tickMeter(n);
    return true;
  }

  private tickMeter(n: number): void {
    this.framesSinceMeter += n;
    if (this.framesSinceMeter < this.meterInterval) return;
    this.framesSinceMeter = 0;
    this.msg.open = this.kernel.open;
    this.msg.grDb = this.minGrDb;
    const quiet = this.msg.open === this.lastOpen && this.minGrDb === 0;
    this.lastOpen = this.msg.open;
    this.quietPosts = quiet ? this.quietPosts + 1 : 0;
    if (this.quietPosts <= QUIET_POSTS) this.port.postMessage(this.msg);
    this.minGrDb = 0;
  }
}

registerProcessor(GATE_PROCESSOR, GateProcessor);
