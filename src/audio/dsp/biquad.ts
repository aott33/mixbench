// Minimal 2nd-order IIR (RBJ cookbook) for side-chain filters. Pure, allocation-free.

export type BiquadKind = 'highpass' | 'lowpass';

export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  // Transposed direct form II state.
  private z1 = 0;
  private z2 = 0;
  private bypass = true;

  constructor(private readonly fs: number) {}

  /** Configure as HPF/LPF with Butterworth Q. `freq <= 0` or out of range disables the filter. */
  set(kind: BiquadKind, freq: number, q = Math.SQRT1_2): void {
    if (!(freq > 0) || freq >= this.fs * 0.45) {
      this.setBypass();
      return;
    }
    const w0 = (2 * Math.PI * freq) / this.fs;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * q);
    const a0 = 1 + alpha;
    let b0: number;
    let b1: number;
    let b2: number;
    if (kind === 'highpass') {
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
    } else {
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cosW) / a0;
    this.a2 = (1 - alpha) / a0;
    this.bypass = false;
  }

  setBypass(): void {
    this.bypass = true;
    this.z1 = 0;
    this.z2 = 0;
  }

  get isBypassed(): boolean {
    return this.bypass;
  }

  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  /** Process one sample. */
  tick(x: number): number {
    if (this.bypass) return x;
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}
