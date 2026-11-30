// Dev harness for the touchscreen and rotary with a fake engine. Open /src/ui/screen/dev.html with `npm run dev`.
import '../styles.css';
import './screen.css';
import { createLayout } from '../layout';
import { Store } from '../../state/store';
import { defaultAppState, NUM_CHANNELS, type ChannelState, type PeqBand } from '../../state/model';
import type { ChannelMeters, EngineApi, MeterSnapshot, StemInfo } from '../../audio/types';
import { consoleToDbfs, gainComputer, onePoleCoeff } from '../../audio/dsp/math';
import { BUTTERWORTH_Q_DB, hpfResponse } from '../../audio/dsp/hpf';
import type { UiContext } from '../context';
import { mountScreen } from './screen';
import { mountRotary } from '../widgets/rotary';

const FS = 48000;

// ---- Analytic biquad magnitudes (RBJ cookbook) ----------------------------------

interface Coeffs {
  b0: number;
  b1: number;
  b2: number;
  a0: number;
  a1: number;
  a2: number;
}

function magDb(c: Coeffs, f: number): number {
  const w = (2 * Math.PI * f) / FS;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = c.b0 + c.b1 * c1 + c.b2 * c2;
  const ni = -(c.b1 * s1 + c.b2 * s2);
  const dr = c.a0 + c.a1 * c1 + c.a2 * c2;
  const di = -(c.a1 * s1 + c.a2 * s2);
  const mag = Math.sqrt((nr * nr + ni * ni) / Math.max(1e-30, dr * dr + di * di));
  return 20 * Math.log10(Math.max(mag, 1e-9));
}

function highpass(fc: number, q: number): Coeffs {
  const w = (2 * Math.PI * fc) / FS;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  return { b0: (1 + cw) / 2, b1: -(1 + cw), b2: (1 + cw) / 2, a0: 1 + alpha, a1: -2 * cw, a2: 1 - alpha };
}
function lowpass(fc: number, q: number): Coeffs {
  const w = (2 * Math.PI * fc) / FS;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  return { b0: (1 - cw) / 2, b1: 1 - cw, b2: (1 - cw) / 2, a0: 1 + alpha, a1: -2 * cw, a2: 1 - alpha };
}
function peaking(fc: number, q: number, db: number): Coeffs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * fc) / FS;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  return { b0: 1 + alpha * A, b1: -2 * cw, b2: 1 - alpha * A, a0: 1 + alpha / A, a1: -2 * cw, a2: 1 - alpha / A };
}
function shelf(fc: number, db: number, high: boolean): Coeffs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * fc) / FS;
  const cw = Math.cos(w);
  const S = 1;
  const alpha = (Math.sin(w) / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
  const sa = 2 * Math.sqrt(A) * alpha;
  if (!high) {
    return {
      b0: A * (A + 1 - (A - 1) * cw + sa),
      b1: 2 * A * (A - 1 - (A + 1) * cw),
      b2: A * (A + 1 - (A - 1) * cw - sa),
      a0: A + 1 + (A - 1) * cw + sa,
      a1: -2 * (A - 1 + (A + 1) * cw),
      a2: A + 1 + (A - 1) * cw - sa,
    };
  }
  return {
    b0: A * (A + 1 + (A - 1) * cw + sa),
    b1: -2 * A * (A - 1 + (A + 1) * cw),
    b2: A * (A + 1 + (A - 1) * cw - sa),
    a0: A + 1 - (A - 1) * cw + sa,
    a1: 2 * (A - 1 - (A + 1) * cw),
    a2: A + 1 - (A - 1) * cw - sa,
  };
}
function bandCoeffs(b: PeqBand, i: number): Coeffs {
  const bwQ = Math.pow(10, BUTTERWORTH_Q_DB / 20);
  if (b.type === 'shelf') return shelf(b.freq, b.gainDb, i === 3);
  if (b.type === 'hpf' && i === 0) return highpass(b.freq, bwQ);
  if (b.type === 'lpf' && i === 3) return lowpass(b.freq, bwQ);
  return peaking(b.freq, b.q, b.gainDb);
}

// ---- Fake engine -----------------------------------------------------------------

