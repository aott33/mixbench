// Generated drum stems for the snare gate tests (unit and the offline page). Nothing is stored on disk.

export interface DrumSong {
  sampleRate: number;
  seconds: number;
  kick: Float32Array;
  /** Clean snare mic: snare hits plus a little kick bleed (-34 dB). */
  snare: Float32Array;
  /** Kick onsets, s. */
  kickAt: number[];
  /** Snare onsets, s. */
  snareAt: number[];
  /** Kicks with no snare within 80 ms. */
  kickOnlyAt: number[];
}

function lcg(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Kick: a 110 -> 55 Hz sweep with a 90 ms decay and a soft click. Peak `amp`. */
function addKick(d: Float32Array, sr: number, at: number, amp: number, r: () => number): void {
  const i0 = Math.round(at * sr);
  const n = Math.round(0.5 * sr);
  let ph = 0;
  for (let i = 0; i < n && i0 + i < d.length; i++) {
    const t = i / sr;
    const f = 55 + 55 * Math.exp(-t / 0.03);
    ph += (2 * Math.PI * f) / sr;
    const body = Math.sin(ph) * Math.exp(-t / 0.09);
    const click = t < 0.004 ? (r() * 2 - 1) * 0.12 * (1 - t / 0.004) : 0;
    d[i0 + i] = d[i0 + i]! + amp * (body + click);
  }
}

/** Snare: noise with a 70 ms decay over a 190 Hz tone with a 40 ms decay. Peak roughly `amp`. */
function addSnare(d: Float32Array, sr: number, at: number, amp: number, r: () => number): void {
  const i0 = Math.round(at * sr);
  const n = Math.round(0.6 * sr);
  for (let i = 0; i < n && i0 + i < d.length; i++) {
    const t = i / sr;
    const noise = (r() * 2 - 1) * Math.exp(-t / 0.07);
    const tone = Math.sin(2 * Math.PI * 190 * t) * 0.6 * Math.exp(-t / 0.04);
    d[i0 + i] = d[i0 + i]! + amp * 0.7 * (noise + tone);
  }
}

/**
 * A 120 bpm groove: kick on 1 and 3 and on the "and" of 3 (kick-only), snare on 2 and 4, and in every
 * fourth bar a kick under the snare on 4. Snare levels spread over 10 dB, kicks over 4 dB.
 */
export function drumSong(seconds = 40, sampleRate = 48000, seed = 7): DrumSong {
  const r = lcg(seed);
  const n = Math.round(seconds * sampleRate);
  const kick = new Float32Array(n);
  const snare = new Float32Array(n);
  const kickAt: number[] = [];
  const snareAt: number[] = [];
  const beat = 0.5;
  const bars = Math.floor((seconds - 1) / (4 * beat));
  for (let b = 0; b < bars; b++) {
    const t0 = 0.5 + b * 4 * beat;
    const kicks = [t0, t0 + 2 * beat, t0 + 2.5 * beat];
    if (b % 4 === 3) kicks.push(t0 + 3 * beat);
    for (const t of kicks) {
      kickAt.push(t);
      addKick(kick, sampleRate, t, 0.5 * 10 ** ((-4 * r()) / 20), r);
    }
    for (const t of [t0 + beat, t0 + 3 * beat]) {
      snareAt.push(t);
      addSnare(snare, sampleRate, t, 0.5 * 10 ** ((-10 * r()) / 20), r);
    }
  }
  // The snare mic hears a little kick of its own (well under the snare).
  const bleed = 10 ** (-34 / 20);
  for (let i = 0; i < n; i++) snare[i] = snare[i]! + bleed * kick[i]!;
  kickAt.sort((a, b) => a - b);
  const kickOnlyAt = kickAt.filter((k) => !snareAt.some((s) => Math.abs(s - k) <= 0.08));
  return { sampleRate, seconds, kick, snare, kickAt, snareAt, kickOnlyAt };
}

/** Mix `gainDb` of low-passed (2nd-order Butterworth), `delayMs`-late kick into the snare, in JS. */
export function spillMix(song: DrumSong, gainDb: number, lpfHz = 1500, delayMs = 2): Float32Array {
  const sr = song.sampleRate;
  const w0 = (2 * Math.PI * lpfHz) / sr;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 - cosW) / 2 / a0;
  const b1 = (1 - cosW) / a0;
  const a1 = (-2 * cosW) / a0;
  const a2 = (1 - alpha) / a0;
  const g = 10 ** (gainDb / 20);
  const dl = Math.round((delayMs / 1000) * sr);
  const out = Float32Array.from(song.snare);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < song.kick.length; i++) {
    const x = song.kick[i]!;
    const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    if (i + dl < out.length) out[i + dl] = out[i + dl]! + g * y;
  }
  return out;
}
