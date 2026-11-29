// Real-time analyser maths for the PEQ page: FFT bins -> 1/3-octave bands
// (25 Hz to 16 kHz, ISO centre frequencies) with power summing, plus a
// peak-hold with a hold time and a fast decay. Pure; no DOM, no audio.

/** Nominal 1/3-octave centres shown on the RTA, lowest first. */
export const RTA_BANDS_HZ: readonly number[] = [
  25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500,
  3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000,
];
export const RTA_BAND_COUNT = RTA_BANDS_HZ.length;

/** Exact (base-2) centre of band i: 1 kHz * 2^(n/3). Nominal labels come from RTA_BANDS_HZ. */
export function rtaBandCentre(i: number): number {
  return 1000 * Math.pow(2, (i - 16) / 3);
}

/** Lower and upper edge of band i: centre * 2^(-1/6) .. centre * 2^(1/6). */
export function rtaBandEdges(i: number): [number, number] {
  const fc = rtaBandCentre(i);
  return [fc * Math.pow(2, -1 / 6), fc * Math.pow(2, 1 / 6)];
}

/** Short tick label for a band: "25", "1k", "1.25k", "16k". */
export function rtaBandLabel(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return (Number.isInteger(k) ? k.toFixed(0) : k.toFixed(k * 10 === Math.round(k * 10) ? 1 : 2)) + 'k';
  }
  return String(hz);
}

/**
 * Which FFT bins feed each band, for a given bin width. Bands narrower than a
 * bin at the bottom of the range borrow the nearest bin so every band has a
 * level. Allocates; call once per bin layout and reuse.
 */
export function rtaBinRanges(binHz: number, nBins: number): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (let b = 0; b < RTA_BAND_COUNT; b++) {
    const [lo, hi] = rtaBandEdges(b);
    let from = Math.ceil(lo / binHz);
    let to = Math.ceil(hi / binHz); // exclusive
    if (to <= from) {
      // No bin centre inside the band: take the bin nearest the band centre.
      from = Math.max(0, Math.round(rtaBandCentre(b) / binHz));
      to = from + 1;
    }
    from = Math.max(0, Math.min(from, nBins));
    to = Math.max(from, Math.min(to, nBins));
    out.push({ from, to });
  }
  return out;
}

/**
 * Sum bin powers into band levels (dB). Bins are dB magnitudes as the
 * AnalyserNode reports them; `calDb` is added to every band so a full-scale
 * sine reads about 0 dBFS. Allocation-free.
 */
export function rtaAggregate(
  binsDb: ArrayLike<number>,
  ranges: ReadonlyArray<{ from: number; to: number }>,
  outDb: Float32Array,
  calDb = 0,
  floorDb = -120,
): void {
  const n = Math.min(ranges.length, outDb.length);
  for (let b = 0; b < n; b++) {
    const r = ranges[b]!;
    let p = 0;
    for (let i = r.from; i < r.to; i++) {
      const db = binsDb[i];
      if (db === undefined || !Number.isFinite(db) || db <= floorDb) continue;
      p += Math.pow(10, db / 10);
    }
    outDb[b] = p > 0 ? Math.max(floorDb, 10 * Math.log10(p) + calDb) : floorDb;
  }
}

/** Index of the loudest band, or -1 when all are at the floor. */
export function rtaLoudest(levels: ArrayLike<number>, floorDb = -120): number {
  let best = -1;
  let bestDb = floorDb;
  for (let i = 0; i < levels.length; i++) {
    const v = levels[i]!;
    if (v > bestDb) {
      bestDb = v;
      best = i;
    }
  }
  return best;
}

/**
 * Per-band peak hold: a new peak is held for `holdMs`, then falls at
 * `decayDbPerSec` until the live level catches it. ~1 s overall at the defaults.
 */
export class RtaPeakHold {
  readonly hold: Float32Array;
  private readonly until: Float64Array;
  private lastNow = NaN;

  constructor(
    n: number,
    private readonly holdMs = 700,
    private readonly decayDbPerSec = 40,
    private readonly floorDb = -120,
  ) {
    this.hold = new Float32Array(n).fill(floorDb);
    this.until = new Float64Array(n);
  }

  update(levels: ArrayLike<number>, nowMs: number): void {
    const prev = Number.isNaN(this.lastNow) ? nowMs : this.lastNow;
    this.lastNow = nowMs;
    for (let i = 0; i < this.hold.length; i++) {
      const v = levels[i] ?? this.floorDb;
      const h = this.hold[i]!;
      const until = this.until[i]!;
      if (v >= h) {
        this.hold[i] = v;
        this.until[i] = nowMs + this.holdMs;
      } else if (nowMs >= until) {
        // Fall only for the time since the hold expired (or since the last update, if later).
        const falling = Math.max(0, nowMs - Math.max(until, prev)) / 1000;
        this.hold[i] = Math.max(v, h - this.decayDbPerSec * falling, this.floorDb);
      }
    }
  }

  reset(): void {
    this.hold.fill(this.floorDb);
    this.until.fill(0);
    this.lastNow = NaN;
  }
}
