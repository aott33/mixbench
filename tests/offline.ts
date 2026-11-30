// Harness for e2e/offline-dsp.spec.ts: renders real ChannelStrip graphs in an OfflineAudioContext and reports levels.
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
        makeupDb: 0, knee: 'hard', detector: 'peak', scHpfOn: false, scHpfFreq: 100, mix: 100 };
    },
  });
  r.compReductionDb = -6 - compOut;

  // Compressor with makeup: output should rise by the makeup amount (makeup lives in the worklet).
  const compMakeup = await render({
    freqHz: 1000, inputDb: -6, seconds: 1.5, useWorklets: true,
    configure: (ch) => {
      ch.comp = {
        on: true, thresholdDb: -2, ratio: 4, attackMs: 1, releaseMs: 100,
        makeupDb: 6, knee: 'hard', detector: 'peak', scHpfOn: false, scHpfFreq: 100, mix: 100 };
    },
  });
  r.compMakeupDeltaDb = compMakeup - compOut;

  // Gate threshold is console units too: -30 (= -48 dBFS) closes on a -60 dBFS tone
  // (40 dB depth) and passes a -40 dBFS tone at unity.
  const gateCfg = (ch: ChannelState) => {
    ch.gate = { on: true, thresholdDb: -30, depthDb: 40, attackMs: 1, holdMs: 20, releaseMs: 50, scHpfOn: false, scHpfFreq: 120, scLpfOn: false, scLpfFreq: 8000 };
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

// ---- Practice scenario DSP (e2e/scenario-dsp.spec.ts) -----------------------------
// Imports are hoisted; kept here so the section above stays untouched.
import { biquadResponseDb, peqBandShape, peqResponseDb } from '../src/audio/dsp/peq';
import { analysePhrases, pickSoftPhrases } from '../src/audio/scenario/analyse';
import { bakeFaults } from '../src/audio/scenario/bake';
import { RoomSim } from '../src/audio/room';
import { BUTTERWORTH_Q_DB } from '../src/audio/dsp/hpf';
import { Engine } from '../src/audio/engine';
import { Store } from '../src/state/store';
import type { FaultSpec, RoomPreset, Seg } from '../src/scenarios/types';
import type { PeqBand } from '../src/state/model';

declare global {
  interface Window {
    runScenarioChecks(): Promise<Record<string, number | boolean>>;
  }
}

function rmsDbRange(d: Float32Array, a: number, b: number, sr = SR): number {
  const i0 = Math.max(0, Math.round(a * sr));
  const i1 = Math.min(d.length, Math.round(b * sr));
  let ss = 0;
  for (let i = i0; i < i1; i++) ss += d[i]! * d[i]!;
  return 10 * Math.log10(ss / Math.max(1, i1 - i0) + 1e-30);
}

/** Bursts of a sine: soft (-26 dBFS) and loud (-6 dBFS) phrases. */
const BURSTS: Array<{ seg: Seg; loud: boolean }> = [
  { seg: [1, 2.5], loud: false },
  { seg: [3.5, 5], loud: true },
  { seg: [6, 7.5], loud: false },
  { seg: [8.5, 10], loud: true },
  { seg: [11, 12.5], loud: false },
];
const BURST_SECONDS = 14;

function burstBuffer(freqHz: number, channels: 1 | 2 = 1): AudioBuffer {
  const n = SR * BURST_SECONDS;
  const buf = new AudioBuffer({ length: n, numberOfChannels: channels, sampleRate: SR });
  const d = new Float32Array(n);
  for (const { seg, loud } of BURSTS) {
    const amp = dbToGain(loud ? -6 : -26);
    for (let i = seg[0] * SR; i < seg[1] * SR; i++) d[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / SR);
  }
  for (let c = 0; c < channels; c++) buf.copyToChannel(d, c);
  return buf;
}

/** Level change (dB) of each burst's middle 0.6 s after baking `faults`. */
async function bakeChange(freqHz: number, faults: FaultSpec[], channels: 1 | 2 = 1): Promise<number[]> {
  const clean = burstBuffer(freqHz, channels);
  const map = analysePhrases(clean);
  const out = await bakeFaults(clean, faults, map);
  if (out.length !== clean.length || out.numberOfChannels !== channels) throw new Error('baked buffer shape changed');
  const a = clean.getChannelData(channels - 1);
  const b = out.getChannelData(channels - 1);
  return BURSTS.map(({ seg }) => {
    const m = (seg[0] + seg[1]) / 2;
    return rmsDbRange(b, m - 0.3, m + 0.3) - rmsDbRange(a, m - 0.3, m + 0.3);
  });
}

/** Max |peqBandResponseDb - getFrequencyResponse| over 20 Hz..20 kHz for a set of band settings. */
function peqVsNodeMaxErrDb(): number {
  const ctx = new OfflineAudioContext(1, 128, SR);
  const node = new BiquadFilterNode(ctx);
  const n = 200;
  const freqs = new Float32Array(n);
  for (let i = 0; i < n; i++) freqs[i] = 20 * Math.pow(1000, i / (n - 1));
  const mag = new Float32Array(n);
  const phase = new Float32Array(n);
  const cases: Array<[number, PeqBand]> = [
    [0, { freq: 100, gainDb: 8, q: 1, type: 'shelf' }],
    [0, { freq: 60, gainDb: -12, q: 1, type: 'shelf' }],
    [0, { freq: 200, gainDb: 0, q: 1, type: 'hpf' }],
    [1, { freq: 160, gainDb: 6, q: 1.4, type: 'bell' }],
    [1, { freq: 400, gainDb: -15, q: 0.92, type: 'bell' }],
    [2, { freq: 3200, gainDb: 7, q: 4, type: 'bell' }],
    [2, { freq: 2500, gainDb: -9, q: 12.97, type: 'bell' }],
    [3, { freq: 5000, gainDb: 3.5, q: 1, type: 'shelf' }],
    [3, { freq: 12000, gainDb: -6, q: 1, type: 'shelf' }],
    [3, { freq: 2000, gainDb: 0, q: 1, type: 'lpf' }],
  ];
  let worst = 0;
  for (const [index, band] of cases) {
    const shape = peqBandShape(index, band);
    node.type = shape;
    node.frequency.value = band.freq;
    node.Q.value = shape === 'highpass' || shape === 'lowpass' ? BUTTERWORTH_Q_DB : band.q;
    node.gain.value = band.gainDb;
    node.getFrequencyResponse(freqs, mag, phase);
    const peq = structuredClone(defaultChannel(0).peq);
    // Other bands flat: shelves/bells at 0 dB are identity.
    peq.bands[index] = band;
    for (let i = 0; i < n; i++) {
      const ref = 20 * Math.log10(mag[i]!);
      if (ref < -80) continue;
      worst = Math.max(worst, Math.abs(peqResponseDb(peq, freqs[i]!, SR) - ref));
    }
  }
  return worst;
}

/** Steady-state level change (dB) of a stereo sine through RoomSim with `preset`. */
async function roomChange(preset: RoomPreset | null, freqHz: number): Promise<number> {
  const seconds = 1;
  const ctx = new OfflineAudioContext(2, SR * seconds, SR);
  const room = new RoomSim(ctx);
  room.apply(preset);
  room.output.connect(ctx.destination);
  const data = sine(SR, freqHz, seconds);
  const buf = new AudioBuffer({ length: data.length, numberOfChannels: 2, sampleRate: SR });
  for (let i = 0; i < data.length; i++) data[i] = data[i]! * 0.1;
  buf.copyToChannel(data, 0);
  buf.copyToChannel(data, 1);
  const src = new AudioBufferSourceNode(ctx, { buffer: buf });
  src.connect(room.input);
  src.start(0);
  const out = await ctx.startRendering();
  return tailPeakDb(out.getChannelData(0)) - tailPeakDb(data);
}

/** 16-bit mono WAV File of `buf`'s first channel. */
function wavOf(name: string, d: Float32Array): File {
  const bytes = 44 + d.length * 2;
  const ab = new ArrayBuffer(bytes);
  const v = new DataView(ab);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, bytes - 8, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, SR, true);
  v.setUint32(28, SR * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, d.length * 2, true);
  for (let i = 0; i < d.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, d[i]!)) * 32767), true);
  return new File([ab], name, { type: 'audio/wav' });
}

