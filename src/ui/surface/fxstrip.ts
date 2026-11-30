// FX return strip beside Main LR: name, PAFL, Mute, return meter and fader. Same look as the Main LR strip.
import { createLearnKey } from '../learn/learn';
import { onFrame } from '../frames';
import type { UiContext } from '../context';
import type { AppState } from '../../state/model';
import { toggleFxPafl } from '../../state/pafl';
import { groupsMutingFx } from '../../state/mutegroups';
import { createButton } from '../widgets/button';
import { createFader } from '../widgets/fader';
import { MAIN_METER_TICKS, Meter } from '../widgets/meter';

function div(cls: string, parent?: HTMLElement): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  parent?.appendChild(d);
  return d;
}

export function mountFxStrip(host: HTMLElement, ctx: UiContext): void {
  const { store } = ctx;
  host.innerHTML = '';
  const strip = div('master fxret', host);
  strip.dataset['testid'] = 'fx-strip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'FX return');
  const title = div('master-title', strip);
  title.textContent = 'FX';
  title.appendChild(createLearnKey('fx'));

  const row = div('master-pafl-row', strip);
  const pafl = createButton('PAFL', {
    variant: 'pafl',
    toggle: true,
    className: 'fxret-pafl',
    ariaLabel: 'FX return PAFL',
    onClick: () => store.update((d) => void toggleFxPafl(d)),
  });
  pafl.el.dataset['testid'] = 'fx-pafl';
  row.appendChild(pafl.el);
  const mute = createButton('Mute', {
    variant: 'mute',
    toggle: true,
    className: 'master-mute fxret-mute',
    onClick: () => store.update((d) => (d.mix.fx.returnMute = !d.mix.fx.returnMute)),
  });
  mute.el.dataset['testid'] = 'fx-mute';
  strip.appendChild(mute.el);

  const body = div('master-body', strip);
  const meter = new Meter({ channels: 2, ticks: true, labels: false, tickValues: MAIN_METER_TICKS, ariaLabel: 'FX return meter' });
  const meterWrap = div('master-meter-wrap', body);
  meterWrap.appendChild(meter.el);
  const fader = createFader({
    ariaLabel: 'FX return fader',
    scale: false,
    onChange: (pos) => store.update((d) => (d.mix.fx.returnFader = pos)),
  });
  fader.el.dataset['testid'] = 'fx-fader';
  body.appendChild(fader.el);

  let lastGroups = '';
  const render = (st: Readonly<AppState>): void => {
    const fx = st.mix.fx;
    mute.setActive(fx.returnMute);
    pafl.setActive(fx.returnPafl);
    fader.set(fx.returnFader);
    const groups = groupsMutingFx(st.mix).join(', ');
    if (groups !== lastGroups) {
      lastGroups = groups;
      mute.el.classList.toggle('is-group-muted', groups !== '');
      strip.classList.toggle('is-group-muted', groups !== '');
      if (groups) mute.el.setAttribute('aria-label', `Mute (muted by mute group ${groups})`);
      else mute.el.removeAttribute('aria-label');
    }
  };
  render(store.get());
  store.subscribe(render);

  onFrame((now) => meter.draw(ctx.engine.meters.fxPeakDb, ctx.engine.meters.fxHoldDb, now));
}
