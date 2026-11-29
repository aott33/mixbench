// Dev-only harness: renders real ChannelStrip graphs (biquads + worklets) in an
// OfflineAudioContext and reports measured levels. Driven by e2e/offline-dsp.spec.ts.
import { ChannelStrip } from '../src/audio/channel';
import { loadWorklets } from '../src/audio/worklets/index';
import { sine } from '../src/audio/testsignals';
import { dbToGain } from '../src/audio/dsp/math';
import { defaultChannel, type ChannelState } from '../src/state/model';

declare global {
  interface Window {
    runDspChecks(): Promise<Record<string, number>>;
  }
}

const SR = 48000;

/**
 * Worklet params go over a MessagePort; in an OfflineAudioContext Chromium does
 * not yield between render quanta, so a message still in flight when rendering
 * starts is only delivered when the render ends. Give it time to land first.
 * (A real-time context pumps messages every quantum, so the engine needs no such wait.)
 */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 40));

interface RenderOptions {
  freqHz: number;
  inputDb: number;
  seconds: number;
  useWorklets: boolean;
  configure: (ch: ChannelState) => void;
}

/** Peak level (dBFS) of a sine measured from the RMS of the last quarter of the render. */
function tailPeakDb(data: Float32Array): number {
  const start = Math.floor(data.length * 0.75);
  let ss = 0;
  for (let i = start; i < data.length; i++) ss += data[i]! * data[i]!;
  const rms = Math.sqrt(ss / (data.length - start));
  return 20 * Math.log10(rms * Math.SQRT2 + 1e-30);
}

async function render(opts: RenderOptions): Promise<number> {
  const length = Math.round(SR * opts.seconds);
  const ctx = new OfflineAudioContext(1, length, SR);
  if (opts.useWorklets) await loadWorklets(ctx);

  const strip = new ChannelStrip(ctx, { channels: 1, useWorklets: opts.useWorklets });
  // Tap after the post-fader meter, before the panner, so a mono render is not
  // affected by the panner's equal-power -3 dB at centre.
  strip.outMeter.connect(ctx.destination);
  strip.setTrim(1);

  const ch = defaultChannel(0);
  ch.source = 'sine';
  ch.fader = 0.75; // 0 dB
  opts.configure(ch);
  strip.apply(ch, true);
  if (opts.useWorklets) await settle();

  const data = sine(SR, opts.freqHz, opts.seconds);
  const amp = dbToGain(opts.inputDb);
  for (let i = 0; i < data.length; i++) data[i] = data[i]! * amp;
  const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: SR });
  buffer.copyToChannel(data, 0);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  src.connect(strip.input);
  src.start(0);

  const out = await ctx.startRendering();
  return tailPeakDb(out.getChannelData(0));
}

