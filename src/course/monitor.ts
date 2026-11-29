// Rolling meter history for the course checks: input peaks per channel, sampled
// about 10 times a second, the last 15 s kept, in console units (0 = -18 dBFS).
import type { MeterSnapshot } from '../audio/types';
import { PK_DBFS, toMeter } from '../ui/meterscale';
import { MIN_DB } from '../audio/dsp/math';

export const MONITOR_HZ = 10;
export const MONITOR_SECONDS = 15;
/** Pk lamp threshold in console units (+15). */
export const PK_METER = toMeter(PK_DBFS);

/** What a lesson check may ask about recent levels. */
export interface MeterHistory {
  /** Highest input peak on `ch` over the last `seconds` s while playing, console units; -Infinity with no samples. */
  maxPeak(ch: number, seconds: number): number;
  /** True when `ch` reached the Pk threshold in the window while playing. */
  hitPk(ch: number, seconds: number): boolean;
  /** Seconds the playing samples in the window cover (0 with none). */
  span(seconds: number): number;
}

export class MeterMonitor implements MeterHistory {
  private readonly cap: number;
  private readonly peaks: Float32Array[];
  private readonly times: Float64Array;
  private readonly playing: Uint8Array;
  private head = 0;
  private count = 0;
  private lastAt = -Infinity;
  private readonly interval: number;

  constructor(
    private readonly numChannels: number,
    opts: { hz?: number; seconds?: number } = {},
  ) {
    const hz = opts.hz ?? MONITOR_HZ;
    this.interval = 1 / hz;
    this.cap = Math.ceil((opts.seconds ?? MONITOR_SECONDS) * hz) + 2;
    this.peaks = Array.from({ length: numChannels }, () => new Float32Array(this.cap).fill(-Infinity));
    this.times = new Float64Array(this.cap);
    this.playing = new Uint8Array(this.cap);
  }

  /** Record one sample. Returns false when called sooner than the sample interval. */
  sample(nowSec: number, meters: MeterSnapshot, playing: boolean): boolean {
    if (nowSec - this.lastAt < this.interval * 0.9) return false;
    this.lastAt = nowSec;
    const i = this.head;
    this.times[i] = nowSec;
    this.playing[i] = playing ? 1 : 0;
    for (let ch = 0; ch < this.numChannels; ch++) {
      const m = meters.channels[ch];
      // The 1.5 s hold catches peaks that fall between two samples.
      const db = m ? Math.max(m.inPeakDb, m.inHoldDb) : -Infinity;
      this.peaks[ch]![i] = Number.isFinite(db) && db > MIN_DB ? toMeter(db) : -Infinity; // MIN_DB is the engine's silence
    }
    this.head = (i + 1) % this.cap;
    if (this.count < this.cap) this.count++;
    return true;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.lastAt = -Infinity;
    for (const p of this.peaks) p.fill(-Infinity);
  }

  /** Visit the samples in the window (newest first). */
  private each(seconds: number, fn: (i: number) => void): void {
    if (this.count === 0) return;
    const newest = (this.head - 1 + this.cap) % this.cap;
    const cutoff = this.times[newest]! - seconds;
    for (let k = 0; k < this.count; k++) {
      const i = (newest - k + this.cap) % this.cap;
      if (this.times[i]! < cutoff) break;
      fn(i);
    }
  }

  maxPeak(ch: number, seconds: number): number {
    const row = this.peaks[ch];
    if (!row) return -Infinity;
    let m = -Infinity;
    this.each(seconds, (i) => {
      if (this.playing[i] && row[i]! > m) m = row[i]!;
    });
    return m;
  }

  hitPk(ch: number, seconds: number): boolean {
    return this.maxPeak(ch, seconds) >= PK_METER;
  }

  span(seconds: number): number {
    let newest = -Infinity;
    let oldest = Infinity;
    let n = 0;
    this.each(seconds, (i) => {
      if (!this.playing[i]) return;
      n++;
      const t = this.times[i]!;
      if (t > newest) newest = t;
      if (t < oldest) oldest = t;
    });
    if (n === 0) return 0;
    return newest - oldest + this.interval;
  }
}
