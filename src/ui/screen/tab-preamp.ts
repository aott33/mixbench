// Preamp tab: Gain, Trim, Pad, Pol and the large input meter on the console
// scale (0 = -18 dBFS, Pk at -3 dBFS). The HPF has its own tab.
import type { AppState } from '../../state/model';
import type { MeterSnapshot } from '../../audio/types';
import { Canvas2D, drawConsoleMeter, fmtMeter, meterColours } from './graph';
import { addResetButton, block, el, metersOf, Widgets, type TabContext, type TabView } from './common';
import { TARGET_TEXT } from '../meterscale';
import * as P from './params';

export function createPreampTab(tc: TabContext): TabView {
  const { ctx, channel } = tc;
  const root = el('div', 'screen-body');
  const w = new Widgets(ctx);

  // ---- Preamp block ---------------------------------------------------------
  const pre = block(root, 'Preamp', { width: 226 });
  addResetButton(pre, ctx, channel, 'preamp');
  const grid = el('div', 'params-grid cols-2', pre.el);
  w.box(P.preampGain(channel), grid);
  w.box(P.preampTrim(channel), grid);
  w.toggle(P.preampPad(channel), grid, 'tg-tall');
  w.toggle(P.preampPolarity(channel), grid, 'tg-tall');
  const hint = el('div', 'blk-hint', pre.el);
  hint.textContent = 'Gain is the mic preamp (0 to +60 dB in 1 dB steps). Trim is a digital level trim after it. Pad drops a hot source by 20 dB.';

  // ---- Input meter block ----------------------------------------------------
  const inBlk = block(root, 'Input', { width: 118 });
  const meterWrap = el('div', 'meter-wrap blk-fill', inBlk.el);
  const meter = new Canvas2D(meterWrap, 'graph');
  const readout = el('div', 'meter-readout', inBlk.el);
  readout.textContent = '--';
  const mc = meterColours();
  let peak = -120;
  let hold = -120;
  meter.onDraw((g, cw, chh) => {
    drawConsoleMeter(g, 8, 4, cw - 8, chh - 8, peak, hold, mc);
  });

  // ---- Gain staging advice --------------------------------------------------
  const guide = block(root, 'Gain staging', { grow: true });
  const target = el('div', 'blk-hint preamp-target', guide.el);
  target.textContent = TARGET_TEXT;
  const steps = el('ol', 'blk-hint preamp-steps', guide.el);
  for (const t of [
    'Sources arrive quiet, around -12 on the meter, like a real stagebox.',
    'Raise Gain while the source plays its loudest part until peaks sit in the yellow band (0 to +12).',
    'Yellow is healthy. Red is close to clipping; Pk means it has clipped. Back the gain off.',
    'Set the level with Gain, not the fader. The fader is for the mix.',
  ]) {
    const li = el('li', '', steps);
    li.textContent = t;
  }

  let lastReadout = '';
  const view: TabView = {
    el: root,
    update(state: Readonly<AppState>) {
      w.refresh(state);
    },
    frame(meters: MeterSnapshot) {
      const m = metersOf(meters, channel);
      if (!m) return;
      peak = m.inPeakDb;
      hold = m.inHoldDb;
      meter.render();
      const txt = fmtMeter(hold);
      if (txt !== lastReadout) {
        lastReadout = txt;
        readout.textContent = txt;
      }
    },
    destroy() {
      w.destroy();
      meter.destroy();
      root.remove();
    },
  };
  view.update(ctx.store.get());
  return view;
}