/** Live Engine: scenario bake/swap, phrase map, status, room flag, outRmsDb, inputPeakAtUnityDb. */
async function engineScenario(r: Record<string, number | boolean>): Promise<void> {
  const store = new Store();
  const engine = new Engine(store);
  const statuses: string[] = [];
  engine.onScenarioStatus((s) => statuses.push(s));
  await engine.start();
  const [info] = await engine.loadFiles([wavOf('Lead Vox.wav', burstBuffer(440).getChannelData(0))]);
  if (!info) throw new Error('stem did not load');
  r.engUnityPeakDb = engine.inputPeakAtUnityDb(info.id) ?? -999;
  r.engUnknownPeakNull = engine.inputPeakAtUnityDb('nope') === null;
  store.update((d) => {
    const ch = d.mix.channels[3]!;
    ch.source = 'stem';
    ch.stemId = info.id;
    ch.fader = 0.75;
    d.transport.playing = true;
  });
  await sleep(300);
  store.update((d) => {
    d.scenario = {
      id: 'quiet-intro', origin: 'practice', target: 3, stemId: info.id,
      faults: [{ kind: 'soft-dip', dipDb: 10 }], room: { bands: [{ freq: 125, q: 2, gainDb: 5 }], wet: 0 }, seed: 1,
    };
  });
  r.engStatusAfterSet = engine.scenarioStatus === 'preparing';
  for (let i = 0; i < 50 && engine.scenarioStatus === 'preparing'; i++) await sleep(50);
  r.engStatusReady = engine.scenarioStatus === 'ready';
  r.engRoomActive = engine.roomActive;
  const map = engine.scenarioPhrases();
  r.engPhrases = map?.phrases.length ?? 0;
  r.engLoud = map?.loud.length ?? 0;
  const picked = pickSoftPhrases(analysePhrases(burstBuffer(440)));
  r.engSoftIsPicked = !!map && JSON.stringify(map.soft) === JSON.stringify(picked);
  // Private field peek (TS-only privacy) to confirm the swap; tests only.
  const stems = (engine as unknown as { stems: Map<string, { faulted: AudioBuffer | null }> }).stems;
  r.engFaulted = !!stems.get(info.id)?.faulted;
  engine.seek(4); // inside a loud burst
  await sleep(300);
  r.engOutRmsDb = engine.meters.channels[3]!.outRmsDb;
  r.engPlaying = store.get().transport.playing;
  store.update((d) => {
    d.scenario = null;
  });
  r.engStatusIdle = engine.scenarioStatus === 'idle';
  r.engFaultedDropped = !stems.get(info.id)?.faulted;
  r.engPhrasesCleared = engine.scenarioPhrases() === null;
  r.engRoomOff = !engine.roomActive;
  r.engStatusSeq = statuses.join(',') === 'preparing,ready,idle';
  await engine.dispose();
}

