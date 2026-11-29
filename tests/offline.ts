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

  // (a) HPF 200 Hz: 50 Hz is two octaves below -> ~24 dB down; 1 kHz within 1 dB.
  const hpfOn = (ch: ChannelState) => {
    ch.hpf.on = true;
    ch.hpf.freq = 200;
  };
  const hpf50 = await render({ freqHz: 50, inputDb: -20, seconds: 1, useWorklets: true, configure: hpfOn });
  r.hpfAtten50Db = -20 - hpf50;
  const hpf1k = await render({ freqHz: 1000, inputDb: -20, seconds: 1, useWorklets: true, configure: hpfOn });
  r.hpfChange1kDb = hpf1k - -20;
  // Same without worklets to isolate the biquad path.
  const hpf50Plain = await render({ freqHz: 50, inputDb: -20, seconds: 1, useWorklets: false, configure: hpfOn });
  r.hpfAtten50PlainDb = -20 - hpf50Plain;

  // HPF off must be flat at 50 Hz (bypass parks the cutoff at ~5 Hz).
  const hpfOff50 = await render({ freqHz: 50, inputDb: -20, seconds: 1, useWorklets: false, configure: () => undefined });
  r.hpfOffChange50Db = hpfOff50 - -20;

  // (b) Compressor: threshold -20, ratio 4, hard knee, peak detector, -6 dBFS sine.
  // Over by 14 dB -> GR = 14 * (1 - 1/4) = 10.5 dB.
  const compOut = await render({
    freqHz: 1000, inputDb: -6, seconds: 1.5, useWorklets: true,
    configure: (ch) => {
      ch.comp = {
        on: true, thresholdDb: -20, ratio: 4, attackMs: 1, releaseMs: 100,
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
        on: true, thresholdDb: -20, ratio: 4, attackMs: 1, releaseMs: 100,
        makeupDb: 6, knee: 'hard', detector: 'peak',
      };
    },
  });
  r.compMakeupDeltaDb = compMakeup - compOut;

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

  return r;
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