export async function runDspChecks(): Promise<Record<string, number>> {
  const r: Record<string, number> = {};

  // Reference: flat chain, worklets in, everything bypassed. Should be ~0 dB change.
  const flat = await render({
    freqHz: 1000, inputDb: -20, seconds: 1, useWorklets: true,
    configure: () => undefined,
  });
  r.flatChangeDb = flat - -20;

  // (a) HPF 200 Hz, 12 dB/oct: 50 Hz is two octaves below -> ~24 dB down; 1 kHz within 1 dB.
  const hpfOn = (ch: ChannelState) => {
    ch.hpf.on = true;
    ch.hpf.freq = 200;
    ch.hpf.slope = 12;
  };
  const hpf50 = await render({ freqHz: 50, inputDb: -20, seconds: 1, useWorklets: true, configure: hpfOn });
  r.hpfAtten50Db = -20 - hpf50;
  const hpf1k = await render({ freqHz: 1000, inputDb: -20, seconds: 1, useWorklets: true, configure: hpfOn });
  r.hpfChange1kDb = hpf1k - -20;
  // Same without worklets to isolate the biquad path.
  const hpf50Plain = await render({ freqHz: 50, inputDb: -20, seconds: 1, useWorklets: false, configure: hpfOn });
  r.hpfAtten50PlainDb = -20 - hpf50Plain;

  // HPF off must be flat at 50 Hz (bypass parks the cutoffs at ~5 Hz).
  const hpfOff50 = await render({ freqHz: 50, inputDb: -20, seconds: 1, useWorklets: false, configure: () => undefined });
  r.hpfOffChange50Db = hpfOff50 - -20;

  // (a2) HPF slopes at fc = 400 Hz: Butterworth -3 dB at fc, ~24/36/48 dB down at fc/4,
  // passband within 0.5 dB at 10x fc. The 18 dB/oct design needs the worklet (first-order stage).
  for (const slope of [12, 18, 24] as const) {
    const cfg = (ch: ChannelState) => {
      ch.hpf = { on: true, freq: 400, slope };
    };
    const atFc = await render({ freqHz: 400, inputDb: -20, seconds: 1, useWorklets: true, configure: cfg });
    r[`hpf${slope}AtFcDb`] = atFc - -20;
    const quarter = await render({ freqHz: 100, inputDb: -20, seconds: 1, useWorklets: true, configure: cfg });
    r[`hpf${slope}Atten100Db`] = -20 - quarter;
    const pass = await render({ freqHz: 4000, inputDb: -20, seconds: 1, useWorklets: true, configure: cfg });
    r[`hpf${slope}Change4kDb`] = pass - -20;
  }

  // (a3) Switching slope mid-render must not click: 12 -> 24 at t = 0.5 s on a 1 kHz tone
  // (passband at both slopes), max sample-to-sample step stays within the sine's own slope.
  r.hpfSlopeSwitchStep = await renderSlopeSwitchStep();

  // (b) Compressor: threshold -2 (console units = -20 dBFS), ratio 4, hard knee, peak detector,
  // -6 dBFS sine. Over by 14 dB -> GR = 14 * (1 - 1/4) = 10.5 dB.
  const compOut = await render({
    freqHz: 1000, inputDb: -6, seconds: 1.5, useWorklets: true,
    configure: (ch) => {
      ch.comp = {
        on: true, thresholdDb: -2, ratio: 4, attackMs: 1, releaseMs: 100,
        makeupDb: 0, knee: 'hard', detector: 'peak',
      };
    },
  });
  r.compReductionDb = -6 - compOut;

  // Compressor with makeup: output should rise by the makeup amount (makeup lives in the worklet).
  const compMakeup = await render({
    freqHz: 1000, inputDb: -6, seconds: 1.5, useWorklets: true,
    configure: (ch) => {
      ch.comp = {
        on: true, thresholdDb: -2, ratio: 4, attackMs: 1, releaseMs: 100,
        makeupDb: 6, knee: 'hard', detector: 'peak',
      };
    },
  });
  r.compMakeupDeltaDb = compMakeup - compOut;

  // Gate threshold is console units too: -30 (= -48 dBFS) closes on a -60 dBFS tone
  // (40 dB depth) and passes a -40 dBFS tone at unity.
  const gateCfg = (ch: ChannelState) => {
    ch.gate = { on: true, thresholdDb: -30, depthDb: 40, attackMs: 1, holdMs: 20, releaseMs: 50 };
  };
  const gateClosed = await render({ freqHz: 1000, inputDb: -60, seconds: 1, useWorklets: true, configure: gateCfg });
  r.gateClosedAttenDb = -60 - gateClosed;
  const gateOpen = await render({ freqHz: 1000, inputDb: -40, seconds: 1, useWorklets: true, configure: gateCfg });
  r.gateOpenChangeDb = gateOpen - -40;

  // Preamp: gain + trim + pad sum (10 + 4 - 20 = -6 dB).
  const pre = await render({
    freqHz: 1000, inputDb: -20, seconds: 1, useWorklets: false,
    configure: (ch) => {
      ch.preamp = { gainDb: 10, trimDb: 4, pad: true, polarity: false };
    },
  });
  r.preampChangeDb = pre - -20;

  // Mute: output must be essentially silent once the ramp has settled.
  const muted = await render({
    freqHz: 1000, inputDb: -6, seconds: 1, useWorklets: false,
    configure: (ch) => {
      ch.mute = true;
    },
  });
  r.muteLevelDb = muted;

  // PEQ: HM bell +6 dB at 1 kHz should lift a 1 kHz sine by ~6 dB; bypassed PEQ should not.
  const peqBoost = (ch: ChannelState) => {
    ch.peq.bands[2] = { freq: 1000, gainDb: 6, q: 1, type: 'bell' };
  };
  const boosted = await render({ freqHz: 1000, inputDb: -20, seconds: 1, useWorklets: false, configure: peqBoost });
  r.peqBoostDb = boosted - -20;
  const bypassed = await render({
    freqHz: 1000, inputDb: -20, seconds: 1, useWorklets: false,
    configure: (ch) => {
      peqBoost(ch);
      ch.peq.on = false;
    },
  });
  r.peqBypassedDb = bypassed - -20;

  // PEQ LF band as HPF (12 dB/oct Butterworth at 200 Hz): 50 Hz ~24 dB down, 1 kHz flat.
  const lfHpf = (ch: ChannelState) => {
    ch.peq.bands[0] = { freq: 200, gainDb: 0, q: Math.SQRT2, type: 'hpf' };
  };
  const lfHpf50 = await render({ freqHz: 50, inputDb: -20, seconds: 1, useWorklets: false, configure: lfHpf });
  r.peqLfHpfAtten50Db = -20 - lfHpf50;
  const lfHpf1k = await render({ freqHz: 1000, inputDb: -20, seconds: 1, useWorklets: false, configure: lfHpf });
  r.peqLfHpfChange1kDb = lfHpf1k - -20;
  // HF band as LPF at 2 kHz: 8 kHz two octaves above -> ~24 dB down.
  const hfLpf8k = await render({
    freqHz: 8000, inputDb: -20, seconds: 1, useWorklets: false,
    configure: (ch) => {
      ch.peq.bands[3] = { freq: 2000, gainDb: 0, q: Math.SQRT2, type: 'lpf' };
    },
  });
  r.peqHfLpfAtten8kDb = -20 - hfLpf8k;

  return r;
}

