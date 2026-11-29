// Loads the three AudioWorklet modules into a context. Vite bundles each `?worker&url` entry
// (including its ../dsp imports) into a standalone module and gives us its URL.
import compressorUrl from './compressor.worklet.ts?worker&url';
import gateUrl from './gate.worklet.ts?worker&url';
import meterUrl from './meter.worklet.ts?worker&url';

export { COMP_PROCESSOR, GATE_PROCESSOR, METER_PROCESSOR } from '../types';

/** processorOptions accepted by all three processors. */
export interface WorkletProcessorOptions {
  channels: 1 | 2;
}

const loaded = new WeakSet<BaseAudioContext>();

/** Add all worklet modules to `ctx`. Safe to call more than once per context. */
export async function loadWorklets(ctx: BaseAudioContext): Promise<void> {
  if (loaded.has(ctx)) return;
  await Promise.all([
    ctx.audioWorklet.addModule(compressorUrl),
    ctx.audioWorklet.addModule(gateUrl),
    ctx.audioWorklet.addModule(meterUrl),
  ]);
  loaded.add(ctx);
}
