// AudioWorklet entry: peak/RMS meter tap. Bundled by Vite via `?worker&url`; see ./index.ts.
// Passes audio through unchanged so it can be used inline or as a dead-end tap.
/// <reference path="./worklet-globals.d.ts" />
import { MeterKernel, createMeterReading, type MeterReading } from '../dsp/meter';
import { METER_PROCESSOR, type MeterMessage } from '../types';

export interface MeterProcessorOptions {
  channels?: 1 | 2;
}

const METER_HZ = 30;

class MeterProcessor extends AudioWorkletProcessor {
  private readonly kernel: MeterKernel;
  private readonly meterInterval: number;
  private framesSinceMeter = 0;
  private readonly reading: MeterReading;
  private readonly msg: MeterMessage;

  constructor(options?: AudioWorkletNodeOptions) {
    super(options);
    // processorOptions is typed `any` in lib.dom; narrow it to our shape.
    const po = (options?.processorOptions ?? {}) as MeterProcessorOptions;
    const channels: 1 | 2 = po.channels === 1 ? 1 : 2;
    this.kernel = new MeterKernel(sampleRate, channels);
    this.meterInterval = Math.max(128, Math.round(sampleRate / METER_HZ));
    this.reading = createMeterReading(channels);
    // The message shares the reading's arrays; postMessage structured-clones them, so reuse is safe.
    this.msg = { type: 'meter', peakDb: this.reading.peakDb, rmsDb: this.reading.rmsDb };
  }

  override process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0];
    const output = outputs[0] ?? null;
    const n = (output?.[0] ?? input?.[0])?.length ?? 128;
    if (input && input.length > 0) this.kernel.process(input, output, n);
    else this.kernel.process([], null, n); // count silence so RMS reflects it
    this.framesSinceMeter += n;
    if (this.framesSinceMeter >= this.meterInterval) {
      this.framesSinceMeter = 0;
      this.kernel.read(this.reading);
      this.port.postMessage(this.msg);
    }
    return true;
  }
}

registerProcessor(METER_PROCESSOR, MeterProcessor);
