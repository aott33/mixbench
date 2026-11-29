// Compressor tab: transfer curve with live dot, vertical GR meter, scrolling
// GR history strip, and parameters. Levels are console units (0 = -18 dBFS,
// +18 = full scale), the same scale as the meters and the threshold.
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { gainComputer } from '../../audio/dsp/math';
import { Canvas2D, cssVar, drawLinGrid, gridStyle, meterColours, plotArea, valToX, valToY } from './graph';
import { addExpandButton, addResetButton, block, channelOf, el, History, metersOf, outNotice, Widgets, type TabContext, type TabView } from './common';
import { toMeter } from '../meterscale';
import * as P from './params';

const LO = -60;
const HI = 20;
const GR_MIN = -30; // GR meter / history bottom
const HISTORY_SECONDS = 5;
const HISTORY_SAMPLES = 300; // ~60 fps * 5 s

export function createCompTab(tc: TabContext): TabView {
  const { ctx, channel } = tc;
  const root = el('div', 'screen-body');
  const w = new Widgets(ctx);
  const st = gridStyle();
  const mc = meterColours();
  const curveCol = cssVar('--scr-curve', '#3ec7c1');
  const grCol = cssVar('--accent-2', '#f2a541');
  const dotCol = cssVar('--scr-dot', '#ffffff');

  let thr = 0;
  let ratio = 3;
  let knee = 6;
  let on = false;
  let inDb = -120;
  let grDb = 0;

  // ---- Transfer + history block -----------------------------------------------
  const tb = block(root, 'Transfer', { grow: true });
  const row = el('div', 'blk-row blk-fill', tb.el);
  const gw = el('div', 'graph-wrap', row);
  gw.style.flex = '0 0 auto';
  gw.style.aspectRatio = '1 / 1';
  const graph = new Canvas2D(gw, 'graph');
  const histCol = el('div', 'blk-col blk-fill', row);
  const histCap = el('div', 'blk-subtitle', histCol);
  histCap.textContent = `Gain reduction, last ${HISTORY_SECONDS} s`;
  const hw = el('div', 'graph-wrap', histCol);
  const hist = new Canvas2D(hw, 'graph');
  const history = new History(HISTORY_SAMPLES, 0);
  const expandBtn = addExpandButton(gw, ctx);
  const notice = outNotice(gw, 'Comp');
  // Settings summary in the block head while expanded (parameter boxes hidden).
  const summary = el('div', 'comp-summary', tb.head);
  let summaryKey = '';
  const toggleExpanded = (e: Event): void => {
    e.preventDefault();
    ctx.store.update((d) => {
      d.ui.graphExpanded = !d.ui.graphExpanded;
    });
  };
  graph.el.addEventListener('dblclick', toggleExpanded);
  hist.el.addEventListener('dblclick', toggleExpanded);

  graph.onDraw((g, cw, ch) => {
    const p = plotArea(cw, ch, { l: 28, r: 8, t: 8, b: 14 });
    drawLinGrid(g, p, LO, HI, 10, st, 2);
    g.save();
    g.beginPath();
    g.rect(p.x0, p.y0, p.x1 - p.x0, p.y1 - p.y0);
    g.clip();
    // Unity
    g.strokeStyle = st.gridStrong;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(p.x0, p.y1);
    g.lineTo(p.x1, p.y0);
    g.stroke();
    g.setLineDash([]);
    // Curve
    const n = Math.floor(p.x1 - p.x0);
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const x = LO + ((HI - LO) * i) / n;
      const y = gainComputer(x, thr, ratio, knee);
      const px = valToX(x, LO, HI, p.x0, p.x1);
      const py = valToY(y, LO, HI, p.y0, p.y1);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.lineWidth = 2;
    g.strokeStyle = on ? curveCol : st.text;
    g.globalAlpha = on ? 1 : 0.5;
    g.stroke();
    g.globalAlpha = 1;
    // Threshold marker
    const tx = Math.round(valToX(thr, LO, HI, p.x0, p.x1)) + 0.5;
    g.strokeStyle = on ? curveCol : st.text;
    g.globalAlpha = 0.6;
    g.setLineDash([2, 3]);
    g.beginPath();
    g.moveTo(tx, p.y0);
    g.lineTo(tx, p.y1);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    // Live dot at (in, in + gr)
    if (inDb > LO - 10) {
      const dx = valToX(inDb, LO, HI, p.x0, p.x1);
      const dy = valToY(inDb + grDb, LO, HI, p.y0, p.y1);
      g.fillStyle = dotCol;
      g.beginPath();
      g.arc(dx, dy, 4.5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = grDb < -0.5 ? grCol : mc.green;
      g.lineWidth = 2;
      g.stroke();
    }
    g.restore();
    g.save();
    g.font = `bold 11px ${cssVar('--font', 'sans-serif')}`;
    g.fillStyle = st.text;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText(on ? 'IN dB → OUT dB' : 'COMP OUT', p.x0 + 4, p.y0 + 4);
    g.restore();
  });

  hist.onDraw((g, cw, ch) => {
    const p = plotArea(cw, ch, { l: 4, r: 26, t: 6, b: 8 });
    g.save();
    g.lineWidth = 1;
    g.font = mc.font;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const db of [0, -6, -12, -18, -24, -30]) {
      const y = Math.round(valToY(db, GR_MIN, 0, p.y0, p.y1)) + 0.5;
      g.strokeStyle = db === 0 ? st.gridStrong : st.grid;
      g.beginPath();
      g.moveTo(p.x0, y);
      g.lineTo(p.x1, y);
      g.stroke();
      g.fillStyle = mc.text;
      g.fillText(String(db), p.x1 + 4, y);
    }
    // Filled area from the top (0 dB) down to the GR value, oldest on the left.
    const n = history.size;
    g.beginPath();
    g.moveTo(p.x0, p.y0);
    for (let i = 0; i < n; i++) {
      const x = p.x0 + ((p.x1 - p.x0) * i) / (n - 1);
      const y = valToY(history.at(i), GR_MIN, 0, p.y0, p.y1);
      g.lineTo(x, y);
    }
    g.lineTo(p.x1, p.y0);
    g.closePath();
    g.fillStyle = grCol;
    g.globalAlpha = 0.75;
    g.fill();
    g.globalAlpha = 1;
    g.restore();
  });

  // ---- GR meter block -------------------------------------------------------
  const mb = block(root, 'GR', { width: 96 });
  mb.el.classList.add('comp-gr');
  const grWrap = el('div', 'meter-wrap blk-fill', mb.el);
  const grMeter = new Canvas2D(grWrap, 'graph');
  const grCap = el('div', 'meter-readout', mb.el);
  grCap.textContent = '0.0 dB';
  grMeter.onDraw((g, cw, ch) => {
    const x = 8;
    const barW = Math.max(8, cw - 8 - 26);
    const y = 8;
    const h = ch - 16;
    g.fillStyle = mc.bg;
    g.fillRect(x, y, barW, h);
    const t = Math.min(1, Math.max(0, grDb / GR_MIN));
    g.fillStyle = grCol;
    g.fillRect(x, y, barW, Math.round(t * h));
    g.font = mc.font;
    g.fillStyle = mc.text;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const tick of [0, -3, -6, -9, -12, -15, -20, -25, -30]) {
      g.fillText(String(tick), x + barW + 4, y + (tick / GR_MIN) * h);
    }
  });

  // ---- Parameters -----------------------------------------------------------
  const pb = block(root, 'Compressor', { width: 330 });
  addResetButton(pb, ctx, channel, 'comp');
  w.toggle(P.compOn(channel), pb.head);
  const grid = el('div', 'params-grid cols-3', pb.el);
  w.box(P.compThreshold(channel), grid);
  w.box(P.compRatio(channel), grid);
  w.box(P.compMakeup(channel), grid);
  w.box(P.compAttack(channel), grid);
  w.box(P.compRelease(channel), grid);
  const toggles = el('div', 'blk-col', grid);
  toggles.style.gap = '6px';
  w.toggle(P.compKnee(channel), toggles);
  w.toggle(P.compDetector(channel), toggles);
  const hint = el('div', 'blk-hint', pb.el);
  hint.textContent = 'For a lead vocal aim for 3 to 8 dB of gain reduction on loud phrases, then add Gain to make up for it. Threshold is on the meter scale.';

  let lastCap = '';
  const view: TabView = {
    el: root,
    update(state: Readonly<AppState>) {
      w.refresh(state);
      const c = channelOf(state, channel);
      if (!c) return;
      expandBtn.refresh(state);
      notice.update(c.comp);
      if (state.ui.graphExpanded) {
        const key = JSON.stringify(c.comp);
        if (key !== summaryKey) {
          summaryKey = key;
          summary.textContent =
            `Thr ${P.fmtDbSigned(c.comp.thresholdDb)} dB · ${P.fmtRatio(c.comp.ratio)} · ` +
            `Att ${P.fmtMs(c.comp.attackMs)} ${P.msUnit(c.comp.attackMs)} · Rel ${P.fmtMs(c.comp.releaseMs)} ${P.msUnit(c.comp.releaseMs)} · ` +
            `Gain ${P.fmtDbSigned(c.comp.makeupDb)} dB · ${c.comp.knee} knee · ${c.comp.detector.toUpperCase()}`;
        }
      }
      const k = c.comp.knee === 'soft' ? 6 : 0;
      if (c.comp.thresholdDb !== thr || c.comp.ratio !== ratio || k !== knee || c.comp.on !== on) {
        thr = c.comp.thresholdDb;
        ratio = c.comp.ratio;
        knee = k;
        on = c.comp.on;
        graph.invalidate();
      }
    },
    frame(meters: MeterSnapshot) {
      const m = metersOf(meters, channel);
      if (!m) return;
      inDb = toMeter(m.compInDb);
      grDb = Math.min(0, m.compGrDb);
      history.push(grDb);
      graph.render();
      hist.render();
      grMeter.render();
      const cap = `${grDb <= -0.05 ? grDb.toFixed(1) : '0.0'} dB`;
      if (cap !== lastCap) {
        lastCap = cap;
        grCap.textContent = cap;
      }
    },
    destroy() {
      w.destroy();
      notice.destroy();
      expandBtn.destroy();
      graph.destroy();
      hist.destroy();
      grMeter.destroy();
      root.remove();
    },
  };
  view.update(ctx.store.get());
  return view;
}
