// Preamp tab: gain, pad, polarity, large input meter, and the HPF section
// (in/out, frequency, small response graph), as on the console.
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { Canvas2D, cssVar, drawFreqDbGrid, drawZoneMeter, freqToX, gridStyle, meterColours, plotArea, valToY } from './graph';
import { block, channelOf, el, metersOf, Widgets, type TabContext, type TabView } from './common';
import * as P from './params';

const METER_MIN = -60;
const METER_MAX = 0;

/** Second-order Butterworth high-pass magnitude in dB (Q = 0.707). UI-only approximation. */
function hpfDb(f: number, fc: number): number {
  const r = f / fc;
  const r2 = r * r;
  const q = Math.SQRT1_2;
  const mag = r2 / Math.sqrt((1 - r2) * (1 - r2) + r2 / (q * q));
  return 20 * Math.log10(Math.max(mag, 1e-6));
}

export function createPreampTab(tc: TabContext): TabView {
  const { ctx, channel } = tc;
  const root = el('div', 'screen-body');
  const w = new Widgets(ctx);

  // ---- Preamp block ---------------------------------------------------------
  const pre = block(root, 'Preamp', { width: 226 });
  const grid = el('div', 'params-grid cols-2', pre.el);
  const gainBox = w.box(P.preampGain(channel), grid);
  gainBox.el.style.gridColumn = '1 / -1';
  w.toggle(P.preampPad(channel), grid, 'tg-tall');
  w.toggle(P.preampPolarity(channel), grid, 'tg-tall');
  const hint = el('div', 'blk-hint', pre.el);
  hint.textContent = 'Set gain so peaks land around -18 to -6 dB. Yellow is healthy; red means you are close to clipping.';

  // ---- Input meter block ----------------------------------------------------
  const inBlk = block(root, 'Input', { width: 118 });
  const meterWrap = el('div', 'meter-wrap blk-fill', inBlk.el);
  const meter = new Canvas2D(meterWrap, 'graph');
  const readout = el('div', 'meter-readout', inBlk.el);
  readout.textContent = '-- dB';
  const mc = meterColours();
  let peak = METER_MIN;
  let hold = METER_MIN;
  let clip = false;
  meter.onDraw((g, cw, chh) => {
    const top = 18;
    drawZoneMeter(g, 8, top, cw - 8, chh - top - 4, peak, hold, mc, {
      min: METER_MIN,
      max: METER_MAX,
      yellowFrom: -18,
      redFrom: -6,
      showScale: true,
    });
    // Clip indicator
    g.save();
    g.font = `bold 9px ${cssVar('--font', 'sans-serif')}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const bw = cw - 8 - 26;
    g.fillStyle = clip ? mc.red : cssVar('--panel-3', '#2c313a');
    g.fillRect(8, 2, bw, 12);
    g.fillStyle = clip ? '#fff' : mc.text;
    g.fillText('CLIP', 8 + bw / 2, 8.5);
    g.restore();
  });

  // ---- HPF block ------------------------------------------------------------
  const hpf = block(root, 'High-pass filter', { grow: true });
  w.toggle(P.hpfOn(channel), hpf.head);
  const row = el('div', 'blk-row blk-fill', hpf.el);
  const col = el('div', 'blk-col', row);
  col.style.width = '110px';
  w.box(P.hpfFreq(channel), col);
  const slope = el('div', 'blk-hint', col);
  slope.textContent = '12 dB/oct. Raise it until the source thins out, then back off.';
  const graphWrap = el('div', 'graph-wrap', row);
  const graph = new Canvas2D(graphWrap, 'graph');
  const st = gridStyle();
  const curveCol = cssVar('--scr-curve', '#3ec7c1');
  const fillCol = cssVar('--scr-curve-fill', 'rgba(62,199,193,0.14)');
  let hpfFreq = 80;
  let hpfOn = false;
  graph.onDraw((g, gw, gh) => {
    const p = plotArea(gw, gh, { l: 30, r: 10, t: 8, b: 16 });
    drawFreqDbGrid(g, p, -30, 6, 6, st);
    g.save();
    g.beginPath();
    g.rect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
    g.clip();
    const n = Math.max(2, Math.floor(p.x1 - p.x0));
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const x = p.x0 + ((p.x1 - p.x0) * i) / n;
      const f = 20 * Math.pow(1000, i / n);
      const y = valToY(hpfDb(f, hpfFreq), -30, 6, p.y0, p.y1);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.lineWidth = 2;
    g.strokeStyle = hpfOn ? curveCol : st.text;
    g.globalAlpha = hpfOn ? 1 : 0.5;
    if (!hpfOn) g.setLineDash([4, 4]);
    g.stroke();
    if (hpfOn) {
      g.lineTo(p.x1, valToY(0, -30, 6, p.y0, p.y1));
      g.lineTo(p.x1, p.y1);
      g.lineTo(p.x0, p.y1);
      g.closePath();
      g.fillStyle = fillCol;
      g.fill();
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
    // Cutoff marker
    const cx = Math.round(freqToX(hpfFreq, p.x0, p.x1)) + 0.5;
    g.strokeStyle = hpfOn ? curveCol : st.text;
    g.globalAlpha = 0.6;
    g.setLineDash([2, 3]);
    g.beginPath();
    g.moveTo(cx, p.y0);
    g.lineTo(cx, p.y1);
    g.stroke();
    g.restore();
    if (!hpfOn) {
      g.save();
      g.font = `bold 10px ${cssVar('--font', 'sans-serif')}`;
      g.fillStyle = st.text;
      g.textAlign = 'right';
      g.textBaseline = 'top';
      g.fillText('HPF OUT', p.x1 - 4, p.y0 + 4);
      g.restore();
    }
  });

  let lastReadout = '';
  const view: TabView = {
    el: root,
    update(state: Readonly<AppState>) {
      w.refresh(state);
      const c = channelOf(state, channel);
      if (!c) return;
      if (c.hpf.freq !== hpfFreq || c.hpf.on !== hpfOn) {
        hpfFreq = c.hpf.freq;
        hpfOn = c.hpf.on;
        graph.invalidate();
      }
    },
    frame(meters: MeterSnapshot) {
      const m = metersOf(meters, channel);
      if (!m) return;
      peak = m.inPeakDb;
      hold = m.inHoldDb;
      clip = m.inHoldDb >= -0.1;
      meter.render();
      const txt = hold <= METER_MIN ? '-inf dB' : `${hold.toFixed(1)} dB`;
      if (txt !== lastReadout) {
        lastReadout = txt;
        readout.textContent = txt;
      }
    },
    destroy() {
      w.destroy();
      meter.destroy();
      graph.destroy();
      root.remove();
    },
  };
  view.update(ctx.store.get());
  return view;
}