const sleep = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms));

export async function runScenarioChecks(): Promise<Record<string, number | boolean>> {
  const r: Record<string, number | boolean> = {};
  r.peqVsNodeMaxErrDb = peqVsNodeMaxErrDb();

  // Phrase map of the bursts: 5 phrases, the two -6 dBFS ones loud, the three -26 dBFS ones soft.
  const map = analysePhrases(burstBuffer(440));
  r.phrases = map.phrases.length;
  r.loud = map.loud.length;
  r.soft = map.soft.length;
  r.picked = pickSoftPhrases(map).length;

  const [s1, l1, s2, l2, s3] = await bakeChange(160, [{ kind: 'peak', freq: 160, q: 1.4, gainDb: 6 }]);
  r.peakAtF0Db = (l1! + l2! + s1! + s2! + s3!) / 5;
  const shelf = await bakeChange(16000, [{ kind: 'shelf', freq: 5000, gainDb: 3.5 }], 2);
  r.shelfErrDb = shelf[1]! - biquadResponseDb('highshelf', 5000, 0, 3.5, 16000, SR);

  const dyn = await bakeChange(3000, [{ kind: 'dyn-peak', freq: 3000, q: 4, maxGainDb: 7 }]);
  r.dynLoudDb = Math.min(dyn[1]!, dyn[3]!);
  r.dynSoftMaxAbsDb = Math.max(Math.abs(dyn[0]!), Math.abs(dyn[2]!), Math.abs(dyn[4]!));

  const dip = await bakeChange(440, [{ kind: 'soft-dip', dipDb: 10 }]);
  r.dipPicked1Db = dip[0]!; // intro
  r.dipPicked2Db = dip[2]!; // quietest-other fill
  r.dipUnpickedSoftDb = dip[4]!;
  r.dipLoudMaxAbsDb = Math.max(Math.abs(dip[1]!), Math.abs(dip[3]!));

  const exp = await bakeChange(440, [{ kind: 'loud-expand', ratio: 1.6, loudCutDb: 4 }]);
  r.expandLoudDb = (exp[1]! + exp[3]!) / 2;
  r.expandSoftMaxAbsDb = Math.max(Math.abs(exp[0]!), Math.abs(exp[2]!), Math.abs(exp[4]!));

  // Room: band gains at their frequencies (dry only), bypass is flat.
  const boomy: RoomPreset = { bands: [{ freq: 125, q: 2, gainDb: 5 }, { freq: 250, q: 1.4, gainDb: 3 }], wet: 0 };
  const predicted = (f: number) => boomy.bands.reduce((t, b) => t + biquadResponseDb('peaking', b.freq, b.q, b.gainDb, f, SR), 0);
  r.room125Db = await roomChange(boomy, 125);
  r.room125ErrDb = r.room125Db - predicted(125);
  r.room250ErrDb = (await roomChange(boomy, 250)) - predicted(250);
  r.roomSingle125Db = await roomChange({ bands: [{ freq: 125, q: 2, gainDb: 5 }], wet: 0 }, 125);
  r.roomBypassDb = await roomChange(null, 125);
  r.roomWetDb = await roomChange({ bands: [], wet: 0.5 }, 1000);

  await engineScenario(r);
  return r;
}

window.runScenarioChecks = runScenarioChecks;

// ---- Side-chain filters and the parallel comp path (e2e/sidechain-dsp.spec.ts) ----------

declare global {
  interface Window {
    runSidechainChecks(): Promise<Record<string, number>>;
  }
}

interface ScRender {
  /** Output minus input RMS (dB) over the measured window. */
  changeDb: number;
  /** Lowest GR (dB, <= 0) the comp worklet reported during the render. */
  compGrDb: number;
  /** Largest sample-to-sample step of the output relative to the input's largest step. */
  stepRatio: number;
}

/**
 * Render `data` (mono) through a ChannelStrip with worklets. `measure` is the window
 * [from, to] in seconds for the level change. `next` is applied at `next.at` seconds.
 */