/**
 * Render a 1 kHz tone through an HPF at 100 Hz, switching 12 -> 24 dB/oct half way,
 * and return the largest sample-to-sample step relative to the sine's own maximum slope
 * (1.0 = no discontinuity beyond what the tone itself does).
 */
async function renderSlopeSwitchStep(): Promise<number> {
  const seconds = 1;
  const length = SR * seconds;
  const ctx = new OfflineAudioContext(1, length, SR);
  await loadWorklets(ctx);
  const strip = new ChannelStrip(ctx, { channels: 1, useWorklets: true });
  strip.outMeter.connect(ctx.destination);
  strip.setTrim(1);
  const ch = defaultChannel(0);
  ch.source = 'sine';
  ch.fader = 0.75;
  ch.hpf = { on: true, freq: 100, slope: 12 };
  strip.apply(ch, true);
  await settle();
  const data = sine(SR, 1000, seconds);
  const amp = dbToGain(-6);
  for (let i = 0; i < data.length; i++) data[i] = data[i]! * amp;
  const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: SR });
  buffer.copyToChannel(data, 0);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  src.connect(strip.input);
  src.start(0);
  ctx.suspend(0.5).then(async () => {
    const next: ChannelState = { ...ch, hpf: { on: true, freq: 100, slope: 24 } };
    strip.apply(next);
    await settle();
    void ctx.resume();
  }).catch(() => undefined);
  const out = await ctx.startRendering();
  const y = out.getChannelData(0);
  const maxSlope = (amp * 2 * Math.PI * 1000) / SR;
  let worst = 0;
  for (let i = Math.round(SR * 0.1) + 1; i < y.length; i++) {
    const step = Math.abs(y[i]! - y[i - 1]!);
    if (step > worst) worst = step;
  }
  return worst / maxSlope;
}

window.runDspChecks = runDspChecks;

const out = document.querySelector<HTMLPreElement>('#out');
document.querySelector('#run')?.addEventListener('click', async () => {
  if (out) out.textContent = 'running...';
  try {
    const r = await runDspChecks();
    if (out) out.textContent = JSON.stringify(r, null, 2);
  } catch (err) {
    if (out) out.textContent = String(err);
  }
});
