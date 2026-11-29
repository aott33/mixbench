import { describe, expect, it } from 'vitest';
import {
  RTA_BANDS_HZ,
  RtaPeakHold,
  rtaAggregate,
  rtaBandCentre,
  rtaBandEdges,
  rtaBandLabel,
  rtaBinRanges,
  rtaLoudest,
} from '../../src/ui/screen/rta';

const BIN_HZ = 48000 / 8192; // 5.859 Hz
const N_BINS = 4096;

/** Spectrum with one bin at `db` and the rest at the floor. */
function singleBin(freq: number, db: number): Float32Array {
  const bins = new Float32Array(N_BINS).fill(-120);
  bins[Math.round(freq / BIN_HZ)] = db;
  return bins;
}

describe('RTA 1/3-octave bands', () => {
  it('runs 25 Hz to 16 kHz with 1 kHz in the middle', () => {
    expect(RTA_BANDS_HZ).toHaveLength(29);
    expect(RTA_BANDS_HZ[0]).toBe(25);
    expect(RTA_BANDS_HZ[28]).toBe(16000);
    expect(rtaBandCentre(16)).toBe(1000);
    expect(rtaBandCentre(13)).toBeCloseTo(500, 0);
    expect(rtaBandCentre(0)).toBeCloseTo(24.8, 1);
  });

  it('band edges are a sixth of an octave either side and tile the axis', () => {
    for (let i = 0; i < 28; i++) {
      const [, hi] = rtaBandEdges(i);
      const [lo] = rtaBandEdges(i + 1);
      expect(hi).toBeCloseTo(lo, 6);
    }
    const [lo, hi] = rtaBandEdges(16);
    expect(lo).toBeCloseTo(891, 0);
    expect(hi).toBeCloseTo(1122, 0);
  });

  it('labels', () => {
    expect(rtaBandLabel(25)).toBe('25');
    expect(rtaBandLabel(31.5)).toBe('31.5');
    expect(rtaBandLabel(1000)).toBe('1k');
    expect(rtaBandLabel(1250)).toBe('1.25k');
    expect(rtaBandLabel(16000)).toBe('16k');
  });

  it('every band gets at least one bin, even below the bin width at the bottom', () => {
    const ranges = rtaBinRanges(BIN_HZ, N_BINS);
    expect(ranges).toHaveLength(29);
    for (const r of ranges) expect(r.to).toBeGreaterThan(r.from);
    // 16 kHz band: 14.25 .. 17.96 kHz -> about 630 bins
    const top = ranges[28]!;
    expect(top.to - top.from).toBeGreaterThan(600);
    // Coarse bins (e.g. a 2048 FFT at 48 kHz = 23 Hz/bin): low bands borrow the nearest bin.
    const coarse = rtaBinRanges(48000 / 2048, 1024);
    expect(coarse[0]!.to - coarse[0]!.from).toBe(1);
    expect(coarse[0]!.from).toBe(1); // 24.8 Hz / 23.4 Hz
  });

  it('a 1 kHz sine lands in the 1 kHz band and nowhere else', () => {
    const ranges = rtaBinRanges(BIN_HZ, N_BINS);
    const out = new Float32Array(29);
    rtaAggregate(singleBin(1000, -20), ranges, out);
    expect(rtaLoudest(out)).toBe(16);
    expect(out[16]).toBeCloseTo(-20, 5);
    for (let i = 0; i < 29; i++) if (i !== 16) expect(out[i]).toBe(-120);
    // Edge of the band: 1.1 kHz is still "1k", 1.15 kHz is "1.25k".
    rtaAggregate(singleBin(1100, -20), ranges, out);
    expect(rtaLoudest(out)).toBe(16);
    rtaAggregate(singleBin(1150, -20), ranges, out);
    expect(rtaLoudest(out)).toBe(17);
  });

  it('sums power across the bins of a band and applies the calibration offset', () => {
    const ranges = rtaBinRanges(BIN_HZ, N_BINS);
    const bins = new Float32Array(N_BINS).fill(-120);
    const r = ranges[16]!;
    for (let i = r.from; i < r.to; i++) bins[i] = -30;
    const out = new Float32Array(29);
    rtaAggregate(bins, ranges, out, 6);
    const expected = -30 + 10 * Math.log10(r.to - r.from) + 6;
    expect(out[16]).toBeCloseTo(expected, 4);
  });

  it('white noise (flat bins) rises 1 dB per band like a real RTA; silence stays at the floor', () => {
    const ranges = rtaBinRanges(BIN_HZ, N_BINS);
    const bins = new Float32Array(N_BINS).fill(-60);
    const out = new Float32Array(29);
    rtaAggregate(bins, ranges, out);
    // 3 dB per octave = 1 dB per third-octave band, once bands span several bins.
    expect(out[28]! - out[25]!).toBeCloseTo(3, 0);
    rtaAggregate(new Float32Array(N_BINS).fill(-120), ranges, out);
    expect(rtaLoudest(out)).toBe(-1);
    expect(out[10]).toBe(-120);
  });

  it('ignores non-finite bins', () => {
    const ranges = rtaBinRanges(BIN_HZ, N_BINS);
    const bins = new Float32Array(N_BINS).fill(-Infinity);
    const out = new Float32Array(29);
    rtaAggregate(bins, ranges, out);
    expect(out.every((v) => v === -120)).toBe(true);
  });
});

describe('RTA peak hold', () => {
  it('holds a peak, then falls back to the live level in about a second', () => {
    const ph = new RtaPeakHold(2, 700, 40);
    ph.update([-20, -50], 0);
    expect(ph.hold[0]).toBe(-20);
    ph.update([-40, -50], 500); // within the hold time
    expect(ph.hold[0]).toBe(-20);
    ph.update([-40, -50], 700); // hold expires, no time has passed since expiry
    expect(ph.hold[0]).toBe(-20);
    ph.update([-40, -50], 950); // 250 ms at 40 dB/s = -10 dB
    expect(ph.hold[0]).toBeCloseTo(-30, 5);
    ph.update([-40, -50], 1700);
    expect(ph.hold[0]).toBe(-40); // never below the live level
    // A louder level retakes the hold immediately.
    ph.update([-10, -50], 1800);
    expect(ph.hold[0]).toBe(-10);
    expect(ph.hold[1]).toBe(-50);
  });

  it('reset clears to the floor', () => {
    const ph = new RtaPeakHold(3);
    ph.update([0, 0, 0], 10);
    ph.reset();
    expect(Array.from(ph.hold)).toEqual([-120, -120, -120]);
  });
});
