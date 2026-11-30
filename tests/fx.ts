// Harness for e2e/fx-dsp.spec.ts: renders a channel strip's FX send through the real FxReturn in an OfflineAudioContext.
import { ChannelStrip } from '../src/audio/channel';
import { FxReturn, XFADE_TC } from '../src/audio/fx';
import { loadWorklets } from '../src/audio/worklets/index';
import { sine } from '../src/audio/testsignals';
import { dbToFaderPos } from '../src/audio/dsp/math';
import { defaultChannel, defaultFx, FX_SEND_OFF_DB, type FxState } from '../src/state/model';

declare global {
  interface Window {
    runFxChecks(): Promise<Record<string, number>>;
  }
}

const SR = 48000;
/**
 * The input starts this long into the render: the strip's fader and the return
 * ramp from their build values (10 ms time constant), as they do live.
 */
const LEAD_S = 0.1;
const LEAD = Math.round(SR * LEAD_S);

interface FxRender {
  seconds: number;
  /** Mono input signal fed to the channel (length = seconds * SR or shorter). */
  input: Float32Array<ArrayBuffer>;
  sendDb: number;
  fx?: (fx: FxState) => void;
  /** Called at `at` seconds with the context suspended (mid-render changes). */
  midway?: { at: number; run: (fx: FxReturn) => void };
}

/** Wet output only (the channel's own output is not connected): [L, R]. */
async function renderWet(o: FxRender): Promise<[Float32Array, Float32Array]> {
  const length = Math.round(SR * o.seconds) + LEAD;
  const ctx = new OfflineAudioContext(2, length, SR);
  await loadWorklets(ctx);
  const strip = new ChannelStrip(ctx, { channels: 1, useWorklets: false });
  strip.setTrim(1);
  const ch = defaultChannel(0);
  ch.source = 'sine';
  ch.fader = 0.75; // 0 dB
  ch.fxSendDb = o.sendDb;
  strip.apply(ch, true);

  const fx = new FxReturn(ctx, { useWorklets: true });
  const st = defaultFx();
  o.fx?.(st);
  fx.apply(st, true);
  strip.fxSend.connect(fx.input);
  fx.output.connect(ctx.destination);

  const buffer = new AudioBuffer({ length: o.input.length, numberOfChannels: 1, sampleRate: SR });
  buffer.copyToChannel(o.input, 0);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  src.connect(strip.input);
  src.start(LEAD_S);
  if (o.midway) {
    const m = o.midway;
    void ctx.suspend(m.at + LEAD_S).then(() => {
      m.run(fx);
      void ctx.resume();
    });
  }
  const out = await ctx.startRendering();
  // Drop the lead so index 0 is where the input starts.
  return [out.getChannelData(0).slice(LEAD), out.getChannelData(1).slice(LEAD)];
}

function rmsDb(d: Float32Array, from: number, to: number): number {
  let ss = 0;
  const a = Math.max(0, Math.floor(from));
  const b = Math.min(d.length, Math.floor(to));
  for (let i = a; i < b; i++) ss += d[i]! * d[i]!;
  return 10 * Math.log10(ss / Math.max(1, b - a) + 1e-30);
}

function energyDb(d: Float32Array): number {
  let ss = 0;
  for (let i = 0; i < d.length; i++) ss += d[i]! * d[i]!;
  return 10 * Math.log10(ss + 1e-30);
}

/** Deterministic white noise burst, then silence. */
function noiseBurst(total: number, burst: number, amp: number): Float32Array<ArrayBuffer> {
  const d = new Float32Array(total);
  let s = 12345;
  for (let i = 0; i < burst; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    d[i] = ((s / 4294967296) * 2 - 1) * amp;
  }
  return d;
}

/**
 * RT60 from an impulse response by Schroeder backward integration: the slope of
 * the energy decay curve between -5 and -25 dB (T20), extrapolated to 60 dB.
 */
