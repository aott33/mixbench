// Gate tab: transfer graph with live dot, open LED, GR bar, and parameters.
// Levels on this tab are console units (0 = -18 dBFS, +18 = full scale), the
// same scale as the meters and the threshold.
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { Canvas2D, cssVar, drawLinGrid, gridStyle, meterColours, plotArea, valToX, valToY } from './graph';
import { addResetButton, block, channelOf, el, metersOf, outNotice, Widgets, type TabContext, type TabView } from './common';
import { toMeter } from '../meterscale';
import * as P from './params';

const X_LO = -80;
const X_HI = 20;
/** GR meter bottom, as on the console's gate GR meter. */
const GR_MIN = -30;
const Y_LO = -100;

/** Static gate transfer: below threshold the output drops by `depth`, with a small 4 dB transition. */
export function gateTransfer(x: number, thr: number, depth: number): number {
  const k = 4;
  if (x >= thr) return x;
  if (x <= thr - k) return x - depth;
  const t = (thr - x) / k; // 0..1
  return x - depth * t;
}

export function createGateTab(tc: TabContext): TabView {
  const { ctx, channel } = tc;
  const root = el('div', 'screen-body');
  const w = new Widgets(ctx);
  const st = gridStyle();
  const mc = meterColours();
  const curveCol = cssVar('--scr-curve', '#3ec7c1');
  const dotCol = cssVar('--scr-dot', '#ffffff');

  // ---- Transfer graph -------------------------------------------------------
  const gb = block(root, 'Transfer', { grow: true });
  const gw = el('div', 'graph-wrap', gb.el);
  const graph = new Canvas2D(gw, 'graph');
  const notice = outNotice(gw, 'Gate');
  let thr = -40;
  let depth = 40;
  let on = false;
  let dotIn = -120;
  let dotGr = 0;
  let open = false;
  graph.onDraw((g, cw, ch) => {
    const p = plotArea(cw, ch, { l: 30, r: 10, t: 8, b: 16 });
    drawLinGrid(g, p, X_LO, X_HI, 20, st, 1, [Y_LO, X_HI]);
    g.save();
    g.beginPath();
    g.rect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
    g.clip();
    // Unity reference
    g.strokeStyle = st.gridStrong;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(valToX(X_LO, X_LO, X_HI, p.x0, p.x1), valToY(X_LO, Y_LO, X_HI, p.y0, p.y1));
    g.lineTo(valToX(X_HI, X_LO, X_HI, p.x0, p.x1), valToY(X_HI, Y_LO, X_HI, p.y0, p.y1));
    g.stroke();
    g.setLineDash([]);
    // Curve
    const n = Math.floor(p.x1 - p.x0);
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const x = X_LO + ((X_HI - X_LO) * i) / n;
      const y = gateTransfer(x, thr, depth);
      const px = valToX(x, X_LO, X_HI, p.x0, p.x1);
      const py = valToY(y, Y_LO, X_HI, p.y0, p.y1);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.lineWidth = 2;
    g.strokeStyle = on ? curveCol : st.text;
    g.globalAlpha = on ? 1 : 0.5;
    g.stroke();
    g.globalAlpha = 1;
    // Threshold marker
    const tx = Math.round(valToX(thr, X_LO, X_HI, p.x0, p.x1)) + 0.5;
    g.strokeStyle = on ? curveCol : st.text;
    g.globalAlpha = 0.6;
    g.setLineDash([2, 3]);
    g.beginPath();
    g.moveTo(tx, p.y0);
    g.lineTo(tx, p.y1);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    // Live dot
    if (dotIn > X_LO - 10) {
      const dx = valToX(dotIn, X_LO, X_HI, p.x0, p.x1);
      const dy = valToY(dotIn + dotGr, Y_LO, X_HI, p.y0, p.y1);
      g.fillStyle = dotCol;
      g.beginPath();
      g.arc(dx, dy, 4, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = open ? mc.green : mc.red;
      g.lineWidth = 2;
      g.stroke();
    }
    g.restore();
    g.save();
    g.font = `bold 11px ${cssVar('--font', 'sans-serif')}`;
    g.fillStyle = st.text;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText(on ? 'IN dB → OUT dB' : 'GATE OUT', p.x0 + 4, p.y0 + 4);
    g.restore();
  });

  // ---- Status block: LED + GR bar -------------------------------------------
  const sb = block(root, 'Status', { width: 104 });
  const led = el('div', 'led', sb.el);
  led.textContent = 'Open';
  const grWrap = el('div', 'meter-wrap blk-fill', sb.el);
  const grMeter = new Canvas2D(grWrap, 'graph');
  const grCap = el('div', 'meter-readout', sb.el);
  grCap.textContent = 'GR 0 dB';
  let gr = 0;
  grMeter.onDraw((g, cw, ch) => {
    const x = 8;
    const barW = Math.max(8, cw - 8 - 26);
    const h = ch - 16;
    const y = 8;
    g.fillStyle = mc.bg;
    g.fillRect(x, y, barW, h);
    // GR grows downwards from the top (0 dB).
    const t = Math.min(1, Math.max(0, gr / GR_MIN));
    g.fillStyle = cssVar('--accent-2', '#f2a541');
    g.fillRect(x, y, barW, Math.round(t * h));
    g.font = mc.font;
    g.fillStyle = mc.text;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const tick of [0, -5, -10, -15, -20, -25, -30]) {
      g.fillText(String(tick), x + barW + 4, y + (tick / GR_MIN) * h);
    }
  });

  // ---- Parameters -----------------------------------------------------------
  const pb = block(root, 'Gate', { width: 236 });
  addResetButton(pb, ctx, channel, 'gate');
  w.toggle(P.gateOn(channel), pb.head);
  const grid = el('div', 'params-grid cols-2', pb.el);
  w.box(P.gateThreshold(channel), grid);
  w.box(P.gateDepth(channel), grid);
  w.box(P.gateAttack(channel), grid);
  w.box(P.gateHold(channel), grid);
  w.box(P.gateRelease(channel), grid);
  const hint = el('div', 'blk-hint', pb.el);
  hint.textContent = 'Signal below threshold is turned down by Depth. Hold keeps it open after the signal drops. Threshold is on the meter scale (0 = meter 0).';

  let lastOpen: boolean | null = null;
  let lastCap = '';
  const view: TabView = {
    el: root,
    update(state: Readonly<AppState>) {
      w.refresh(state);
      const c = channelOf(state, channel);
      if (!c) return;
      notice.update(c.gate);
      if (c.gate.thresholdDb !== thr || c.gate.depthDb !== depth || c.gate.on !== on) {
        thr = c.gate.thresholdDb;
        depth = c.gate.depthDb;
        on = c.gate.on;
        graph.invalidate();
      }
    },
    frame(meters: MeterSnapshot) {
      const m = metersOf(meters, channel);
      if (!m) return;
      dotIn = toMeter(m.inPeakDb);
      dotGr = m.gateGrDb;
      gr = m.gateGrDb;
      open = m.gateOpen;
      graph.render();
      grMeter.render();
      if (open !== lastOpen) {
        lastOpen = open;
        led.classList.toggle('is-on', open);
      }
      const cap = `GR ${gr <= -0.05 ? gr.toFixed(0) : '0'} dB`;
      if (cap !== lastCap) {
        lastCap = cap;
        grCap.textContent = cap;
      }
    },
    destroy() {
      w.destroy();
      notice.destroy();
      graph.destroy();
      grMeter.destroy();
      root.remove();
    },
  };
  view.update(ctx.store.get());
  return view;
}