async function scRender(
  data: Float32Array<ArrayBuffer>,
  configure: (ch: ChannelState) => void,
  measure: [number, number],
  next?: { at: number; configure: (ch: ChannelState) => void },
): Promise<ScRender> {
  const ctx = new OfflineAudioContext(1, data.length, SR);
  await loadWorklets(ctx);
  const strip = new ChannelStrip(ctx, { channels: 1, useWorklets: true });
  strip.outMeter.connect(ctx.destination);
  strip.setTrim(1);
  let compGrDb = 0;
  strip.onCompMeter((m) => {
    if (m.grDb < compGrDb) compGrDb = m.grDb;
  });
  const ch = defaultChannel(0);
  ch.source = 'sine';
  ch.fader = 0.75;
  configure(ch);
  strip.apply(ch, true);
  await settle();
  const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: SR });
  buffer.copyToChannel(data, 0);
  const src = new AudioBufferSourceNode(ctx, { buffer });
  src.connect(strip.input);
  src.start(0);
  if (next) {
    ctx.suspend(next.at).then(async () => {
      const after = structuredClone(ch);
      next.configure(after);
      strip.apply(after);
      await settle();
      void ctx.resume();
    }).catch(() => undefined);
  }
  const out = await ctx.startRendering();
  await settle(); // let the last meter messages land
  const y = out.getChannelData(0);
  const changeDb = rmsDbRange(y, measure[0], measure[1]) - rmsDbRange(data, measure[0], measure[1]);
  let inStep = 0;
  let outStep = 0;
  for (let i = 1; i < y.length; i++) {
    inStep = Math.max(inStep, Math.abs(data[i]! - data[i - 1]!));
    // Skip the first 100 ms (attack settling on the first note).
    if (i > SR * 0.1) outStep = Math.max(outStep, Math.abs(y[i]! - y[i - 1]!));
  }
  return { changeDb, compGrDb, stepRatio: outStep / (inStep || 1) };
}

/** Silence, then a sine burst from `from` to `to` seconds (2 ms fades so the burst itself does not click). */
function burst(freqHz: number, peakDb: number, seconds: number, from: number, to: number): Float32Array<ArrayBuffer> {
  const d = new Float32Array(Math.round(SR * seconds));
  const amp = dbToGain(peakDb);
  const fade = Math.round(SR * 0.002);
  const i0 = Math.round(from * SR);
  const i1 = Math.round(to * SR);
  for (let i = i0; i < i1; i++) {
    const env = Math.min(1, (i - i0) / fade, (i1 - i) / fade);
    d[i] = amp * env * Math.sin((2 * Math.PI * freqHz * (i - i0)) / SR);
  }
  return d;
}

/** Sum of sines, each [freq, peak dBFS], for `seconds`. */
function tones(seconds: number, parts: Array<[number, number]>): Float32Array<ArrayBuffer> {
  const d = new Float32Array(Math.round(SR * seconds));
  for (const [f, db] of parts) {
    const a = dbToGain(db);
    for (let i = 0; i < d.length; i++) d[i] = d[i]! + a * Math.sin((2 * Math.PI * f * i) / SR);
  }
  return d;
}

export async function runSidechainChecks(): Promise<Record<string, number>> {
  const r: Record<string, number> = {};

  // Gate: threshold -20 (console) = -38 dBFS, depth 40 dB. Bursts at -20 dBFS from 0.2 to 1.0 s,
  // measured 0.5 to 0.9 s. Without a side-chain filter both bursts open the gate.
  const gate = (ch: ChannelState) => {
    ch.gate = { ...ch.gate, on: true, thresholdDb: -20, depthDb: 40, attackMs: 0.5, holdMs: 20, releaseMs: 50 };
  };
  const lf = burst(60, -20, 1.2, 0.2, 1.0);
  const hf = burst(2000, -20, 1.2, 0.2, 1.0);
  const win: [number, number] = [0.5, 0.9];
  r.gateLfNoScDb = (await scRender(lf, gate, win)).changeDb;
  // SC HPF at 500 Hz: the 60 Hz burst is ~36 dB down in the detector, under the threshold.
  const scHpf = (ch: ChannelState) => {
    gate(ch);
    ch.gate.scHpfOn = true;
    ch.gate.scHpfFreq = 500;
  };
  r.gateLfScHpfDb = (await scRender(lf, scHpf, win)).changeDb;
  r.gateHfScHpfDb = (await scRender(hf, scHpf, win)).changeDb;
  // SC HPF frequency set but its In key off: no effect.
  const scHpfOut = (ch: ChannelState) => {
    scHpf(ch);
    ch.gate.scHpfOn = false;
  };
  r.gateLfScHpfOutDb = (await scRender(lf, scHpfOut, win)).changeDb;
  // SC LPF at 200 Hz: a 4 kHz burst no longer opens the gate, the 60 Hz one still does.
  const scLpf = (ch: ChannelState) => {
    gate(ch);
    ch.gate.scLpfOn = true;
    ch.gate.scLpfFreq = 200;
  };
  r.gateHfScLpfDb = (await scRender(burst(4000, -20, 1.2, 0.2, 1.0), scLpf, win)).changeDb;
  r.gateLfScLpfDb = (await scRender(lf, scLpf, win)).changeDb;

  // Comp: threshold -2 (console) = -20 dBFS, 4:1, hard knee, peak. Bass-heavy signal:
  // 60 Hz at -6 dBFS plus 1 kHz at -26 dBFS. SC HPF at 300 Hz takes the bass out of the detector.
  const comp = (ch: ChannelState) => {
    ch.comp = { ...ch.comp, on: true, thresholdDb: -2, ratio: 4, attackMs: 1, releaseMs: 100, makeupDb: 0, knee: 'hard', detector: 'peak' };
  };
  const bassy = tones(1.5, [[60, -6], [1000, -26]]);
  const cwin: [number, number] = [1.0, 1.5];
  const compSc = (ch: ChannelState) => {
    comp(ch);
    ch.comp.scHpfOn = true;
    ch.comp.scHpfFreq = 300;
  };
  const noSc = await scRender(bassy, comp, cwin);
  const withSc = await scRender(bassy, compSc, cwin);
  r.compBassNoScChangeDb = noSc.changeDb;
  r.compBassScChangeDb = withSc.changeDb;
  r.compBassNoScMeterGrDb = noSc.compGrDb;
  r.compBassScMeterGrDb = withSc.compGrDb;

  // Parallel Mix on a 1 kHz -6 dBFS sine (14 dB over): GR ~10.5 dB on the wet path.
  const sig = tones(1.5, [[1000, -6]]);
  const mixAt = (mix: number, makeupDb = 0) => (ch: ChannelState) => {
    comp(ch);
    ch.comp.mix = mix;
    ch.comp.makeupDb = makeupDb;
  };
  const m0 = await scRender(sig, mixAt(0, 6), cwin);
  const m50 = await scRender(sig, mixAt(50), cwin);
  const m100 = await scRender(sig, mixAt(100), cwin);
  r.mix0ChangeDb = m0.changeDb;
  r.mix0MeterGrDb = m0.compGrDb;
  r.mix50ChangeDb = m50.changeDb;
  r.mix100ChangeDb = m100.changeDb;
  r.mix100MeterGrDb = m100.compGrDb;
  // Expected 50 %: half dry plus half wet, in linear terms.
  r.mix50ExpectedDb = 20 * Math.log10(0.5 + 0.5 * dbToGain(m100.changeDb));

  // Mix moves mid-tone (100 -> 0 and 0 -> 100) at 0.5 s with ~20 dB of GR: no click.
  const hard = (mix: number) => (ch: ChannelState) => {
    comp(ch);
    ch.comp.thresholdDb = -12;
    ch.comp.ratio = 100;
    ch.comp.mix = mix;
  };
  const toDry = (ch: ChannelState) => {
    ch.comp.mix = 0;
  };
  const toWet = (ch: ChannelState) => {
    ch.comp.mix = 100;
  };
  const down = await scRender(sig, hard(100), cwin, { at: 0.5, configure: toDry });
  const up = await scRender(sig, hard(0), cwin, { at: 0.5, configure: toWet });
  r.mixSwitchDownStep = down.stepRatio;
  r.mixSwitchUpStep = up.stepRatio;
  r.mixSwitchDownEndDb = down.changeDb;
  r.mixSwitchUpEndDb = up.changeDb;
  return r;
}