export function rt60FromIr(ir: Float32Array, sr: number): number {
  const n = ir.length;
  const edc = new Float64Array(n);
  let acc = 0;
  for (let i = n - 1; i >= 0; i--) {
    acc += ir[i]! * ir[i]!;
    edc[i] = acc;
  }
  const total = edc[0]!;
  let i5 = -1;
  let i25 = -1;
  for (let i = 0; i < n; i++) {
    const db = 10 * Math.log10(edc[i]! / total + 1e-30);
    if (i5 < 0 && db <= -5) i5 = i;
    if (db <= -25) {
      i25 = i;
      break;
    }
  }
  if (i5 < 0 || i25 <= i5) return NaN;
  // Least-squares line through the EDC (dB) between the two points.
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let m = 0;
  for (let i = i5; i <= i25; i++) {
    const x = i / sr;
    const y = 10 * Math.log10(edc[i]! / total + 1e-30);
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    m++;
  }
  const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx); // dB per second, negative
  return -60 / slope;
}

/** First sample index whose magnitude passes `thresh`. */
function onset(d: Float32Array, thresh: number): number {
  for (let i = 0; i < d.length; i++) if (Math.abs(d[i]!) > thresh) return i;
  return -1;
}

function maxStep(d: Float32Array, from: number, to: number): number {
  let m = 0;
  for (let i = Math.max(1, from); i < Math.min(d.length, to); i++) m = Math.max(m, Math.abs(d[i]! - d[i - 1]!));
  return m;
}

