// Main L/R meter column between the screen and the EQ knobs, like the desk:
// two LED ladders labelled Pk, +12, +6, +3, 0, -3, -6, -9, -12, -16, -20, -40
// (console units), a PAFL lamp (lit while a solo is active; the ladder then
// shows the PAFL bus) and a Talk key (not in Mixbench yet).
import './meters.css';
import type { UiContext } from '../context';
import { clearAllPafl } from '../../state/pafl';
import { PK_DBFS, toMeter } from '../meterscale';
import { MAIN_METER_TICKS, tickLabel } from '../widgets/meter';
import { Canvas2D, cssVar } from '../screen/graph';

/** LED rows top to bottom: Pk then the tick values. */
export const MAIN_LEDS: readonly (number | 'pk')[] = ['pk', ...MAIN_METER_TICKS];

/** Pure: which LEDs are lit for a level (console units) and a hold (dBFS). */
export function litLeds(peakMeter: number, holdDbfs: number, holdMeter: number): boolean[] {
  return MAIN_LEDS.map((v, i) => {
    if (v === 'pk') return holdDbfs >= PK_DBFS;
    const next = MAIN_LEDS[i - 1];
    const upper = typeof next === 'number' ? next : Infinity;
    const lit = peakMeter >= v;
    // The hold shows as the single LED whose range contains it.
    const holdHere = holdMeter >= v && holdMeter < upper;
    return lit || holdHere;
  });
}

export function ledColour(v: number | 'pk', c: { red: string; yellow: string; green: string }): string {
  if (v === 'pk' || v >= 12) return c.red;
  if (v >= 0) return c.yellow;
  return c.green;
}

export function mountMainMeter(host: HTMLElement, ctx: UiContext): void {
  host.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'mainmeter';
  root.dataset['testid'] = 'main-meter';
  host.appendChild(root);

  const title = document.createElement('div');
  title.className = 'mainmeter-title';
  title.textContent = 'Main LR';
  root.appendChild(title);

  const wrap = document.createElement('div');
  wrap.className = 'mainmeter-leds';
  root.appendChild(wrap);
  const canvas = new Canvas2D(wrap, 'mainmeter-canvas');

  const pafl = document.createElement('button');
  pafl.type = 'button';
  pafl.className = 'mainmeter-pafl';
  pafl.textContent = 'PAFL';
  pafl.dataset['testid'] = 'main-pafl-lamp';
  pafl.title = 'Lit while the headphones hear a PAFL solo; the meter then shows the PAFL bus. Click to clear all PAFL keys.';
  pafl.addEventListener('click', () => ctx.store.update((d) => clearAllPafl(d)));
  root.appendChild(pafl);

  const talk = document.createElement('button');
  talk.type = 'button';
  talk.className = 'mainmeter-talk';
  talk.textContent = 'Talk';
  talk.title = 'Not in Mixbench yet';
  talk.setAttribute('aria-disabled', 'true');
  root.appendChild(talk);

  const cols = {
    red: cssVar('--meter-red', '#e5484d'),
    yellow: cssVar('--meter-yellow', '#f2c94c'),
    green: cssVar('--meter-green', '#46a758'),
  };
  const lit: boolean[][] = [MAIN_LEDS.map(() => false), MAIN_LEDS.map(() => false)];
  const shown: boolean[][] = [MAIN_LEDS.map(() => false), MAIN_LEDS.map(() => false)];
  let paflShown = false;

  canvas.onDraw((g, w, h) => {
    const n = MAIN_LEDS.length;
    const pitch = h / n;
    const ledH = Math.max(4, Math.floor(pitch) - 3);
    const ledW = 12;
    const gap = 4;
    const x0 = 2;
    g.font = `11px ${cssVar('--mono', 'monospace')}`;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    MAIN_LEDS.forEach((v, i) => {
      const y = Math.round(i * pitch + (pitch - ledH) / 2);
      const col = ledColour(v, cols);
      for (let c = 0; c < 2; c++) {
        const on = lit[c]![i]!;
        g.fillStyle = on ? col : '#1a1d22';
        g.fillRect(x0 + c * (ledW + gap), y, ledW, ledH);
        if (on) {
          g.fillStyle = 'rgba(255,255,255,0.18)';
          g.fillRect(x0 + c * (ledW + gap), y, ledW, Math.max(1, Math.floor(ledH / 3)));
        }
      }
      g.fillStyle = v === 'pk' ? (lit[0]![i] || lit[1]![i] ? cols.red : '#9aa1ab') : '#9aa1ab';
      g.fillText(v === 'pk' ? 'Pk' : tickLabel(v), x0 + 2 * ledW + gap + 6, y + ledH / 2 + 0.5);
    });
  });

  const tick = (): void => {
    const m = ctx.engine.meters;
    const peaks = m.paflActive ? m.paflPeakDb : m.mainPeakDb;
    const holds = m.paflActive ? m.paflHoldDb : m.mainHoldDb;
    let changed = false;
    for (let c = 0; c < 2; c++) {
      const p = peaks[c as 0 | 1];
      const hd = holds[c as 0 | 1];
      const l = litLeds(toMeter(p), hd, toMeter(hd));
      for (let i = 0; i < l.length; i++) {
        if (l[i] !== shown[c]![i]) {
          shown[c]![i] = l[i]!;
          lit[c]![i] = l[i]!;
          changed = true;
        }
      }
    }
    if (changed) canvas.render();
    if (m.paflActive !== paflShown) {
      paflShown = m.paflActive;
      pafl.classList.toggle('is-on', paflShown);
      title.textContent = paflShown ? 'PAFL' : 'Main LR';
      title.classList.toggle('is-pafl', paflShown);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
