// Signal-chain column of the processing screen: one touchable block per page with a mini live view.
import type { AppState, ChannelState, CompState, ScreenTab, SourceKind } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { gainComputer } from '../../audio/dsp/math';
import type { UiContext } from '../context';
import { toMeter } from '../meterscale';
import { drawMeterBar } from '../widgets/meter';
import { Canvas2D, cssVar, freqToX, valToX, valToY } from './graph';
import { el } from './common';
import { fmtDbSigned, fmtFreq, freqUnit } from './params';
import { gateTransfer } from './tab-gate';
import { bankOf, bankSlots, layerName, layerRangeLabel } from '../../state/layers';

export interface ChainBlockDef {
  id: ChainBlockId;
  label: string;
  /** Page opened by touching the block; null for display-only blocks. */
  tab: ScreenTab | null;
  /** Keyboard key, named in the block's accessible name. */
  key?: string;
}

export type ChainBlockId = 'overview' | 'name' | 'source' | 'hpf' | 'gate' | 'insert' | 'peq' | 'comp' | 'pan';

/** The overview key, then the blocks in signal order. Keys O and Q W E R T mirror the page keys. */
export const CHAIN_BLOCKS: readonly ChainBlockDef[] = [
  { id: 'overview', label: 'Overview', tab: 'overview', key: 'O' },
  { id: 'name', label: 'Name', tab: 'preamp' },
  { id: 'source', label: 'Local', tab: 'preamp', key: 'Q' },
  { id: 'hpf', label: 'HPF', tab: 'hpf', key: 'W' },
  { id: 'gate', label: 'Gate', tab: 'gate', key: 'E' },
  { id: 'insert', label: 'Insert', tab: null },
  { id: 'peq', label: 'PEQ', tab: 'peq', key: 'R' },
  { id: 'comp', label: 'Comp', tab: 'comp', key: 'T' },
  { id: 'pan', label: 'Pan', tab: null },
];

/** Which block is lit for a page. */
export function chainBlockForTab(tab: ScreenTab): ChainBlockId | null {
  switch (tab) {
    case 'preamp':
      return 'source';
    case 'hpf':
    case 'gate':
    case 'peq':
    case 'comp':
    case 'overview':
      return tab;
    case 'library':
      return null;
  }
}

/** Comp block summary: detector, plus the parallel Mix when it is below 100 %. */
export function compChainText(comp: Readonly<CompState>): string {
  const det = comp.detector === 'rms' ? 'RMS' : 'Peak';
  return comp.mix < 100 ? `${det} Mix ${Math.round(comp.mix)}%` : det;
}

/** Short source word for the source block's label ("Local 17" style). */
export function sourceWord(kind: SourceKind): string {
  switch (kind) {
    case 'none':
      return 'No source';
    case 'stem':
      return 'Stem';
    case 'pink':
      return 'Pink';
    case 'sine':
      return 'Sine';
    case 'sweep':
      return 'Sweep';
  }
}

/** Is the block switched out (bypassed) for this channel? Preamp/name/pan/insert never are. */
export function chainBlockOut(c: ChannelState, id: ChainBlockId): boolean {
  switch (id) {
    case 'hpf':
      return !c.hpf.on;
    case 'gate':
      return !c.gate.on;
    case 'peq':
      return !c.peq.on;
    case 'comp':
      return !c.comp.on;
    default:
      return false;
  }
}

const N_CURVE = 64;

interface BlockEls {
  def: ChainBlockDef;
  btn: HTMLButtonElement;
  val: HTMLElement | null;
  thumb: Canvas2D | null;
}

export interface Chain {
  readonly el: HTMLElement;
  update(state: Readonly<AppState>): void;
  frame(meters: MeterSnapshot, state: Readonly<AppState>): void;
  destroy(): void;
}

