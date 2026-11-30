// Dev harness: surface + topbar + keyboard against a fake engine with animated meters.
// Open /src/ui/surface/dev.html with `vite`. Not part of the production bundle.
import '../styles.css';
import { createLayout } from '../layout';
import { Store } from '../../state/store';
import { defaultAppState, NUM_CHANNELS, type AppState } from '../../state/model';
import type { ChannelMeters, EngineApi, MeterSnapshot, StemInfo } from '../../audio/types';
import type { UiContext } from '../context';
import { faderPosToDb } from '../../audio/dsp/math';
import { mountSurface } from './surface';
import { mountTopbar } from './topbar';
import { installKeyboard } from './keyboard';

function emptyChannelMeters(): ChannelMeters {
  return {
    inPeakDb: -Infinity,
    inHoldDb: -Infinity,
    inRmsDb: -Infinity,
    outPeakDb: -Infinity, outRmsDb: -Infinity,
    compInDb: -Infinity,
    compGrDb: 0,
    gateOpen: true,
    gateGrDb: 0,
  };
}

class FakeEngine implements EngineApi {
  started = false;
  readonly meters: MeterSnapshot = {
    channels: Array.from({ length: NUM_CHANNELS }, emptyChannelMeters),
    mainPeakDb: [-Infinity, -Infinity],
    mainHoldDb: [-Infinity, -Infinity],
    mainRmsDb: [-Infinity, -Infinity],
    paflPeakDb: [-120, -120],
    paflHoldDb: [-120, -120],
    paflActive: false,
    fxPeakDb: [-120, -120],
    fxHoldDb: [-120, -120],
  };
  private pos = 0;
  private lastT = performance.now();
  private readonly level = new Float64Array(NUM_CHANNELS).fill(-40);
  private readonly holdUntil = new Float64Array(NUM_CHANNELS);
  private readonly mainHoldUntil = [0, 0];

