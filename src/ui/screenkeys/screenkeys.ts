// Screen keys under the touchscreen, like the desk: Processing, Routing,
// Meters, FX, Scenes, Setup, Utility, I/O. Processing and Meters work; the
// others are visibly disabled with a tooltip.
import './screenkeys.css';
import type { UiContext } from '../context';
import type { ScreenPage } from '../../state/model';

export interface ScreenKeyDef {
  id: string;
  label: string;
  /** Page shown when pressed; null = not in Mixbench yet. */
  page: ScreenPage | null;
  /** Teal cap like the desk's Processing / Routing keys. */
  teal?: boolean;
}

export const SCREEN_KEYS: readonly ScreenKeyDef[] = [
  { id: 'processing', label: 'Processing', page: 'processing', teal: true },
  { id: 'routing', label: 'Routing', page: null, teal: true },
  { id: 'meters', label: 'Meters', page: 'meters' },
  { id: 'fx', label: 'FX', page: null },
  { id: 'scenes', label: 'Scenes', page: null },
  { id: 'setup', label: 'Setup', page: null },
  { id: 'utility', label: 'Utility', page: null },
  { id: 'io', label: 'I/O', page: null },
];

export const NOT_YET = 'Not in Mixbench yet';

export function mountScreenKeys(host: HTMLElement, ctx: UiContext): void {
  host.innerHTML = '';
  const row = document.createElement('div');
  row.className = 'screenkeys';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Screen keys');
  row.dataset['testid'] = 'screen-keys';
  host.appendChild(row);

  const buttons = new Map<string, HTMLButtonElement>();
  for (const k of SCREEN_KEYS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'skey' + (k.teal ? ' skey-teal' : '');
    b.textContent = k.label;
    b.dataset['key'] = k.id;
    if (k.page) {
      const page = k.page;
      b.setAttribute('aria-pressed', 'false');
      b.title = `${k.label} screen`;
      b.addEventListener('click', () => {
        ctx.store.update((d) => {
          d.ui.screen = page;
          // The screens live in the processing view; the mix strip has no room for them.
          if (page === 'meters' && d.ui.viewMode === 'mix') d.ui.viewMode = 'process';
        });
      });
    } else {
      b.classList.add('is-disabled');
      b.setAttribute('aria-disabled', 'true');
      b.title = NOT_YET;
    }
    buttons.set(k.id, b);
    row.appendChild(b);
  }

  let shown: ScreenPage | '' = '';
  const render = (): void => {
    const page = ctx.store.get().ui.screen;
    if (page === shown) return;
    shown = page;
    for (const k of SCREEN_KEYS) {
      if (!k.page) continue;
      const b = buttons.get(k.id)!;
      const on = k.page === page;
      b.classList.toggle('is-lit', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  render();
  ctx.store.subscribe(render);
}
