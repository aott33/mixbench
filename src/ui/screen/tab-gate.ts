// Gate tab: transfer graph, open LED, GR bar, parameters and side-chain filters. Levels are console meter units.
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { Canvas2D, cssVar, drawLinGrid, gridStyle, meterColours, plotArea, valToX, valToY } from './graph';
import { addLearnKey, addResetButton, block, channelOf, el, metersOf, outNotice, Widgets, type TabContext, type TabView } from './common';
import { toMeter } from '../meterscale';
import * as P from './params';
import { addLibraryKey } from '../library/library';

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

  const gb = block(root, 'Gate', { grow: true });
  addLearnKey(gb, 'gate');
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
    g.strokeStyle = st.gridStrong;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(valToX(X_LO, X_LO, X_HI, p.x0, p.x1), valToY(X_LO, Y_LO, X_HI, p.y0, p.y1));
    g.lineTo(valToX(X_HI, X_LO, X_HI, p.x0, p.x1), valToY(X_HI, Y_LO, X_HI, p.y0, p.y1));
    g.stroke();
    g.setLineDash([]);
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

  // Width in screen.css (.gate-status) so narrow windows can trim it.
  const sb = block(root, 'Status');
  sb.el.classList.add('gate-status');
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

  // Width in screen.css (.gate-params) so narrow windows can trim it.
  const pb = block(root, '');
  pb.el.classList.add('gate-params');
  addLibraryKey(pb.head, ctx, 'gate');
  addResetButton(pb, ctx, channel, 'gate');
  w.toggle(P.gateOn(channel), pb.head);
  const grid = el('div', 'params-grid gate-grid', pb.el);
  w.box(P.gateThreshold(channel), grid);
  w.box(P.gateDepth(channel), grid);
  w.box(P.gateAttack(channel), grid);
  w.box(P.gateHold(channel), grid);
  w.box(P.gateRelease(channel), grid);
  el('div', '', grid);
  // Side-chain filters: shape what the detector hears; the audio path is untouched.
  const scHpfRow = el('div', 'sc-row', grid);
  scHpfRow.dataset['testid'] = 'gate-sc-hpf';
  w.box(P.gateScHpfFreq(channel), scHpfRow);
  w.toggle(P.gateScHpfOn(channel), scHpfRow, 'sc-in');
  const scLpfRow = el('div', 'sc-row', grid);
  scLpfRow.dataset['testid'] = 'gate-sc-lpf';
  w.box(P.gateScLpfFreq(channel), scLpfRow);
  w.toggle(P.gateScLpfOn(channel), scLpfRow, 'sc-in');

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
