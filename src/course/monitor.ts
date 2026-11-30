// Rolling meter history for the course checks, ~10 Hz, last 15 s by default: input peaks per channel
// (console units), and for practice scenarios the transport position plus per channel post-fader RMS and comp GR.
import type { MeterSnapshot } from '../audio/types';
import type { AppState } from '../state/model';
import type { Seg } from '../scenarios/types';
import { PK_DBFS, toMeter } from '../ui/meterscale';
import { MIN_DB } from '../audio/dsp/math';
import { effectiveMute } from '../state/mutegroups';
import { diffPaths } from '../state/store';

export const MONITOR_HZ = 10;
export const MONITOR_SECONDS = 15;
/** Window for scenario checks on dynamics: long enough to span several phrases and laps. */
export const SCENARIO_MONITOR_SECONDS = 40;
/** Trimmed off each end of a phrase segment: output latency and meter delay offset frames from position. */
export const SEG_TRIM_S = 0.15;

/** Ring indices of chosen samples. Valid until the next sample(), clear() or resize(). */
export type Frames = readonly number[];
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
  /**
   * Playing samples whose transport position falls inside one of `segs` (stem seconds, each trimmed by
   * SEG_TRIM_S at both ends), taken at or after `sinceMs` (the performance.now() clock, see ChangeStamps).
   */
  framesIn(segs: readonly Seg[], sinceMs?: number): Frames;
  /** Seconds the frames cover (count times the sample interval). */
  framesSeconds(frames: Frames): number;
  /** Median comp gain reduction on `ch` over the frames, dB (0 or negative); NaN with no frames. */
  medianGr(ch: number, frames: Frames): number;
  /** Power mean of `ch`'s post-fader RMS over the frames, dBFS; -Infinity when silent or no frames. */
  levelDb(ch: number, frames: Frames): number;
  /**
   * The band: power sum of the post-fader RMS of every other assigned, unmuted channel (as `state` has
   * them now), power-averaged over the frames, dBFS; -Infinity when silent or no frames.
   */
  bandLevelDb(excludeCh: number, frames: Frames, state: Readonly<AppState>): number;
  /** performance.now() ms of the last change to `ch`'s comp, fader or PEQ (-Infinity: none seen). Pass to framesIn. */
  lastChangeMs(ch: number): number;
  /** performance.now() ms of the last change to `ch`'s Preamp, HPF or Gate (-Infinity: none seen). */
  lastInputChangeMs(ch: number): number;
  /** Seconds of playing samples taken at or after `sinceMs` (performance.now() clock), within the kept history. */
  playedSince(sinceMs: number): number;
}

const dbToPow = (db: number): number => (Number.isFinite(db) ? Math.pow(10, db / 10) : 0);
const powToDb = (p: number): number => (p > 0 ? 10 * Math.log10(p) : -Infinity);

export class MeterMonitor implements MeterHistory {
  private cap = 0;
  private peaks: Float32Array[] = [];
  private outRms: Float32Array[] = [];
  private compGr: Float32Array[] = [];
  private times = new Float64Array(0);
  private positions = new Float64Array(0);
  private playing = new Uint8Array(0);
  private head = 0;
  private count = 0;
  private lastAt = -Infinity;
  private readonly interval: number;
  private readonly hz: number;
  private windowS = MONITOR_SECONDS;
  /** Change stamps for lastChangeMs(); the owner feeds it store changes (stamps.observe). */
  readonly stamps: ChangeStamps;

  constructor(
    private readonly numChannels: number,
    opts: { hz?: number; seconds?: number; now?: () => number } = {},
  ) {
    this.stamps = new ChangeStamps(opts.now);
    this.hz = opts.hz ?? MONITOR_HZ;
    this.interval = 1 / this.hz;
    this.resize(opts.seconds ?? MONITOR_SECONDS);
  }

  /** Seconds of history kept. */
  get seconds(): number {
    return this.windowS;
  }

  /** Change how many seconds are kept. Clears the history when the size changes. */
  resize(seconds: number): void {
    const cap = Math.ceil(seconds * this.hz) + 2;
    this.windowS = seconds;
    if (cap === this.cap) return;
    this.cap = cap;
    const row = (fill: number): Float32Array => new Float32Array(cap).fill(fill);
    this.peaks = Array.from({ length: this.numChannels }, () => row(-Infinity));
    this.outRms = Array.from({ length: this.numChannels }, () => row(-Infinity));
    this.compGr = Array.from({ length: this.numChannels }, () => row(0));
    this.times = new Float64Array(cap);
    this.positions = new Float64Array(cap).fill(NaN);
    this.playing = new Uint8Array(cap);
    this.head = 0;
    this.count = 0;
    this.lastAt = -Infinity;
  }