window.runSidechainChecks = runSidechainChecks;

// ---- Level 4 and 5 faults: spill, ring, fromS, extraFaults, live room (e2e/levels-dsp.spec.ts) ----------

import { analyseHits, splitHits } from '../src/audio/scenario/analyse';
import { gateHitMap, simulateGate, spillPeaksDb } from '../src/audio/scenario/gatesim';
import { LIVE_ROOM } from '../src/scenarios/catalog';
import { drumSong, spillMix } from './drums';

declare global {
  interface Window {
    runLevelChecks(): Promise<Record<string, number | boolean>>;
  }
}

function bufOf(d: Float32Array, sr = SR): AudioBuffer {
  const b = new AudioBuffer({ length: d.length, numberOfChannels: 1, sampleRate: sr });
  b.copyToChannel(Float32Array.from(d), 0);
  return b;
}

const NO_MAP = { duration: 0, phrases: [], loud: [], soft: [] };

/** Level (dB) of a mono buffer in 10 ms RMS windows. */
function envDb(d: Float32Array, winS = 0.01): Float64Array {
  const w = Math.round(winS * SR);
  const n = Math.floor(d.length / w);
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let ss = 0;
    for (let i = k * w; i < (k + 1) * w; i++) ss += d[i]! * d[i]!;
    out[k] = 10 * Math.log10(ss / w + 1e-30);
  }
  return out;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : NaN;
};

const scaledSine = (f: number, seconds: number, amp: number): Float32Array => sine(SR, f, seconds).map((v) => v * amp);