function emptyMeters(): ChannelMeters {
  return { inPeakDb: -120, inHoldDb: -120, inRmsDb: -120, outPeakDb: -120, outRmsDb: -Infinity, compInDb: -120, compGrDb: 0, gateOpen: false, gateGrDb: 0 };
}

class FakeEngine implements EngineApi {
  started = false;
  readonly meters: MeterSnapshot = {
    channels: Array.from({ length: NUM_CHANNELS }, emptyMeters),
    mainPeakDb: [-120, -120],
    mainHoldDb: [-120, -120],
    mainRmsDb: [-120, -120],
    paflPeakDb: [-120, -120],
    paflHoldDb: [-120, -120],
    paflActive: false,
    fxPeakDb: [-120, -120],
    fxHoldDb: [-120, -120],
  };
  private holdUntil = new Float64Array(NUM_CHANNELS);
  private gr = new Float64Array(NUM_CHANNELS);
  private pos = 0;

  constructor(private readonly store: Store) {
    setInterval(() => this.tick(), 33);
  }

  async start(): Promise<void> {
    this.started = true;
  }
  async loadFiles(_files: File[]): Promise<StemInfo[]> {
    return [];
  }
  position(): number {
    return this.pos;
  }
  seek(s: number): void {
    this.pos = s;
  }

  getEqResponse(channel: number, freqs: Float32Array, outDb: Float32Array): void {
    const c = this.store.get().mix.channels[channel];
    if (!c) {
      outDb.fill(0);
      return;
    }
    const coeffs: Coeffs[] = [];
    if (c.peq.on) c.peq.bands.forEach((b, i) => coeffs.push(bandCoeffs(b, i)));
    for (let i = 0; i < freqs.length; i++) {
      let db = 0;
      const f = freqs[i] ?? 1000;
      for (const k of coeffs) db += magDb(k, f);
      outDb[i] = db;
    }
  }

  getBandResponse(channel: number, band: number, freqs: Float32Array, outDb: Float32Array): void {
    const c = this.store.get().mix.channels[channel];
    const b = c?.peq.bands[band];
    if (!c || !c.peq.on || !b) {
      outDb.fill(0);
      return;
    }
    const k = bandCoeffs(b, band);
    for (let i = 0; i < freqs.length; i++) outDb[i] = magDb(k, freqs[i] ?? 1000);
  }

  getHpfResponse(channel: number, freqs: Float32Array, outDb: Float32Array): void {
    const c = this.store.get().mix.channels[channel];
    if (!c) {
      outDb.fill(0);
      return;
    }
    hpfResponse(c.hpf.on, c.hpf.freq, c.hpf.slope, freqs, outDb, FS);
  }

  /** Fake pink-ish spectrum with a bump that wanders, so the RTA has something to show. */
  getSpectrum(channel: number, outDb: Float32Array): boolean {
    const c = this.store.get().mix.channels[channel];
    if (!c || c.source === 'none') return false;
    const binHz = this.spectrumBinHz();
    const t = performance.now() / 1000;
    const bump = 200 * Math.pow(2, 3 * (0.5 + 0.5 * Math.sin(t * 0.4)));
    for (let i = 0; i < outDb.length; i++) {
      const f = Math.max(1, i * binHz);
      const pink = -30 - 10 * Math.log10(f / 100);
      const peak = 12 * Math.exp(-Math.pow(Math.log2(f / bump), 2) * 4);
      outDb[i] = pink + peak + 3 * (Math.random() - 0.5);
    }
    return true;
  }
  spectrumBinHz(): number {
    return FS / 8192;
  }
  releaseSpectrum(): void {}