  /**
   * Record one sample. `position` is the transport position in seconds (NaN when unknown: such samples
   * never fall in a segment). Returns false when called sooner than the sample interval.
   */
  sample(nowSec: number, meters: MeterSnapshot, playing: boolean, position = NaN): boolean {
    if (nowSec - this.lastAt < this.interval * 0.9) return false;
    this.lastAt = nowSec;
    const i = this.head;
    this.times[i] = nowSec;
    this.positions[i] = position;
    this.playing[i] = playing ? 1 : 0;
    for (let ch = 0; ch < this.numChannels; ch++) {
      const m = meters.channels[ch];
      // The 1.5 s hold catches peaks that fall between two samples.
      const db = m ? Math.max(m.inPeakDb, m.inHoldDb) : -Infinity;
      this.peaks[ch]![i] = Number.isFinite(db) && db > MIN_DB ? toMeter(db) : -Infinity; // MIN_DB is the engine's silence
      const rms = m?.outRmsDb ?? -Infinity; // undefined until the engine fills it
      this.outRms[ch]![i] = Number.isFinite(rms) && rms > MIN_DB ? rms : -Infinity;
      const gr = m?.compGrDb ?? 0;
      this.compGr[ch]![i] = Number.isFinite(gr) ? Math.min(0, gr) : 0;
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
    for (const p of this.outRms) p.fill(-Infinity);
    for (const p of this.compGr) p.fill(0);
    this.positions.fill(NaN);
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

  // ---- scenario metrics ----

  lastChangeMs(ch: number): number {
    return this.stamps.since(ch);
  }

  lastInputChangeMs(ch: number): number {
    return this.stamps.inputSince(ch);
  }

  playedSince(sinceMs: number): number {
    let n = 0;
    this.each(Infinity, (i) => {
      if (this.playing[i] && this.times[i]! * 1000 >= sinceMs) n++;
    });
    return n * this.interval;
  }

  framesIn(segs: readonly Seg[], sinceMs = -Infinity): Frames {
    const out: number[] = [];
    if (this.count === 0) return out;
    const newest = (this.head - 1 + this.cap) % this.cap;
    for (let k = this.count - 1; k >= 0; k--) {
      const i = (newest - k + this.cap) % this.cap; // oldest first
      if (!this.playing[i] || this.times[i]! * 1000 < sinceMs) continue;
      const pos = this.positions[i]!;
      if (Number.isNaN(pos)) continue;
      for (const [a, b] of segs) {
        if (pos >= a + SEG_TRIM_S && pos <= b - SEG_TRIM_S) {
          out.push(i);
          break;
        }
      }
    }
    return out;
  }

  framesSeconds(frames: Frames): number {
    return frames.length * this.interval;
  }

  medianGr(ch: number, frames: Frames): number {
    const row = this.compGr[ch];
    if (!row || frames.length === 0) return NaN;
    const v = frames.map((i) => row[i]!).sort((a, b) => a - b);
    const mid = v.length >> 1;
    return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
  }

  levelDb(ch: number, frames: Frames): number {
    const row = this.outRms[ch];
    if (!row || frames.length === 0) return -Infinity;
    let p = 0;
    for (const i of frames) p += dbToPow(row[i]!);
    return powToDb(p / frames.length);
  }

  bandLevelDb(excludeCh: number, frames: Frames, state: Readonly<AppState>): number {
    if (frames.length === 0) return -Infinity;
    const mix = state.mix;
    const band = mix.channels.filter((c) => c.id !== excludeCh && c.source !== 'none' && !effectiveMute(mix, c.id, c.mute) && c.id < this.numChannels);
    let p = 0;
    for (const i of frames) for (const c of band) p += dbToPow(this.outRms[c.id]![i]!);
    return powToDb(p / frames.length);
  }
}

/** Default clock for ChangeStamps: the same performance.now() ms the course monitor samples with. */
const perfNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * When each channel's comp, fader or PEQ last changed, so a check counts only frames after the tech's last
 * move (GR from before a settings change must not pass). Feed it every store change.
 */
export class ChangeStamps {
  private readonly at = new Map<number, number>();
  /** Preamp, HPF and Gate: a separate stamp, so the comp/fader/PEQ checks behave as before. */
  private readonly inputAt = new Map<number, number>();

  constructor(private readonly now: () => number = perfNow) {}

  observe(state: Readonly<AppState>, prev: Readonly<AppState>): void {
    if (state.mix === prev.mix) return;
    const a = prev.mix.channels;
    const b = state.mix.channels;
    const n = Math.min(a.length, b.length);
    let t: number | null = null;
    for (let ch = 0; ch < n; ch++) {
      const x = a[ch]!;
      const y = b[ch]!;
      if (x === y) continue;
      if (x.fader !== y.fader || diffPaths(x.comp, y.comp).length > 0 || diffPaths(x.peq, y.peq).length > 0) {
        t ??= this.now();
        this.at.set(ch, t);
      }
      if (diffPaths(x.preamp, y.preamp).length > 0 || diffPaths(x.hpf, y.hpf).length > 0 || diffPaths(x.gate, y.gate).length > 0) {
        t ??= this.now();
        this.inputAt.set(ch, t);
      }
    }
  }

  /** Mark a channel changed now (scenario start): both stamps. */
  touch(ch: number): void {
    const t = this.now();
    this.at.set(ch, t);
    this.inputAt.set(ch, t);
  }

  /** performance.now() ms of the channel's last comp, fader or PEQ change; -Infinity when it never changed. */
  since(ch: number): number {
    return this.at.get(ch) ?? -Infinity;
  }

  /** performance.now() ms of the channel's last Preamp, HPF or Gate change; -Infinity when it never changed. */
  inputSince(ch: number): number {
    return this.inputAt.get(ch) ?? -Infinity;
  }

  clear(): void {
    this.at.clear();
    this.inputAt.clear();
  }
}
