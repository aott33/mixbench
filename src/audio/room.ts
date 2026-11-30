// Room simulation after Main LR: peaking bands plus an optional short generated reverb. Main meter and PAFL stay out of it.
import type { RoomPreset } from '../scenarios/types';
import { RAMP_TC } from './channel';

export const ROOM_BANDS = 3;
export const ROOM_IR_SECONDS = 0.45;
/** Where unused bands park (gain 0, so they are flat anyway). */
const PARK_HZ = 1000;

/** Deterministic stereo impulse: decaying noise, ~0.45 s. Generated at runtime, never shipped. */
export function roomImpulse(ctx: BaseAudioContext, seconds = ROOM_IR_SECONDS): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.round(sr * seconds));
  const buf = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: sr });
  let seed = 0x9e3779b9;
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const noise = seed / 2 ** 31 - 1;
      // -60 dB at the end of the impulse.
      d[i] = noise * Math.exp((-6.9 * i) / n);
    }
  }
  return buf;
}

export class RoomSim {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly bands: BiquadFilterNode[];
  private readonly ctx: BaseAudioContext;
  private convolver: ConvolverNode | null = null;
  private wet: GainNode | null = null;
  private _active = false;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    const stereo = { channelCount: 2, channelCountMode: 'explicit' as const };
    this.input = new GainNode(ctx, { gain: 1, ...stereo });
    this.output = new GainNode(ctx, { gain: 1, ...stereo });
    this.bands = Array.from(
      { length: ROOM_BANDS },
      () => new BiquadFilterNode(ctx, { type: 'peaking', frequency: PARK_HZ, Q: 1, gain: 0 }),
    );
    let n: AudioNode = this.input;
    for (const b of this.bands) n = n.connect(b);
    n.connect(this.output);
  }

  get active(): boolean {
    return this._active;
  }

  /** Apply a preset (null = bypass: all band gains and wet ramp to 0). */
  apply(preset: RoomPreset | null): void {
    const t = this.ctx.currentTime;
    for (let i = 0; i < ROOM_BANDS; i++) {
      const b = preset?.bands[i];
      const node = this.bands[i]!;
      if (b) {
        node.frequency.setTargetAtTime(b.freq, t, RAMP_TC);
        node.Q.setTargetAtTime(b.q, t, RAMP_TC);
      }
      node.gain.setTargetAtTime(b ? b.gainDb : 0, t, RAMP_TC);
    }
    const wet = Math.min(1, Math.max(0, preset?.wet ?? 0));
    if (wet > 0 && !this.convolver) {
      // Built on first use so an unused room costs no convolution.
      this.convolver = new ConvolverNode(this.ctx, { buffer: roomImpulse(this.ctx) });
      this.wet = new GainNode(this.ctx, { gain: 0 });
      this.input.connect(this.convolver).connect(this.wet).connect(this.output);
    }
    this.wet?.gain.setTargetAtTime(wet, t, RAMP_TC);
    this._active = !!preset && (wet > 0 || preset.bands.some((b) => b.gainDb !== 0));
  }

  dispose(): void {
    for (const n of [this.input, ...this.bands, this.convolver, this.wet, this.output]) n?.disconnect();
  }
}
