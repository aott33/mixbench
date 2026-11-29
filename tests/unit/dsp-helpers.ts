// Shared helpers for kernel tests. Not a test file.
export const FS = 48000;
export const BLOCK = 128;

export function sine(freq: number, peak: number, seconds: number, fs = FS, phase = 0): Float32Array {
  const n = Math.round(seconds * fs);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = peak * Math.sin(phase + (2 * Math.PI * freq * i) / fs);
  return out;
}

export function concat(...parts: Float32Array[]): Float32Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Float32Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface BlockProcessor {
  process(inputs: Float32Array[], outputs: Float32Array[], n: number): void;
}

/**
 * Run `signal` (same data on every channel) through a kernel block by block.
 * `onBlock(endSample)` is called after each block so tests can sample internal state over time.
 * Returns the processed output channels.
 */
export function runBlocks(
  k: BlockProcessor,
  signal: Float32Array,
  channels: 1 | 2,
  onBlock?: (endSample: number) => void,
  block = BLOCK,
): Float32Array[] {
  const outs: Float32Array[] = [];
  for (let c = 0; c < channels; c++) outs.push(new Float32Array(signal.length));
  const inBlk: Float32Array[] = [];
  const outBlk: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    inBlk.push(new Float32Array(block));
    outBlk.push(new Float32Array(block));
  }
  for (let start = 0; start < signal.length; start += block) {
    const n = Math.min(block, signal.length - start);
    for (let c = 0; c < channels; c++) {
      inBlk[c]!.set(signal.subarray(start, start + n));
      outBlk[c]!.fill(0);
    }
    k.process(inBlk, outBlk, n);
    for (let c = 0; c < channels; c++) outs[c]!.set(outBlk[c]!.subarray(0, n), start);
    onBlock?.(start + n);
  }
  return outs;
}

export function peakDb(x: Float32Array, from = 0, to = x.length): number {
  let pk = 0;
  for (let i = from; i < to; i++) {
    const a = Math.abs(x[i]!);
    if (a > pk) pk = a;
  }
  return pk > 0 ? 20 * Math.log10(pk) : -Infinity;
}

export function rmsDb(x: Float32Array, from = 0, to = x.length): number {
  let ss = 0;
  for (let i = from; i < to; i++) ss += x[i]! * x[i]!;
  const ms = ss / Math.max(1, to - from);
  return ms > 0 ? 10 * Math.log10(ms) : -Infinity;
}
