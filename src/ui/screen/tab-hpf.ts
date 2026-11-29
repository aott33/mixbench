// HPF tab: In, Freq, Slope (12/18/24 dB/oct) and the response graph. The curve
// comes from the engine so it always matches what the audio does.
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { Canvas2D, cssVar, drawFreqDbGrid, freqToX, gridStyle, plotArea, valToY } from './graph';
import { block, channelOf, el, Widgets, type TabContext, type TabView } from './common';
import { hpfResponse } from '../../audio/dsp/hpf';
import * as P from './params';

const DB_LO = -30;
const DB_HI = 6;
const N_POINTS = 256;

export function createHpfTab(tc: TabContext): TabView {
  const { ctx, channel } = tc;
  const root = el('div', 'screen-body');
  const w = new Widgets(ctx);
  const st = gridStyle();
  const curveCol = cssVar('--scr-curve', '#3ec7c1');
  const fillCol = cssVar('--scr-curve-fill', 'rgba(62,199,193,0.14)');

  // ---- Curve data -----------------------------------------------------------
  const freqs = new Float32Array(N_POINTS);
  const outDb = new Float32Array(N_POINTS);
  for (let i = 0; i < N_POINTS; i++) freqs[i] = 20 * Math.pow(1000, i / (N_POINTS - 1));
  let curveKey = '';
  let hpfFreq = 80;
  let hpfOn = false;
  let slope = 12;

  // ---- Graph ----------------------------------------------------------------
  const gb = block(root, 'High-pass filter', { grow: true });
  const legend = el('div', 'blk-hint', gb.head);
  legend.textContent = 'Removes rumble, stage noise and mic handling below the cutoff.';
  const graphWrap = el('div', 'graph-wrap', gb.el);
  const graph = new Canvas2D(graphWrap, 'graph');
  graph.onDraw((g, gw, gh) => {
    const p = plotArea(gw, gh, { l: 30, r: 12, t: 8, b: 16 });
    drawFreqDbGrid(g, p, DB_LO, DB_HI, 6, st);
    g.save();
    g.beginPath();
    g.rect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
    g.clip();
    g.beginPath();
    for (let i = 0; i < N_POINTS; i++) {
      const x = p.x0 + ((p.x1 - p.x0) * i) / (N_POINTS - 1);
      const y = valToY(outDb[i] ?? 0, DB_LO, DB_HI, p.y0, p.y1);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.lineWidth = 2.5;
    g.strokeStyle = hpfOn ? curveCol : st.text;
    g.globalAlpha = hpfOn ? 1 : 0.5;
    if (!hpfOn) g.setLineDash([5, 4]);
    g.stroke();
    g.setLineDash([]);
    if (hpfOn) {
      g.lineTo(p.x1, valToY(0, DB_LO, DB_HI, p.y0, p.y1));
      g.lineTo(p.x1, p.y1);
      g.lineTo(p.x0, p.y1);
      g.closePath();
      g.fillStyle = fillCol;
      g.fill();
    }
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
    g.save();
    g.font = `bold 10px ${cssVar('--font', 'sans-serif')}`;
    g.fillStyle = st.text;
    g.textAlign = 'right';
    g.textBaseline = 'top';
    g.fillText(hpfOn ? `${slope} dB/oct` : 'HPF OUT', p.x1 - 4, p.y0 + 4);
    g.restore();
  });

  // ---- Parameters -----------------------------------------------------------
  const pb = block(root, 'HPF', { width: 236 });
  w.toggle(P.hpfOn(channel), pb.head);
  const grid = el('div', 'params-grid cols-2', pb.el);
  w.box(P.hpfFreq(channel), grid);
  w.box(P.hpfSlope(channel), grid);
  const choice = w.choice(P.hpfSlopeChoice(channel), grid);
  choice.el.style.gridColumn = '1 / -1';
  const hint = el('div', 'blk-hint', pb.el);
  hint.textContent =
    'Vocals: raise the cutoff until the voice thins out, then back off (typically 80 to 150 Hz). ' +
    'Steeper slopes cut more just below the cutoff and leave more just above it.';

  function recompute(state: Readonly<AppState>): void {
    const c = channelOf(state, channel);
    if (!c) return;
    const key = JSON.stringify(c.hpf);
    if (key === curveKey) return;
    curveKey = key;
    hpfFreq = c.hpf.freq;
    hpfOn = c.hpf.on;
    slope = c.hpf.slope;
    try {
      if (c.hpf.on) ctx.engine.getHpfResponse(channel, freqs, outDb);
      // While out the engine reports 0 dB; preview the would-be curve (dashed)
      // with the same maths the engine uses, so the two never disagree.
      else hpfResponse(true, c.hpf.freq, c.hpf.slope, freqs, outDb);
    } catch {
      outDb.fill(0);
    }
    graph.invalidate();
  }

  const view: TabView = {
    el: root,
    update(state: Readonly<AppState>) {
      w.refresh(state);
      recompute(state);
    },
    frame(_meters: MeterSnapshot) {
      // Nothing live on this tab.
    },
    destroy() {
      w.destroy();
      graph.destroy();
      root.remove();
    },
  };
  view.update(ctx.store.get());
  return view;
}
