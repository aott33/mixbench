// FX screen (screen key "FX"): the one reverb's controls, the selected channel's FX send and the return meter.
import './fx.css';
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import type { UiContext } from '../context';
import { addLearnKey, block, el, Widgets } from '../screen/common';
import { Canvas2D, cssVar, drawConsoleMeter, fmtMeter, gridStyle, meterColours, plotArea, valToX, valToY } from '../screen/graph';
import { blurValueBox, getFocusedValueBox, type ValueBox } from '../widgets/valuebox';
import * as P from '../screen/params';

export interface FxPage {
  readonly el: HTMLElement;
  update(state: Readonly<AppState>): void;
  frame(meters: MeterSnapshot): void;
  destroy(): void;
}

const ENV_DB_LO = -60;
const PAD = { l: 30, r: 12, t: 8, b: 18 };

/** Seconds shown on the decay graph: a round number past the decay and pre-delay. */
export function decayAxisSeconds(decayS: number, preDelayMs: number): number {
  const need = decayS * 1.15 + preDelayMs / 1000;
  for (const s of [0.5, 1, 2, 3, 4, 6, 8]) if (need <= s) return s;
  return 8;
}

export function createFxPage(ctx: UiContext): FxPage {
  const root = el('div', 'fx-page');
  root.dataset['testid'] = 'fx-page';
  const body = el('div', 'screen-body', root);
  const w = new Widgets(ctx);

  // ---- Reverb: decay graph over the four controls ----
  const rv = block(body, 'Reverb', { grow: true });
  addLearnKey(rv, 'fx');
  const graphWrap = el('div', 'graph-wrap fx-graph', rv.el);
  const graph = new Canvas2D(graphWrap, 'graph');
  const grid = el('div', 'params-grid cols-4', rv.el);
  w.box(P.fxDecay(), grid);
  w.box(P.fxPreDelay(), grid);
  w.box(P.fxHpf(), grid);
  w.box(P.fxLpf(), grid);

  const st = gridStyle();
  const curveCol = cssVar('--scr-curve', '#e9c84a');
  const fillCol = cssVar('--scr-curve-fill', 'rgba(233,200,74,0.16)');
  let decayS = 1.8;
  let preDelayMs = 20;
  graph.onDraw((g, gw, gh) => {
    const p = plotArea(gw, gh, PAD);
    const span = decayAxisSeconds(decayS, preDelayMs);
    g.save();
    g.font = st.font;
    g.lineWidth = 1;
    // Level grid every 20 dB, time grid at a sensible step.
    for (let db = 0; db >= ENV_DB_LO; db -= 20) {
      const y = Math.round(valToY(db, ENV_DB_LO, 0, p.y0, p.y1)) + 0.5;
      g.strokeStyle = db === 0 ? st.gridStrong : st.grid;
      g.beginPath();
      g.moveTo(p.x0, y);
      g.lineTo(p.x1, y);
      g.stroke();
      g.fillStyle = st.text;
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillText(String(db), p.x0 - 4, y);
    }
    const tStep = span <= 1 ? 0.25 : span <= 4 ? 0.5 : 1;
    for (let t = 0; t <= span + 1e-6; t += tStep) {
      const x = Math.round(valToX(t, 0, span, p.x0, p.x1)) + 0.5;
      g.strokeStyle = st.grid;
      g.beginPath();
      g.moveTo(x, p.y0);
      g.lineTo(x, p.y1);
      g.stroke();
      if (t > 0 && t < span) {
        g.fillStyle = st.text;
        g.textAlign = 'center';
        g.textBaseline = 'top';
        g.fillText(`${t} s`, x, p.y1 + 3);
      }
    }
    // Envelope: silent through the pre-delay, then a straight line to -60 dB at the decay time.
    const x0 = valToX(preDelayMs / 1000, 0, span, p.x0, p.x1);
    const x1 = valToX(preDelayMs / 1000 + decayS, 0, span, p.x0, p.x1);
    const yTop = valToY(0, ENV_DB_LO, 0, p.y0, p.y1);
    // The axis always reaches past pre-delay + decay (decayAxisSeconds), so x1 <= p.x1.
    g.beginPath();
    g.moveTo(x0, p.y1);
    g.lineTo(x0, yTop);
    g.lineTo(x1, p.y1);
    g.closePath();
    g.fillStyle = fillCol;
    g.fill();
    g.beginPath();
    g.moveTo(x0, p.y1);
    g.lineTo(x0, yTop);
    g.lineTo(x1, p.y1);
    g.strokeStyle = curveCol;
    g.lineWidth = 2;
    g.stroke();
    g.font = `bold 10px ${cssVar('--font', 'sans-serif')}`;
    g.fillStyle = st.text;
    g.textAlign = 'right';
    g.textBaseline = 'top';
    g.fillText(`-60 dB at ${decayS.toFixed(2)} s`, p.x1 - 4, p.y0 + 4);
    g.restore();
  });

  // ---- Send: the selected channel's FX send (Sel picks the channel) ----
  const sendBlk = block(body, 'Send', { width: 168 });
  const chLabel = el('div', 'fx-send-ch', sendBlk.el);
  chLabel.dataset['testid'] = 'fx-send-channel';
  const sendHost = el('div', 'params-grid', sendBlk.el);
  const note = el('div', 'fx-note', sendBlk.el);
  note.textContent = 'Post-fader. Sel picks the channel.';
  let sendBox: ValueBox | null = null;
  let sendCh = -1;
  const buildSend = (ch: number): void => {
    const keepFocus = getFocusedValueBox() === sendBox && sendBox !== null;
    if (sendBox) {
      w.boxes.splice(w.boxes.indexOf(sendBox), 1);
      sendBox.destroy();
      if (keepFocus) blurValueBox();
    }
    sendBox = w.box(P.fxSend(ch), sendHost);
    sendCh = ch;
    if (keepFocus) sendBox.focus();
  };

  // ---- Return: level and meter (post-filter, pre-fader) ----
  const retBlk = block(body, 'Return', { width: 132 });
  w.box(P.fxReturnLevel(), retBlk.el);
  const meterWrap = el('div', 'meter-wrap blk-fill', retBlk.el);
  const meter = new Canvas2D(meterWrap, 'graph');
  const readout = el('div', 'meter-readout', retBlk.el);
  readout.dataset['testid'] = 'fx-meter-readout';
  readout.textContent = '-inf';
  const mc = meterColours();
  let peak = -120;
  let hold = -120;
  meter.onDraw((g, cw, chh) => drawConsoleMeter(g, 8, 4, cw - 8, chh - 8, peak, hold, mc));

  let graphKey = '';
  let chKey = '';
  let lastReadout = '';
  return {
    el: root,
    update(state) {
      const sel = state.ui.selected;
      if (sel !== sendCh) buildSend(sel);
      const c = state.mix.channels[sel];
      const key = c ? `${c.id}|${c.name}|${c.color}` : '';
      if (c && key !== chKey) {
        chKey = key;
        chLabel.textContent = `${c.id + 1} ${c.name}`;
        chLabel.style.setProperty('--ch', c.color);
      }
      w.refresh(state);
      const r = state.mix.fx.reverb;
      const gk = `${r.decayS}|${r.preDelayMs}`;
      if (gk !== graphKey) {
        graphKey = gk;
        decayS = r.decayS;
        preDelayMs = r.preDelayMs;
        graph.invalidate();
      }
    },
    frame(meters) {
      peak = Math.max(meters.fxPeakDb[0], meters.fxPeakDb[1]);
      hold = Math.max(meters.fxHoldDb[0], meters.fxHoldDb[1]);
      meter.render();
      const txt = fmtMeter(hold);
      if (txt !== lastReadout) {
        lastReadout = txt;
        readout.textContent = txt;
      }
    },
    destroy() {
      w.destroy();
      graph.destroy();
      meter.destroy();
      root.remove();
    },
  };
}

