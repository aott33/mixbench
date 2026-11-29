import './ui/styles.css';
import { store } from './state/store';
import { assignStems } from './state/assign';
import { Engine } from './audio/engine';
import { createLayout } from './ui/layout';
import type { UiContext } from './ui/context';
import { mountSurface } from './ui/surface/surface';
import { mountTopbar } from './ui/surface/topbar';
import { installKeyboard } from './ui/surface/keyboard';
import { mountScreen } from './ui/screen/screen';
import { mountRotary } from './ui/widgets/rotary';
import { mountChanPanel, mountEqPanel } from './ui/chanpanel/chanpanel';
import { mountWelcome } from './ui/welcome';
import { loadViewMode, saveViewMode, VIEW_MODES, viewModeClass } from './ui/viewmode';

const engine = new Engine(store);

const TEST_NAMES = { pink: 'Pink', sine: 'Sine 1k', sweep: 'Sweep' } as const;

const ctx: UiContext = {
  store,
  engine,
  async loadFiles(files: File[]) {
    const audio = files.filter((f) => /\.(wav|flac|mp3|ogg|oga|m4a|aac|aif|aiff)$/i.test(f.name));
    if (audio.length === 0) return;
    await engine.start();
    const stems = await engine.loadFiles(audio);
    store.update((d) => {
      assignStems(d, stems);
      d.ui.selected = 0;
      d.ui.layer = 0;
    });
  },
  assignTestSignal(channel, kind) {
    void engine.start();
    store.update((d) => {
      const ch = d.mix.channels[channel];
      if (!ch) return;
      ch.source = kind;
      ch.stemId = null;
      ch.stereo = false;
      ch.name = TEST_NAMES[kind];
      if (ch.fader === 0) ch.fader = 0.75;
    });
  },
};

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('#app missing');
const regions = createLayout(root);

// View mode: remembered per viewer; mirrored as a class on the root for CSS.
const remembered = loadViewMode();
if (remembered) store.update((d) => (d.ui.viewMode = remembered));
let shownMode = '';
const applyMode = (): void => {
  const mode = store.get().ui.viewMode;
  if (mode === shownMode) return;
  shownMode = mode;
  for (const m of VIEW_MODES) root.classList.toggle(viewModeClass(m), m === mode);
  saveViewMode(mode);
};
applyMode();
store.subscribe(applyMode);

mountTopbar(regions.topbar, ctx);
mountScreen(regions.screen, ctx);
mountRotary(regions.rotary, ctx);
mountChanPanel(regions.chanStrip, ctx);
mountEqPanel(regions.eqStrip, ctx);
mountSurface(regions, ctx);
installKeyboard(ctx);
mountWelcome(root, ctx);

// Handy for debugging and e2e tests.
(window as unknown as { __foh: unknown }).__foh = { store, engine };
