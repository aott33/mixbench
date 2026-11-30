// Snare gate scenario: the spill level, the hit map, and an offline run of the real GateKernel over the
// spilled stem with a channel's Preamp, HPF and Gate settings. Pure, main thread (not a worklet).
import type { GateState, HpfState, PreampState } from '../../state/model';
import type { GateHitMap, GateSimResult, Seg } from '../../scenarios/types';
import { gateScHpfHz, gateScLpfHz, hpfFirstOrderHz, preampGain } from '../channel';
import { Biquad } from '../dsp/biquad';
import { GateKernel } from '../dsp/gate';
import { hpfDesign } from '../dsp/hpf';
import { consoleToDbfs } from '../dsp/math';
import { HIT_PEAK_WINDOW_S, analyseHits, percentile, pickGateSection, splitHits, type PcmLike } from './analyse';

/** Median kick-only spill peak sits this far under the 20th-percentile snare hit peak. */
export const SPILL_UNDER_SOFT_DB = 1;
/** And the loud kicks (90th percentile) sit at least this far over the soft snares (10th percentile). */
export const SPILL_LOUD_OVER_DB = 1;
export const SPILL_MIN_DB = -30;
export const SPILL_MAX_DB = -6;
/** Spill level when the analysis finds no hits of one kind. */
export const SPILL_DEFAULT_DB = -12;

/** A hit "opens" the gate when its gain gets within this of fully open... */
export const OPEN_WITHIN_DB = 3;
/** ...within this long after the onset. */
export const OPEN_WITHIN_S = 0.01;
/** Snare tail window after the onset, and the mean gain it must keep. */
export const TAIL_FROM_S = 0.02;
export const TAIL_TO_S = 0.12;
export const TAIL_OK_DB = -3;
/** Audio run before the section so the gate and filters settle. */
export const WARMUP_S = 1;
/** Gain is sampled once per block of this many samples (0.67 ms at 48 kHz). */
const SIM_BLOCK = 32;

/** The channel settings the simulation uses (a ChannelState fits). */
export interface GateSimSettings {
  preamp: PreampState;
  hpf: HpfState;
  gate: GateState;
}

/** The spill as a fault describes it. */
export interface SpillShape {
  lpfHz: number;
  delayMs: number;
  gainDb?: number;
}

/** Peak (dBFS) of the low-passed source from each onset over the hit window (plus the delay). */
export function spillPeaksDb(source: PcmLike, onsets: readonly number[], lpfHz: number, delayMs = 0): number[] {
  const sr = source.sampleRate;
  const nch = Math.min(2, source.numberOfChannels);
  const filtered = new Float32Array(source.length);
  for (let c = 0; c < nch; c++) {
    const d = source.getChannelData(c);
    const bq = new Biquad(sr);
    bq.set('lowpass', lpfHz);
    for (let i = 0; i < source.length; i++) {
      const a = Math.abs(bq.tick(d[i]!));
      if (a > filtered[i]!) filtered[i] = a;
    }
  }
  const win = HIT_PEAK_WINDOW_S + delayMs / 1000;
  return onsets.map((t) => {
    let m = 0;
    for (let i = Math.max(0, Math.round(t * sr)); i < Math.min(source.length, Math.round((t + win) * sr)); i++) m = Math.max(m, filtered[i]!);
    return m > 0 ? 20 * Math.log10(m) : -200;
  });
}

/**
 * Spill gain (dB) so Threshold alone cannot separate the kick from the snare: the median kick-only spill
 * peak lands SPILL_UNDER_SOFT_DB under the 20th-percentile snare peak, raised if needed until the loud
 * kicks (90th percentile) sit SPILL_LOUD_OVER_DB over the soft snares (10th percentile). Clamped -30..-6.
 */
export function autoSpillGainDb(snarePeaksDb: readonly number[], kickSpillPeaksDb: readonly number[]): number {
  if (!snarePeaksDb.length || !kickSpillPeaksDb.length) return SPILL_DEFAULT_DB;
  const byMedian = percentile([...snarePeaksDb], 0.2) - SPILL_UNDER_SOFT_DB - percentile([...kickSpillPeaksDb], 0.5);
  const byLoud = percentile([...snarePeaksDb], 0.1) + SPILL_LOUD_OVER_DB - percentile([...kickSpillPeaksDb], 0.9);
  const g = Math.max(byMedian, byLoud);
  return Math.min(SPILL_MAX_DB, Math.max(SPILL_MIN_DB, Number.isFinite(g) ? g : SPILL_DEFAULT_DB));
}