export function createChain(ctx: UiContext): Chain {
  const root = el('div', 'scr-chain');
  root.setAttribute('role', 'tablist');
  root.setAttribute('aria-label', 'Processing blocks');
  root.dataset['testid'] = 'chain';

  const curveCol = cssVar('--scr-curve', '#e9c84a');
  const dim = cssVar('--text-dim', '#9aa1ab');
  const grid = cssVar('--scr-grid-strong', '#2e3542');
  const panCol = cssVar('--accent', '#3ec7c1');

  const blocks = new Map<ChainBlockId, BlockEls>();
  for (const def of CHAIN_BLOCKS) {
    const btn = el('button', `chain-blk chain-${def.id}`, root);
    btn.type = 'button';
    btn.dataset['block'] = def.id;
    if (def.tab) btn.dataset['tab'] = def.tab;
    btn.setAttribute('role', 'tab');
    if (def.tab) {
      btn.setAttribute('aria-label', `${def.label === 'Local' ? 'Preamp' : def.label} page${def.key ? ` (${def.key})` : ''}`);
      btn.addEventListener('click', () => {
        ctx.store.update((d) => {
          d.ui.tab = def.tab!;
          d.ui.screen = 'processing';
          // From the mix strip a block is a jump into the processing view.
          if (d.ui.viewMode === 'mix') d.ui.viewMode = 'process';
        });
      });
    } else {
      btn.classList.add('is-static');
      btn.tabIndex = -1;
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('aria-label', def.id === 'insert' ? 'Insert (not in Mixbench yet)' : 'Pan');
    }
    let val: HTMLElement | null = null;
    let thumb: Canvas2D | null = null;
    if (def.tab) {
      // Mix view shows the column as a row of page chips; this is the chip text.
      const chip = el('span', 'chain-chip', btn);
      chip.textContent = def.label === 'Local' ? 'Preamp' : def.label;
    }
    if (def.id === 'name') {
      val = el('span', 'chain-name', btn);
    } else {
      const head = el('span', 'chain-head', btn);
      const lbl = el('span', 'chain-lbl', head);
      lbl.textContent = def.label;
      if (def.id === 'source') {
        lbl.classList.add('chain-lbl-source');
        // Pad / Pol flags live in the heading row so nothing is drawn over the knob.
        const flags = el('span', 'chain-flags', head);
        for (const f of ['pad', 'pol']) {
          const s = el('span', 'chain-flag', flags);
          s.dataset['flag'] = f;
          s.textContent = f === 'pad' ? 'Pad' : 'Pol';
        }
      }
      val = el('span', 'chain-val', head);
      if (def.id !== 'insert' && def.id !== 'overview') {
        const wrap = el('span', 'chain-thumb', btn);
        thumb = new Canvas2D(wrap, 'chain-canvas');
      }
    }
    blocks.set(def.id, { def, btn, val, thumb });
  }

  // ---- Curve data (recomputed on state change) --------------------------------
  const freqs = new Float32Array(N_CURVE);
  for (let i = 0; i < N_CURVE; i++) freqs[i] = 20 * Math.pow(1000, i / (N_CURVE - 1));
  const eqDb = new Float32Array(N_CURVE);
  const hpfDb = new Float32Array(N_CURVE);
  const bandDb = [0, 1, 2, 3].map(() => new Float32Array(N_CURVE));
  let eqKey = '';
  let hpfKey = '';
  let ch: ChannelState | null = null;
  let inPeak = -120;
  let inHold = -120;
  let gateGr = 0;
  let gateIn = -120;
  let compGr = 0;
  let compIn = -120;

  const b = (id: ChainBlockId): BlockEls => blocks.get(id)!;

  // ---- Thumbnails -------------------------------------------------------------
  function curvePath(g: CanvasRenderingContext2D, data: Float32Array, w: number, h: number, lo: number, hi: number): void {
    g.beginPath();
    for (let i = 0; i < N_CURVE; i++) {
      const x = (w * i) / (N_CURVE - 1);
      const y = valToY(data[i] ?? 0, lo, hi, 2, h - 2);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
  }
  function zeroLine(g: CanvasRenderingContext2D, w: number, y: number): void {
    g.strokeStyle = grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, Math.round(y) + 0.5);
    g.lineTo(w, Math.round(y) + 0.5);
    g.stroke();
  }
  /** Tiny vertical meter (console units) in the right part of a thumbnail. */
  function miniMeter(g: CanvasRenderingContext2D, x: number, w: number, h: number, peakDbfs: number, holdDbfs: number): void {
    drawMeterBar(g, x, 2, w, h - 4, toMeter(peakDbfs), toMeter(holdDbfs));
  }
  /** Tiny GR meter: fills downwards from the top, amber. */
  function miniGr(g: CanvasRenderingContext2D, x: number, w: number, h: number, grDb: number): void {
    g.fillStyle = '#1b1e23';
    g.fillRect(x, 2, w, h - 4);
    const t = Math.min(1, Math.max(0, -grDb / 30));
    g.fillStyle = cssVar('--accent-2', '#f2a541');
    g.fillRect(x, 2, w, Math.round(t * (h - 4)));
  }

  b('source').thumb!.onDraw((g, w, h) => {
    if (!ch) return;
    // Gain knob (270 degree arc, 0 to 60 dB) when the block is tall enough.
    if (h >= 18) {
      const r = Math.min(h / 2 - 3, 14);
      const cx = r + 4;
      const cy = h / 2;
      const start = Math.PI * 0.75;
      const end = Math.PI * 2.25;
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.strokeStyle = '#30353e';
      g.beginPath();
      g.arc(cx, cy, r, start, end);
      g.stroke();
      const t = Math.min(1, Math.max(0, ch.preamp.gainDb / 60));
      g.strokeStyle = curveCol;
      g.beginPath();
      g.arc(cx, cy, r, start, start + t * (end - start));
      g.stroke();
      g.lineWidth = 2;
      g.strokeStyle = '#e6e8eb';
      const a = start + t * (end - start);
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7));
      g.lineTo(cx + Math.cos(a) * (r - 2), cy + Math.sin(a) * (r - 2));
      g.stroke();
    }
    // Input meter at the right edge.
    miniMeter(g, w - 8, 6, h, inPeak, inHold);
  });

  b('hpf').thumb!.onDraw((g, w, h) => {
    if (!ch) return;
    zeroLine(g, w, valToY(0, -30, 6, 2, h - 2));
    curvePath(g, hpfDb, w, h, -30, 6);
    g.lineWidth = 1.5;
    g.strokeStyle = ch.hpf.on ? curveCol : dim;
    g.stroke();
    if (ch.hpf.on) {
      const z = valToY(0, -30, 6, 2, h - 2);
      g.lineTo(w, z);
      g.lineTo(0, z);
      g.closePath();
      g.fillStyle = cssVar('--scr-hpf', '#3fb950');
      g.globalAlpha = 0.6;
      g.fill();
      g.globalAlpha = 1;
    }
  });

  b('gate').thumb!.onDraw((g, w, h) => {
    if (!ch) return;
    const pw = w - 18;
    g.save();
    g.beginPath();
    g.rect(0, 0, pw, h);
    g.clip();
    g.strokeStyle = grid;
    g.setLineDash([2, 2]);
    g.beginPath();
    g.moveTo(0, h - 2);
    g.lineTo(pw, 2);
    g.stroke();
    g.setLineDash([]);
    g.beginPath();
    const n = 40;
    for (let i = 0; i <= n; i++) {
      const x = -80 + (100 * i) / n;
      const y = gateTransfer(x, ch.gate.thresholdDb, ch.gate.depthDb);
      const px = valToX(x, -80, 20, 1, pw - 1);
      const py = valToY(y, -100, 20, 2, h - 2);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.lineWidth = 1.5;
    g.strokeStyle = ch.gate.on ? curveCol : dim;
    g.stroke();
    g.restore();
    miniMeter(g, pw + 4, 5, h, gateIn, -Infinity);
    miniGr(g, pw + 12, 5, h, ch.gate.on ? gateGr : 0);
  });

  b('peq').thumb!.onDraw((g, w, h) => {
    if (!ch) return;
    const zy = valToY(0, -15, 15, 2, h - 2);
    zeroLine(g, w, zy);
    if (ch.peq.on) {
      g.globalAlpha = 0.45;
      bandDb.forEach((db, i) => {
        curvePath(g, db, w, h, -15, 15);
        g.lineTo(w, zy);
        g.lineTo(0, zy);
        g.closePath();
        g.fillStyle = cssVar(`--band-${i + 1}`, '#fff');
        g.fill();
      });
      g.globalAlpha = 1;
    }
    curvePath(g, eqDb, w, h, -15, 15);
    g.lineWidth = 1.5;
    g.strokeStyle = ch.peq.on ? curveCol : dim;
    g.stroke();
    ch.peq.bands.forEach((band, i) => {
      const x = freqToX(band.freq, 0, w);
      const y = valToY(band.type === 'hpf' || band.type === 'lpf' ? 0 : band.gainDb, -15, 15, 2, h - 2);
      g.fillStyle = cssVar(`--band-${i + 1}`, '#fff');
      g.fillRect(x - 2, y - 2, 4, 4);
    });
  });

  b('comp').thumb!.onDraw((g, w, h) => {
    if (!ch) return;
    const pw = w - 18;
    const knee = ch.comp.knee === 'soft' ? 6 : 0;
    g.save();
    g.beginPath();
    g.rect(0, 0, pw, h);
    g.clip();
    g.strokeStyle = grid;
    g.setLineDash([2, 2]);
    g.beginPath();
    g.moveTo(0, h - 2);
    g.lineTo(pw, 2);
    g.stroke();
    g.setLineDash([]);
    g.beginPath();
    const n = 40;
    for (let i = 0; i <= n; i++) {
      const x = -60 + (80 * i) / n;
      const y = gainComputer(x, ch.comp.thresholdDb, ch.comp.ratio, knee);
      const px = valToX(x, -60, 20, 1, pw - 1);
      const py = valToY(y, -60, 20, 2, h - 2);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.lineWidth = 1.5;
    g.strokeStyle = ch.comp.on ? curveCol : dim;
    g.stroke();
    g.restore();
    miniMeter(g, pw + 4, 5, h, compIn, -Infinity);
    miniGr(g, pw + 12, 5, h, ch.comp.on ? compGr : 0);
  });

  b('pan').thumb!.onDraw((g, w, h) => {
    if (!ch) return;
    const r = Math.max(1, Math.min(w / 2 - 4, h - 6));
    const cx = w / 2;
    const cy = h - 3;
    g.lineWidth = 3;
    g.lineCap = 'round';
    g.strokeStyle = '#30353e';
    g.beginPath();
    g.arc(cx, cy, r, Math.PI, Math.PI * 2);
    g.stroke();
    const a = Math.PI * 1.5 + (ch.pan * Math.PI) / 2;
    g.strokeStyle = panCol;
    g.beginPath();
    if (ch.pan >= 0) g.arc(cx, cy, r, Math.PI * 1.5, a);
    else g.arc(cx, cy, r, a, Math.PI * 1.5);
    g.stroke();
    g.strokeStyle = '#e6e8eb';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1));
    g.stroke();
    g.font = `11px ${cssVar('--mono', 'monospace')}`;
    g.fillStyle = dim;
    g.textBaseline = 'bottom';
    g.textAlign = 'left';
    g.fillText('L', 1, h);
    g.textAlign = 'right';
    g.fillText('R', w - 1, h);
  });

  // ---- State -> DOM ------------------------------------------------------------
  let textKey = '';
  let activeKey = '';
  function update(state: Readonly<AppState>): void {
    const c = state.mix.channels[state.ui.selected];
    if (!c) return;
    const chChanged = ch?.id !== c.id;
    ch = c;
    const key = JSON.stringify([c.id, c.name, c.color, c.source, c.preamp, c.hpf, c.gate.on, c.peq.on, c.comp.on, c.comp.detector, c.comp.mix]);
    if (key !== textKey) {
      textKey = key;
      const name = b('name');
      name.val!.textContent = c.name;
      name.btn.style.setProperty('--ch', c.color);
      name.btn.setAttribute('aria-label', `${c.name}: channel ${c.id + 1}`);
      const src = b('source');
      src.btn.querySelector('.chain-lbl')!.textContent = c.source === 'none' ? 'No source' : `Local ${c.id + 1}`;
      src.val!.textContent = `${fmtDbSigned(c.preamp.gainDb, 1)} dB`;
      src.btn.querySelector('[data-flag="pad"]')!.classList.toggle('is-on', c.preamp.pad);
      src.btn.querySelector('[data-flag="pol"]')!.classList.toggle('is-on', c.preamp.polarity);
      src.btn.setAttribute('aria-label', `Preamp page (Q): ${sourceWord(c.source)}${c.stemId ? ` ${c.stemId}` : ''}`);
      b('hpf').val!.textContent = `${fmtFreq(c.hpf.freq)}${freqUnit(c.hpf.freq)}`;
      b('comp').val!.textContent = compChainText(c.comp);
      b('gate').val!.textContent = c.gate.on ? 'In' : 'Out';
      b('peq').val!.textContent = c.peq.on ? 'In' : 'Out';
      b('pan').val!.textContent = 'MainLR';
      for (const blk of blocks.values()) blk.btn.classList.toggle('is-out', chainBlockOut(c, blk.def.id));
    }
    // Overview key: the bank it would show ("A 1-8").
    const ref = bankOf(state.mix.layers, state.ui.layer, c.id);
    const bank = `${layerName(ref.layer)} ${layerRangeLabel(bankSlots(state.mix.layers, ref))}`;
    const ov = b('overview').val!;
    if (ov.textContent !== bank) ov.textContent = bank;
    const ak = `${state.ui.tab}|${state.ui.screen}`;
    if (ak !== activeKey) {
      activeKey = ak;
      const active = state.ui.screen === 'processing' ? chainBlockForTab(state.ui.tab) : null;
      for (const blk of blocks.values()) {
        const on = blk.def.id === active || (active === 'source' && blk.def.id === 'name');
        blk.btn.classList.toggle('is-active', on);
        blk.btn.setAttribute('aria-selected', String(on));
      }
    }
    const ek = JSON.stringify(c.peq);
    if (ek !== eqKey || chChanged) {
      eqKey = ek;
      try {
        ctx.engine.getEqResponse(c.id, freqs, eqDb);
        bandDb.forEach((arr, i) => ctx.engine.getBandResponse(c.id, i, freqs, arr));
      } catch {
        eqDb.fill(0);
        for (const arr of bandDb) arr.fill(0);
      }
      b('peq').thumb?.invalidate();
    }
    const hk = JSON.stringify(c.hpf);
    if (hk !== hpfKey || chChanged) {
      hpfKey = hk;
      try {
        ctx.engine.getHpfResponse(c.id, freqs, hpfDb);
      } catch {
        hpfDb.fill(0);
      }
      b('hpf').thumb?.invalidate();
    }
    b('source').thumb?.invalidate();
    b('pan').thumb?.invalidate();
    b('gate').thumb?.invalidate();
    b('comp').thumb?.invalidate();
  }

  function frame(meters: MeterSnapshot, state: Readonly<AppState>): void {
    const m = meters.channels[state.ui.selected];
    if (!m || !ch) return;
    inPeak = m.inPeakDb;
    inHold = m.inHoldDb;
    gateIn = m.inPeakDb;
    gateGr = m.gateGrDb;
    compIn = m.compInDb;
    compGr = Math.min(0, m.compGrDb);
    b('source').thumb?.render();
    b('gate').thumb?.render();
    b('comp').thumb?.render();
  }

  return {
    el: root,
    update,
    frame,
    destroy() {
      for (const blk of blocks.values()) blk.thumb?.destroy();
      root.remove();
    },
  };
}
