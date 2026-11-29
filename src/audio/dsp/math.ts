// Pure DSP/maths helpers. Safe to import from worklets, UI and tests.

export const MIN_DB = -120;

export function dbToGain(db: number): number {
  if (db <= MIN_DB) return 0;
  return Math.pow(10, db / 20);
}

export function gainToDb(g: number): number {
  if (g <= 0) return -Infinity;
  return 20 * Math.log10(g);
}

// Fader taper knots: [position, dB]. 0 dB at 75%, +10 dB at top, -inf at 0.
const TAPER: ReadonlyArray<readonly [number, number]> = [
  [0.0, -Infinity],
  [0.0625, -60],
  [0.25, -30],
  [0.5, -10],
  [0.75, 0],
  [1.0, 10],
];

export function faderPosToDb(pos: number): number {
  const p = Math.min(1, Math.max(0, pos));
  if (p <= 0) return -Infinity;
  for (let i = 1; i < TAPER.length; i++) {
    const [p1, d1] = TAPER[i]!;
    const [p0, d0] = TAPER[i - 1]!;
    if (p <= p1) {
      if (!Number.isFinite(d0)) {
        // Bottom segment: fade from -90 dB to the first finite knot.
        const t = p / p1;
        return -90 + t * (d1 + 90);
      }
      const t = (p - p0) / (p1 - p0);
      return d0 + t * (d1 - d0);
    }
  }
  return 10;
}

export function dbToFaderPos(db: number): number {
  if (!Number.isFinite(db) || db <= -90) return 0;
  if (db >= 10) return 1;
  const first = TAPER[1]!;
  if (db <= first[1]) return ((db + 90) / (first[1] + 90)) * first[0];
  for (let i = 2; i < TAPER.length; i++) {
    const [p1, d1] = TAPER[i]!;
    const [p0, d0] = TAPER[i - 1]!;
    if (db <= d1) return p0 + ((db - d0) / (d1 - d0)) * (p1 - p0);
  }
  return 1;
}

export function faderPosToGain(pos: number): number {
  const db = faderPosToDb(pos);
  return Number.isFinite(db) ? dbToGain(db) : 0;
}

/**
 * Static gain computer (dB domain). Returns output level y for input level x.
 * T threshold, R ratio (>=100 treated as infinity), W knee width (0 = hard).
 */
export function gainComputer(x: number, T: number, R: number, W: number): number {
  const invR = R >= 100 ? 0 : 1 / R;
  if (W > 0 && Math.abs(x - T) <= W / 2) {
    const d = x - T + W / 2;
    return x + ((invR - 1) * d * d) / (2 * W);
  }
  if (x < T) return x;
  return T + (x - T) * invR;
}

/** One-pole smoothing coefficient for a time constant in ms at sample rate fs. */
export function onePoleCoeff(timeMs: number, fs: number): number {
  const t = Math.max(timeMs, 0.001) / 1000;
  return Math.exp(-1 / (t * fs));
}

/** Map 0..1 to a log range, and back. Used for freq knobs. */
export function logScale(t: number, min: number, max: number): number {
  return min * Math.pow(max / min, Math.min(1, Math.max(0, t)));
}
export function invLogScale(v: number, min: number, max: number): number {
  return Math.log(v / min) / Math.log(max / min);
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---- Console level scale -----------------------------------------------------

/**
 * dBFS of "0" on the console's meters and dynamics thresholds (0 dBu-style).
 * +18 on that scale is full scale. Mirrors METER_REF_DBFS in ui/meterscale.ts;
 * a unit test keeps the two in step.
 */
export const CONSOLE_ZERO_DBFS = -18;

/** Console units (meter / threshold dB) -> dBFS. */
export function consoleToDbfs(db: number): number {
  return db + CONSOLE_ZERO_DBFS;
}
/** dBFS -> console units. */
export function dbfsToConsole(dbfs: number): number {
  return dbfs - CONSOLE_ZERO_DBFS;
}

// ---- PEQ width <-> Q -----------------------------------------------------------

/** Bell width in octaves -> Q: Q = sqrt(2^N) / (2^N - 1). */
export function octavesToQ(n: number): number {
  const a = Math.pow(2, Math.max(n, 1e-6));
  return Math.sqrt(a) / (a - 1);
}
/** Inverse of octavesToQ (closed form from the quadratic in 2^N). */
export function qToOctaves(q: number): number {
  const q2 = Math.max(q, 1e-6) ** 2;
  const a = (2 * q2 + 1 + Math.sqrt(4 * q2 + 1)) / (2 * q2);
  return Math.log2(a);
}
/** Console width range: 1.5 oct (widest) .. 1/9 oct (narrowest). */
export const WIDTH_OCT_MAX = 1.5;
export const WIDTH_OCT_MIN = 1 / 9;
export const BAND_Q_MIN = octavesToQ(WIDTH_OCT_MAX); // ~0.92
export const BAND_Q_MAX = octavesToQ(WIDTH_OCT_MIN); // ~12.97