async function spillChecks(r: Record<string, number | boolean>): Promise<void> {
  const song = drumSong(40);
  const clean = bufOf(song.snare);
  const kick = bufOf(song.kick);
  const gainDb = -9;
  const sources = { stem: (id: string) => (id === 'kick' ? kick : null) };
  const baked = await bakeFaults(clean, [{ kind: 'spill', fromStemId: 'kick', gainDb, lpfHz: 1500, delayMs: 2 }], NO_MAP, sources);
  // The spill alone (baked minus clean), peak at each kick-only hit, against the low-passed kick's own peak.
  const b = baked.getChannelData(0);
  const res = new Float32Array(baked.length);
  for (let i = 0; i < res.length; i++) res[i] = b[i]! - song.snare[i]!;
  const sp = splitHits(analyseHits(clean), analyseHits(kick));
  const resPk = spillPeaksDb({ sampleRate: SR, length: res.length, numberOfChannels: 1, getChannelData: () => res }, sp.kickOnly, 20000, 2);
  const rawPk = spillPeaksDb(kick, sp.kickOnly, 1500, 2);
  r.spillLevelErrDb = median(resPk.map((p, i) => p - rawPk[i]! - gainDb));
  // The baked buffer matches the JS reference mix (same filter, gain, delay).
  const js = spillMix(song, gainDb);
  let errSs = 0;
  let refSs = 0;
  for (let i = 0; i < js.length; i++) {
    errSs += (b[i]! - js[i]!) ** 2;
    refSs += res[i]! ** 2;
  }
  r.spillVsJsDb = 10 * Math.log10(errSs / refSs + 1e-30);
  // Without a source stem the spill is skipped.
  const none = (await bakeFaults(clean, [{ kind: 'spill', fromStemId: 'x', gainDb, lpfHz: 1500, delayMs: 2 }], NO_MAP)).getChannelData(0);
  let noneDiff = 0;
  for (let i = 0; i < none.length; i++) noneDiff = Math.max(noneDiff, Math.abs(none[i]! - song.snare[i]!));
  r.spillNoSourceMaxDiff = noneDiff;

  // Auto level, then the gate on the baked stem: Threshold alone never passes, SC HPF 400 Hz does.
  const map = gateHitMap(clean, kick, { lpfHz: 1500, delayMs: 2 });
  r.spillAutoGainDb = map.spillGainDb;
  const auto = await bakeFaults(clean, [{ kind: 'spill', fromStemId: 'kick', gainDb: map.spillGainDb, lpfHz: 1500, delayMs: 2 }], NO_MAP, sources);
  const pass = (thr: number, sc: number | null): boolean => {
    const ch = defaultChannel(1);
    ch.gate = { ...ch.gate, on: true, thresholdDb: thr, depthDb: 40, holdMs: 100, releaseMs: 150, scHpfOn: sc !== null, scHpfFreq: sc ?? 120 };
    const s = simulateGate(auto, ch, map);
    return s.kickOpenShare <= 0.1 && s.snareOpenShare >= 0.9 && s.tailOk;
  };
  let noSc = 0;
  let withSc = 0;
  for (let thr = -30; thr <= 18; thr += 2) {
    if (pass(thr, null)) noSc++;
    if (pass(thr, 400)) withSc++;
  }
  r.gateThresholdOnlyPasses = noSc;
  r.gateScHpfPasses = withSc;
}

/** Steady-state change (dB) of a sine at f through `faults` (last second of 3 s). */
async function steadyChange(f: number, faults: FaultSpec[], seconds = 3): Promise<number> {
  const d = scaledSine(f, seconds, 0.1);
  const out = await bakeFaults(bufOf(d), faults, NO_MAP);
  return rmsDbRange(out.getChannelData(0), seconds - 1, seconds) - rmsDbRange(d, seconds - 1, seconds);
}

async function ringChecks(r: Record<string, number | boolean>): Promise<void> {
  const f0 = 1000;
  const ring: FaultSpec = { kind: 'ring', freq: f0, q: 30, gainDb: 9, decayS: 0.6 };
  r.ringAtF0Db = await steadyChange(f0, [ring]);
  r.ringThirdOctDb = await steadyChange(f0 * 2 ** (1 / 3), [ring]);
  r.ringOctUpDb = await steadyChange(f0 * 2, [ring]);
  r.ringOctDownDb = await steadyChange(f0 / 2, [ring]);
  r.ring707AtF0Db = await steadyChange(707, [{ ...ring, freq: 707 }]);
  r.ring1900AtF0Db = await steadyChange(1900, [{ ...ring, freq: 1900 }]);
  // Decay: a 2 s tone at f0 then silence; RT60 from the -5 to -35 dB slope of the tail.
  const rt60 = async (f: number): Promise<number> => {
    const tone = sine(SR, f, 4).map((v, i) => (i < 2 * SR ? v * 0.1 : 0));
    const out = await bakeFaults(bufOf(tone), [{ ...ring, freq: f }], NO_MAP);
    const env = envDb(out.getChannelData(0));
    const k0 = Math.round(2 / 0.01) + 1;
    const l0 = env[k0]!;
    let k5 = -1;
    let k35 = -1;
    for (let k = k0; k < env.length; k++) {
      if (k5 < 0 && env[k]! <= l0 - 5) k5 = k;
      if (k35 < 0 && env[k]! <= l0 - 35) k35 = k;
    }
    return k5 > 0 && k35 > 0 ? 2 * (k35 - k5) * 0.01 : -1;
  };
  r.ringRt60S = await rt60(f0);
  r.ringRt60S500 = await rt60(500);
  r.ringRt60S2000 = await rt60(2000);
  // From a song position: flat before, +9 after.
  const d = scaledSine(f0, 8, 0.1);
  const timed = (await bakeFaults(bufOf(d), [{ ...ring, fromS: 4 }], NO_MAP)).getChannelData(0);
  r.ringFromBeforeDb = rmsDbRange(timed, 2.5, 3.9) - rmsDbRange(d, 2.5, 3.9);
  r.ringFromAfterDb = rmsDbRange(timed, 7, 8) - rmsDbRange(d, 7, 8);
}