export async function runFxChecks(): Promise<Record<string, number>> {
  const r: Record<string, number> = {};
  const wide = (fx: FxState): void => {
    fx.reverb.hpfHz = 20;
    fx.reverb.lpfHz = 20000;
  };

  // 1. A 0.2 s noise burst at -20 dBFS: with the send at 0 dB the return carries a reverb
  // tail after the burst; at -inf nothing comes back; with the return muted nothing either.
  const burst = noiseBurst(SR * 2, Math.round(SR * 0.2), 0.1);
  const tailFrom = SR * 0.4; // well after the burst ended (pre-delay 20 ms)
  const tailTo = SR * 1.0;
  const on = await renderWet({ seconds: 2, input: burst, sendDb: 0 });
  r.sendOnTailDb = rmsDb(on[0], tailFrom, tailTo);
  r.sendOnEnergyDb = energyDb(on[0]);
  r.inputEnergyDb = energyDb(burst);
  // With the return filters wide open the wet energy matches the dry (unit-energy impulse).
  const onWide = await renderWet({ seconds: 2, input: burst, sendDb: 0, fx: wide });
  r.wideEnergyDeltaDb = energyDb(onWide[0]) - r.inputEnergyDb;
  const off = await renderWet({ seconds: 2, input: burst, sendDb: FX_SEND_OFF_DB });
  r.sendOffEnergyDb = energyDb(off[0]);
  const muted = await renderWet({ seconds: 2, input: burst, sendDb: 0, fx: (fx) => (fx.returnMute = true) });
  r.returnMutedEnergyDb = energyDb(muted[0]);
  const faderDown = await renderWet({ seconds: 2, input: burst, sendDb: 0, fx: (fx) => (fx.returnFader = 0) });
  r.returnFaderDownEnergyDb = energyDb(faderDown[0]);
  // Send at -10 dB: the return is 10 dB lower; the return fader at -6 dB likewise.
  const send10 = await renderWet({ seconds: 2, input: burst, sendDb: -10 });
  r.send10DeltaDb = energyDb(send10[0]) - r.sendOnEnergyDb;
  const ret6 = await renderWet({ seconds: 2, input: burst, sendDb: 0, fx: (fx) => (fx.returnFader = dbToFaderPos(-6)) });
  r.return6DeltaDb = energyDb(ret6[0]) - r.sendOnEnergyDb;
  // Left and right differ (decorrelated stereo tail).
  let lr = 0;
  let ll = 0;
  let rr = 0;
  for (let i = tailFrom; i < tailTo; i++) {
    lr += on[0][i]! * on[1][i]!;
    ll += on[0][i]! * on[0][i]!;
    rr += on[1][i]! * on[1][i]!;
  }
  r.stereoCorrelation = lr / Math.sqrt(ll * rr + 1e-30);

  // 2. Decay: impulse in, Schroeder T20 on the wet output (filters wide open).
  for (const decay of [1, 1.8, 3]) {
    const imp = new Float32Array(Math.round(SR * (decay * 1.3 + 0.3)));
    imp[0] = 1;
    const ir = await renderWet({ seconds: imp.length / SR, input: imp, sendDb: 0, fx: (fx) => {
      wide(fx);
      fx.reverb.decayS = decay;
    } });
    r[`rt60_${decay}`] = rt60FromIr(ir[0], SR);
    // Pre-delay: the tail starts 20 ms after the impulse (default).
    if (decay === 1.8) r.onsetMs = (onset(ir[0], 1e-4) / SR) * 1000;
  }
  const pd = new Float32Array(SR);
  pd[0] = 1;
  const pd80 = await renderWet({ seconds: 1, input: pd, sendDb: 0, fx: (fx) => (fx.reverb.preDelayMs = 80) });
  r.onset80Ms = (onset(pd80[0], 1e-4) / SR) * 1000;

  // 3. Return HPF / LPF (12 dB/oct): a steady sine through the reverb with the filter
  // set vs wide open. Same impulse both times, so the ratio is the filter alone.
  const steady = async (hz: number, cfg: (fx: FxState) => void): Promise<number> => {
    const s = sine(SR, hz, 2.5);
    for (let i = 0; i < s.length; i++) s[i] = s[i]! * 0.1;
    const out = await renderWet({ seconds: 2.5, input: s, sendDb: 0, fx: (fx) => {
      wide(fx);
      fx.reverb.decayS = 0.5;
      cfg(fx);
    } });
    return rmsDb(out[0], SR * 1.5, SR * 2.5);
  };
  const open50 = await steady(50, () => undefined);
  const hpf50 = await steady(50, (fx) => (fx.reverb.hpfHz = 200));
  r.hpf200Atten50Db = open50 - hpf50;
  const open1k = await steady(1000, () => undefined);
  const hpf1k = await steady(1000, (fx) => (fx.reverb.hpfHz = 200));
  r.hpf200Change1kDb = hpf1k - open1k;
  const open8k = await steady(8000, () => undefined);
  const lpf8k = await steady(8000, (fx) => (fx.reverb.lpfHz = 2000));
  r.lpf2kAtten8kDb = open8k - lpf8k;
  const lpf500 = await steady(500, (fx) => (fx.reverb.lpfHz = 2000));
  const open500 = await steady(500, () => undefined);
  r.lpf2kChange500Db = lpf500 - open500;

  // 4. Decay change mid-signal crossfades two convolvers: no step beyond the tone's own slope.
  const tone = sine(SR, 440, 3);
  for (let i = 0; i < tone.length; i++) tone[i] = tone[i]! * 0.1;
  let voices = 0;
  const xf = await renderWet({ seconds: 3, input: tone, sendDb: 0, fx: (fx) => (fx.reverb.decayS = 1), midway: { at: 1.5, run: (fx) => {
    fx.crossfadeTo(2.5);
    voices = fx.voiceCount;
  } } });
  const at = SR * 1.5;
  const before = maxStep(xf[0], at - SR * 0.5, at);
  const after = maxStep(xf[0], at + SR * 0.6, at + SR * 1.2);
  const during = maxStep(xf[0], at, at + Math.round(SR * XFADE_TC * 8));
  r.xfadeStepRatio = during / Math.max(before, after);
  r.xfadeVoices = voices;
  return r;
}

window.runFxChecks = runFxChecks;
const btn = document.getElementById('run');
const out = document.getElementById('out');
btn?.addEventListener('click', () => {
  void runFxChecks().then((res) => {
    if (out) out.textContent = JSON.stringify(res, null, 2);
  });
});