/** Hit map and spill level from the two clean stems (target = snare, source = kick). */
export function gateHitMap(target: PcmLike, source: PcmLike, spill: SpillShape): GateHitMap {
  const sn = analyseHits(target);
  const kk = analyseHits(source);
  const split = splitHits(sn, kk);
  const spillGainDb =
    spill.gainDb ?? autoSpillGainDb(split.snarePeakDb, spillPeaksDb(source, split.kickOnly, spill.lpfHz, spill.delayMs));
  const section: Seg = pickGateSection(split.snare, split.kickOnly, target.length / target.sampleRate);
  return { snare: split.snare, kickOnly: split.kickOnly, section, spillGainDb };
}

/**
 * Run the spilled stem through the channel's Preamp, HPF and the real GateKernel over the hit map's
 * section, and score it. `inputGain` is the engine's fixed stem trim (linear), applied before the Preamp.
 */
export function simulateGate(pcm: PcmLike, settings: GateSimSettings, hits: GateHitMap, inputGain = 1): GateSimResult {
  const sr = pcm.sampleRate;
  const nch: 1 | 2 = pcm.numberOfChannels >= 2 ? 2 : 1;
  const [secA, secB] = hits.section;
  const s0 = Math.max(0, Math.round((secA - WARMUP_S) * sr));
  const s1 = Math.min(pcm.length, Math.round((secB + TAIL_TO_S) * sr));
  const nBlocks = Math.max(0, Math.ceil((s1 - s0) / SIM_BLOCK));

  const { preamp, hpf, gate } = settings;
  const g = inputGain * preampGain(preamp);
  // The two biquad HPF sections (the first-order stage of the 18 dB/oct design is inside the kernel).
  const design = hpfDesign(hpf.slope);
  const hpfs: Biquad[][] = [];
  for (let c = 0; c < nch; c++) {
    hpfs.push(
      design.biquadQ.map((q) => {
        const b = new Biquad(sr);
        if (hpf.on) b.set('highpass', hpf.freq, q);
        return b;
      }),
    );
  }
  const kernel = new GateKernel(sr, nch);
  kernel.setParams({
    ...gate,
    thresholdDb: consoleToDbfs(gate.thresholdDb),
    scHpfHz: gateScHpfHz(gate),
    scLpfHz: gateScLpfHz(gate),
    hpf1Hz: hpfFirstOrderHz(hpf),
  });
  kernel.reset();

  const src: Float32Array[] = [];
  for (let c = 0; c < nch; c++) src.push(pcm.getChannelData(Math.min(c, pcm.numberOfChannels - 1)));
  const inBlk = Array.from({ length: nch }, () => new Float32Array(SIM_BLOCK));
  const outBlk = Array.from({ length: nch }, () => new Float32Array(SIM_BLOCK));
  /** Gate gain (dB) at the end of each block. */
  const gain = new Float32Array(nBlocks);
  for (let b = 0; b < nBlocks; b++) {
    const a = s0 + b * SIM_BLOCK;
    const n = Math.min(SIM_BLOCK, s1 - a);
    for (let c = 0; c < nch; c++) {
      const d = src[c]!;
      const f = hpfs[c]!;
      const x = inBlk[c]!;
      for (let i = 0; i < n; i++) {
        let v = (d[a + i] ?? 0) * g;
        for (const bq of f) v = bq.tick(v);
        x[i] = v;
      }
    }
    kernel.process(inBlk, outBlk, n);
    gain[b] = kernel.grDb;
  }

  const blockAt = (t: number): number => Math.floor((Math.round(t * sr) - s0) / SIM_BLOCK);
  const maxGain = (a: number, b: number): number => {
    let m = -Infinity;
    for (let k = Math.max(0, blockAt(a)); k <= Math.min(nBlocks - 1, blockAt(b)); k++) m = Math.max(m, gain[k]!);
    return m;
  };
  const meanGain = (a: number, b: number): number => {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, blockAt(a)); k <= Math.min(nBlocks - 1, blockAt(b)); k++) {
      s += gain[k]!;
      c++;
    }
    return c ? s / c : -Infinity;
  };
  const inSection = (t: number): boolean => t >= secA && t < secB;
  const opens = (t: number): boolean => maxGain(t, t + OPEN_WITHIN_S) >= -OPEN_WITHIN_DB;

  const snare = hits.snare.filter(inSection);
  const kick = hits.kickOnly.filter(inSection);
  const share = (ts: number[]): number => (ts.length ? ts.filter(opens).length / ts.length : 0);
  const tails = snare.map((t) => meanGain(t + TAIL_FROM_S, t + TAIL_TO_S));
  const tailDb = tails.length ? percentile(tails, 0.5) : -Infinity;
  return {
    snareOpenShare: share(snare),
    kickOpenShare: share(kick),
    tailDb,
    tailOk: tailDb >= TAIL_OK_DB,
    snareCount: snare.length,
    kickCount: kick.length,
  };
}