async function fromChecks(r: Record<string, number | boolean>): Promise<void> {
  // A static +6 dB peak at 3 kHz from 4 s on a steady 3 kHz tone.
  const d = scaledSine(3000, 10, 0.1);
  const out = (await bakeFaults(bufOf(d), [{ kind: 'peak', freq: 3000, q: 4, gainDb: 6, fromS: 4 }], NO_MAP)).getChannelData(0);
  r.fromBeforeMaxAbsDb = Math.max(...[0.5, 1.5, 2.5, 3.4].map((t) => Math.abs(rmsDbRange(out, t, t + 0.5) - rmsDbRange(d, t, t + 0.5))));
  r.fromAfterDb = rmsDbRange(out, 6, 9) - rmsDbRange(d, 6, 9);
  r.fromMidRampDb = rmsDbRange(out, 4.45, 4.55) - rmsDbRange(d, 4.45, 4.55);
  // Through the ramp: level rises in small 10 ms steps and never falls back.
  const e = envDb(out);
  let maxStep = 0;
  let falls = 0;
  for (let k = Math.round(3.9 / 0.01); k < Math.round(5.1 / 0.01); k++) {
    const step = e[k + 1]! - e[k]!;
    maxStep = Math.max(maxStep, Math.abs(step));
    if (step < -0.05) falls++;
  }
  r.fromRampMaxStepDb = maxStep;
  r.fromRampFalls = falls;
  // Sample to sample: no jump bigger than the tone's own slope at the full level.
  let maxDiff = 0;
  for (let i = Math.round(3.9 * SR); i < Math.round(5.1 * SR); i++) maxDiff = Math.max(maxDiff, Math.abs(out[i]! - out[i - 1]!));
  let maxDiffAfter = 0;
  for (let i = Math.round(7 * SR); i < Math.round(8 * SR); i++) maxDiffAfter = Math.max(maxDiffAfter, Math.abs(out[i]! - out[i - 1]!));
  r.fromRampClickRatio = maxDiff / maxDiffAfter;

  // N4: a dyn-peak from 6 s on the bursts: the loud burst before is clean, the one after has the boost.
  const dyn = await bakeChange(3000, [{ kind: 'dyn-peak', freq: 3000, q: 4, maxGainDb: 7, fromS: 6 }]);
  r.fromDynLoudBeforeDb = dyn[1]!;
  r.fromDynLoudAfterDb = dyn[3]!;
  r.fromDynSoftMaxAbsDb = Math.max(Math.abs(dyn[0]!), Math.abs(dyn[2]!), Math.abs(dyn[4]!));
  // Soft dip from 5.5 s: the intro is no longer dipped, the picked phrase after is.
  const dip = await bakeChange(440, [{ kind: 'soft-dip', dipDb: 10, fromS: 5 }]);
  r.fromDipIntroDb = dip[0]!;
  r.fromDipLaterDb = dip[2]!;
}

const sleepMs = (ms: number): Promise<void> => new Promise((res) => setTimeout(res, ms));

async function engineExtraFaults(r: Record<string, number | boolean>): Promise<void> {
  const store = new Store();
  const engine = new Engine(store);
  await engine.start();
  const [vox, bs] = await engine.loadFiles([wavOf('Lead Vox.wav', burstBuffer(440).getChannelData(0)), wavOf('Bass.wav', scaledSine(160, 6, 0.3))]);
  if (!vox || !bs) throw new Error('stems did not load');
  store.update((d) => {
    for (const [i, id] of [[3, vox.id], [5, bs.id]] as const) {
      const ch = d.mix.channels[i]!;
      ch.source = 'stem';
      ch.stemId = id;
      ch.fader = 0.75;
    }
    d.transport.playing = true;
  });
  const stems = (engine as unknown as { stems: Map<string, { buffer: AudioBuffer; faulted: AudioBuffer | null }> }).stems;
  const waitReady = async (): Promise<void> => {
    for (let i = 0; i < 100 && engine.scenarioStatus === 'preparing'; i++) await sleepMs(50);
  };
  const bass160 = 'peak' as const;
  store.update((d) => {
    d.scenario = {
      id: 'vocal-lost', origin: 'practice', target: 3, stemId: vox.id,
      faults: [{ kind: 'shelf', freq: 5000, gainDb: 3.5 }],
      extraFaults: [{ target: 5, stemId: bs.id, faults: [{ kind: bass160, freq: 160, q: 1.4, gainDb: 6 }] }],
      room: null, seed: 1,
    };
  });
  await waitReady();
  r.exReady = engine.scenarioStatus === 'ready';
  r.exVoxFaulted = !!stems.get(vox.id)?.faulted;
  const bf = stems.get(bs.id)?.faulted;
  r.exBassFaulted = !!bf;
  const cleanB = stems.get(bs.id)!.buffer;
  r.exBassAt160Db = bf ? rmsDbRange(bf.getChannelData(0), 2, 5, bf.sampleRate) - rmsDbRange(cleanB.getChannelData(0), 2, 5, cleanB.sampleRate) : -999;
  r.exPhrases = engine.scenarioPhrases()?.phrases.length ?? 0;
  await sleepMs(200);
  r.exBassMeterDb = engine.meters.channels[5]!.outRmsDb;
  // A stale extra (its channel does not play that stem) is left out; the target still bakes.
  store.update((d) => {
    d.scenario!.extraFaults = [{ target: 6, stemId: bs.id, faults: [{ kind: bass160, freq: 160, q: 1.4, gainDb: 6 }] }];
  });
  await waitReady();
  r.exStaleSkipped = engine.scenarioStatus === 'ready' && !stems.get(bs.id)?.faulted && !!stems.get(vox.id)?.faulted;
  // No target: the extras alone.
  store.update((d) => {
    d.scenario = {
      id: 'hot-inputs', origin: 'practice', target: null, stemId: null, faults: [],
      extraFaults: [{ target: 5, stemId: bs.id, faults: [{ kind: bass160, freq: 160, q: 1.4, gainDb: 6, fromS: 2 }] }],
      room: null, seed: 1,
    };
  });
  r.exNoTargetPreparing = engine.scenarioStatus === 'preparing';
  await waitReady();
  r.exNoTargetReady = engine.scenarioStatus === 'ready' && !!stems.get(bs.id)?.faulted && !stems.get(vox.id)?.faulted;
  r.exNoTargetPhrasesNull = engine.scenarioPhrases() === null;
  store.update((d) => {
    d.scenario = null;
  });
  r.exAllDropped = !stems.get(vox.id)?.faulted && !stems.get(bs.id)?.faulted && engine.scenarioStatus === 'idle';
  await engine.dispose();
}