  constructor(private readonly store: Store) {
    const tick = (): void => {
      this.step();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  async start(): Promise<void> {
    this.started = true;
  }

  async loadFiles(files: File[]): Promise<StemInfo[]> {
    return files.map((f, i) => ({
      id: `stem-${i}`,
      fileName: f.name,
      channels: /keys|pad|ovh|room|synth/i.test(f.name) ? 2 : 1,
      duration: 214,
      peakDb: -3,
    }));
  }

  position(): number {
    return this.pos;
  }

  seek(seconds: number): void {
    this.pos = Math.max(0, seconds);
  }

  getEqResponse(_channel: number, _freqs: Float32Array, outDb: Float32Array): void {
    outDb.fill(0);
  }
  getBandResponse(_channel: number, _band: number, _freqs: Float32Array, outDb: Float32Array): void {
    outDb.fill(0);
  }
  getHpfResponse(_channel: number, _freqs: Float32Array, outDb: Float32Array): void {
    outDb.fill(0);
  }
  getSpectrum(_channel: number, _outDb: Float32Array): boolean {
    return false;
  }
  spectrumBinHz(): number {
    return 48000 / 8192;
  }
  releaseSpectrum(): void {}

  private step(): void {
    const now = performance.now();
    const dt = (now - this.lastT) / 1000;
    this.lastT = now;
    const st = this.store.get();
    if (st.transport.playing && st.transport.duration > 0) {
      this.pos += dt;
      if (this.pos >= st.transport.duration) this.pos = st.transport.loop ? 0 : st.transport.duration;
      if (!st.transport.loop && this.pos >= st.transport.duration) {
        this.store.update((d) => (d.transport.playing = false));
      }
    }
    let mainL = -Infinity;
    let mainR = -Infinity;
    let anyPafl = false;
    for (let i = 0; i < NUM_CHANNELS; i++) {
      const ch = st.mix.channels[i]!;
      const m = this.meters.channels[i]!;
      anyPafl ||= ch.pafl;
      if (ch.source === 'none' || !st.transport.playing) {
        m.inPeakDb = -Infinity;
        m.outPeakDb = -Infinity;
        if (now > this.holdUntil[i]!) m.inHoldDb = -Infinity;
        continue;
      }
      // Random walk around a per-channel centre, with occasional transients.
      const centre = -22 + ((i * 7) % 12) - 6 + ch.preamp.gainDb;
      let l = this.level[i]! + (Math.random() - 0.5) * 6;
      if (Math.random() < 0.04) l += 12 + Math.random() * 10;
      l = l * 0.75 + centre * 0.25;
      this.level[i] = l;
      m.inPeakDb = l;
      if (l >= m.inHoldDb || now > this.holdUntil[i]!) {
        m.inHoldDb = l;
        this.holdUntil[i] = now + 1500;
      }
      const fdb = faderPosToDb(ch.fader);
      const out = ch.mute || !Number.isFinite(fdb) ? -Infinity : l + fdb;
      m.outPeakDb = out;
      if (Number.isFinite(out)) {
        const panL = Math.min(1, 1 - ch.pan);
        const panR = Math.min(1, 1 + ch.pan);
        mainL = 20 * Math.log10(Math.pow(10, mainL / 20) + Math.pow(10, out / 20) * panL * 0.5);
        mainR = 20 * Math.log10(Math.pow(10, mainR / 20) + Math.pow(10, out / 20) * panR * 0.5);
      }
    }
    const mdb = faderPosToDb(st.mix.main.fader);
    const main: [number, number] = st.mix.main.mute || !Number.isFinite(mdb) ? [-Infinity, -Infinity] : [mainL + mdb, mainR + mdb];
    this.meters.mainPeakDb = main;
    for (let k = 0; k < 2; k++) {
      const v = main[k]!;
      if (v >= this.meters.mainHoldDb[k]! || now > this.mainHoldUntil[k]!) {
        this.meters.mainHoldDb[k] = v;
        this.mainHoldUntil[k] = now + 1500;
      }
    }
    this.meters.paflActive = anyPafl;
  }
}

// ---- seed a demo state ----
const state: AppState = defaultAppState();
const names: Array<[string, boolean]> = [
  ['Kick', false],
  ['Snare', false],
  ['OH', true],
  ['Bass', false],
  ['Keys', true],
  ['Ac Gtr', false],
  ['Vox 1', false],
  ['Vox 2', false],
  ['E Gtr', false],
  ['Pad', true],
];
names.forEach(([n, stereo], i) => {
  const ch = state.mix.channels[i]!;
  ch.name = n;
  ch.source = 'stem';
  ch.stemId = `stem-${i}`;
  ch.stereo = stereo;
  ch.fader = 0.75 - (i % 3) * 0.06;
  ch.pan = i === 2 ? -0.3 : i === 4 ? 0.3 : 0;
});
state.mix.channels[5]!.mute = true;
state.mix.channels[12]!.source = 'pink';
state.mix.channels[12]!.name = 'Pink';
state.mix.channels[12]!.fader = 0.6;
state.transport.duration = 214.3;
state.ui.selected = 6;

const store = new Store(state);
const engine = new FakeEngine(store);
const ctx: UiContext = {
  store,
  engine,
  async loadFiles(files) {
    const stems = await engine.loadFiles(files);
    store.update((d) => {
      stems.forEach((s, i) => {
        const ch = d.mix.channels[i];
        if (!ch) return;
        ch.name = s.fileName.replace(/\.[^.]+$/, '').slice(0, 12);
        ch.source = 'stem';
        ch.stemId = s.id;
        ch.stereo = s.channels === 2;
        ch.fader = 0.75;
      });
      d.transport.duration = Math.max(d.transport.duration, ...stems.map((s) => s.duration));
    });
  },
  assignTestSignal(channel, kind) {
    store.update((d) => {
      const ch = d.mix.channels[channel];
      if (!ch) return;
      ch.source = kind;
      ch.stemId = null;
      ch.stereo = false;
      if (ch.fader === 0) ch.fader = 0.75;
      d.transport.duration = Math.max(d.transport.duration, 30);
    });
  },
};

const root = document.querySelector<HTMLElement>('#app')!;
const regions = createLayout(root);
mountTopbar(regions.topbar, ctx);
mountSurface({ surface: regions.surface, master: regions.master }, ctx);
installKeyboard(ctx);

// Placeholder screen so state flow is visible while the real screen is built elsewhere.
const screenInfo = document.createElement('div');
screenInfo.style.cssText = 'padding:16px;font-family:var(--mono);font-size:12px;color:var(--text-dim);line-height:1.8';
regions.screen.appendChild(screenInfo);
regions.rotary.style.cssText += 'display:grid;place-items:center;color:var(--text-dim);font-size:11px';
regions.rotary.textContent = 'rotary';
const renderScreen = (): void => {
  const st = store.get();
  const ch = st.mix.channels[st.ui.selected]!;
  screenInfo.innerHTML =
    `<div style="color:var(--text);font-size:14px">screen placeholder</div>` +
    `selected: Ch ${ch.id + 1} <span style="color:${ch.color}">■</span> ${ch.name}<br>` +
    `tab: ${st.ui.tab}<br>layer: ${st.ui.layer}<br>` +
    `fader: ${ch.fader.toFixed(3)} pan: ${ch.pan.toFixed(2)} mute: ${ch.mute} pafl: ${ch.pafl}<br>` +
    `transport: ${st.transport.playing ? 'playing' : 'stopped'} loop=${st.transport.loop} dur=${st.transport.duration.toFixed(1)}`;
};
renderScreen();
store.subscribe(renderScreen);

// Expose for Playwright poking.
(window as unknown as { __dev: { store: Store; engine: FakeEngine } }).__dev = { store, engine };