  private tick(): void {
    const now = performance.now() / 1000;
    const state = this.store.get();
    const aC = onePoleCoeff(30, 30);
    const rC = onePoleCoeff(200, 30);
    for (let i = 0; i < NUM_CHANNELS; i++) {
      const c = state.mix.channels[i];
      const m = this.meters.channels[i];
      if (!c || !m) continue;
      if (c.source === 'none') {
        Object.assign(m, emptyMeters());
        continue;
      }
      // A "vocal phrase" envelope: slow swell, fast syllables, occasional rests.
      const phrase = Math.sin(now * 0.9 + i) > -0.6 ? 1 : 0;
      const env = -26 + 10 * Math.sin(now * 1.7 + i) + 5 * Math.sin(now * 9.1 + i * 2) + 2 * (Math.random() - 0.5);
      const pre = phrase ? env + c.preamp.gainDb + c.preamp.trimDb - (c.preamp.pad ? 20 : 0) : -70 + 3 * Math.random();
      m.inPeakDb = pre;
      m.inRmsDb = pre - 9;
      if (pre >= m.inHoldDb || now > (this.holdUntil[i] ?? 0)) {
        m.inHoldDb = pre;
        this.holdUntil[i] = now + 1.5;
      }
      m.gateOpen = !c.gate.on || pre > consoleToDbfs(c.gate.thresholdDb);
      m.gateGrDb = c.gate.on && !m.gateOpen ? -c.gate.depthDb : 0;
      const compIn = pre + m.gateGrDb;
      m.compInDb = compIn;
      const target = c.comp.on
        ? gainComputer(compIn, consoleToDbfs(c.comp.thresholdDb), c.comp.ratio, c.comp.knee === 'soft' ? 6 : 0) - compIn
        : 0;
      const prev = this.gr[i] ?? 0;
      const coeff = target < prev ? aC : rC;
      const gr = target + (prev - target) * coeff;
      this.gr[i] = gr;
      m.compGrDb = gr;
      m.outPeakDb = compIn + gr + c.comp.makeupDb;
    }
    this.pos += 0.033;
  }
}

// ---- Boot ------------------------------------------------------------------------

const initial = defaultAppState();
const vox = initial.mix.channels[2] as ChannelState;
vox.name = 'Vox 1';
vox.source = 'stem';
vox.stemId = 'lead_vox.wav';
vox.preamp.gainDb = 8;
vox.hpf = { on: true, freq: 120, slope: 18 };
vox.peq.bands[0] = { freq: 100, gainDb: -3, q: 1.41, type: 'shelf' };
vox.peq.bands[1] = { freq: 350, gainDb: -2.5, q: 1.2, type: 'bell' };
vox.peq.bands[2] = { freq: 3200, gainDb: 2.5, q: 1.41, type: 'bell' };
vox.peq.bands[3] = { freq: 10000, gainDb: 2, q: 1.41, type: 'shelf' };
vox.comp = { on: true, thresholdDb: 0, ratio: 4, attackMs: 10, releaseMs: 200, makeupDb: 4, knee: 'soft', detector: 'peak', scHpfOn: false, scHpfFreq: 100, mix: 100 };
vox.gate = { on: true, thresholdDb: -22, depthDb: 40, attackMs: 0.5, holdMs: 100, releaseMs: 150, scHpfOn: false, scHpfFreq: 120, scLpfOn: false, scLpfFreq: 8000 };
const kick = initial.mix.channels[0] as ChannelState;
kick.name = 'Kick';
kick.source = 'stem';
kick.stemId = 'kick_in.wav';
initial.ui.selected = 2;
initial.ui.tab = (new URLSearchParams(location.search).get('tab') as typeof initial.ui.tab | null) ?? 'preamp';

const store = new Store(initial);
const engine = new FakeEngine(store);
const ctx: UiContext = {
  store,
  engine,
  loadFiles: async () => undefined,
  assignTestSignal: () => undefined,
};

const regions = createLayout(document.querySelector('#app') as HTMLElement);
regions.topbar.style.display = 'flex';
regions.topbar.style.alignItems = 'center';
regions.topbar.style.padding = '0 12px';
regions.topbar.style.color = 'var(--text-dim)';
regions.topbar.textContent = 'Screen dev harness. Keys: Q W E R T Y tabs, 1-8 select channel.';
regions.surface.style.display = 'flex';
regions.surface.style.alignItems = 'center';
regions.surface.style.justifyContent = 'center';
regions.surface.style.color = 'var(--text-dim)';
regions.surface.textContent = 'Fader surface (other module)';
mountScreen(regions.screen, ctx);
mountRotary(regions.rotary, ctx);

document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= 8) {
    store.update((d) => {
      d.ui.selected = n - 1;
    });
  }
});

// Expose for Playwright.
(window as unknown as { __dev: { store: Store; engine: FakeEngine } }).__dev = { store, engine };