async function engineSpill(r: Record<string, number | boolean>): Promise<void> {
  const store = new Store();
  const engine = new Engine(store);
  await engine.start();
  const song = drumSong(40);
  const [k, s] = await engine.loadFiles([wavOf('Kick.wav', song.kick), wavOf('Snare.wav', song.snare)]);
  if (!k || !s) throw new Error('stems did not load');
  store.update((d) => {
    for (const [i, id] of [[0, k.id], [1, s.id]] as const) {
      const ch = d.mix.channels[i]!;
      ch.source = 'stem';
      ch.stemId = id;
      ch.fader = 0.75;
    }
  });
  r.spEngNoSimBefore = engine.scenarioGateSim(defaultChannel(1)) === null;
  store.update((d) => {
    d.scenario = {
      id: 'boomy-room', origin: 'course', target: 1, stemId: s.id,
      faults: [{ kind: 'spill', fromStemId: k.id, lpfHz: 1500, delayMs: 2 }], room: null, seed: 1,
    };
  });
  for (let i = 0; i < 200 && engine.scenarioStatus === 'preparing'; i++) await sleepMs(50);
  r.spEngReady = engine.scenarioStatus === 'ready';
  const hits = engine.scenarioGateHits();
  r.spEngSnareHits = hits?.snare.length ?? 0;
  r.spEngKickOnly = hits?.kickOnly.length ?? 0;
  r.spEngGainDb = hits?.spillGainDb ?? 0;
  r.spEngGainRefDb = gateHitMap(bufOf(song.snare), bufOf(song.kick), { lpfHz: 1500, delayMs: 2 }).spillGainDb;
  const pass = (thr: number, sc: number | null): boolean => {
    const ch = structuredClone(store.get().mix.channels[1]!);
    // The engine trims stems to peak at -30 dBFS; give back what the generated stem lost so the sweep matches.
    ch.preamp.gainDb = s.peakDb + 30;
    ch.gate = { ...ch.gate, on: true, thresholdDb: thr, depthDb: 40, holdMs: 100, releaseMs: 150, scHpfOn: sc !== null, scHpfFreq: sc ?? 120 };
    const res = engine.scenarioGateSim(ch);
    return !!res && res.kickOpenShare <= 0.1 && res.snareOpenShare >= 0.9 && res.tailOk;
  };
  let noSc = 0;
  let withSc = 0;
  for (let thr = -30; thr <= 18; thr += 2) {
    if (pass(thr, null)) noSc++;
    if (pass(thr, 400)) withSc++;
  }
  r.spEngThresholdOnlyPasses = noSc;
  r.spEngScHpfPasses = withSc;
  const probe = { ...defaultChannel(1), gate: { ...defaultChannel(1).gate, on: true, thresholdDb: -3 } };
  let t = performance.now();
  engine.scenarioGateSim(probe);
  r.spEngSimMs = performance.now() - t;
  t = performance.now();
  engine.scenarioGateSim(structuredClone(probe));
  r.spEngCachedMs = performance.now() - t;
  store.update((d) => {
    d.scenario = null;
  });
  r.spEngHitsCleared = engine.scenarioGateHits() === null && engine.scenarioGateSim(defaultChannel(1)) === null;
  await engine.dispose();
}

async function liveRoomChecks(r: Record<string, number | boolean>): Promise<void> {
  const dry: RoomPreset = { ...LIVE_ROOM, wet: 0 };
  const predicted = (f: number) => dry.bands.reduce((t, b) => t + biquadResponseDb('peaking', b.freq, b.q, b.gainDb, f, SR), 0);
  r.live3kDb = await roomChange(dry, 3000);
  r.live3kErrDb = r.live3kDb - predicted(3000);
  r.live250Db = await roomChange(dry, 250);
  r.live1kDb = await roomChange(dry, 1000);
  r.liveWetDb = await roomChange(LIVE_ROOM, 1000);
}

export async function runLevelChecks(): Promise<Record<string, number | boolean>> {
  const r: Record<string, number | boolean> = {};
  await spillChecks(r);
  await ringChecks(r);
  await fromChecks(r);
  await liveRoomChecks(r);
  await engineExtraFaults(r);
  await engineSpill(r);
  return r;
}

window.runLevelChecks = runLevelChecks;
