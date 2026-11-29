import './ui/styles.css';
import { store } from './state/store';
import { assignStems, guessName, sortStems } from './state/assign';
import type { StemInfo } from './audio/types';
import type { AppState } from './state/model';
import { exportMix, importMixText } from './state/serialize';
import { toast } from './ui/toast';
import { firstEmptyChannel } from './ui/testsignal';
import { mountHints } from './ui/hints';
import { installHistoryKeys } from './ui/history-keys';
import { Engine } from './audio/engine';
import { createLayout } from './ui/layout';
import type { UiContext } from './ui/context';
import { mountSurface } from './ui/surface/surface';
import { isAudioFile, mountTopbar, NO_AUDIO_FILES_MSG, sortFiles, type MixIo } from './ui/surface/topbar';
import { installKeyboard } from './ui/surface/keyboard';
import { mountScreen } from './ui/screen/screen';
import { mountRotary } from './ui/widgets/rotary';
import { mountChanPanel, mountEqPanel } from './ui/chanpanel/chanpanel';
import { mountWelcome } from './ui/welcome';
import { loadViewMode, saveViewMode, VIEW_MODES, viewModeClass } from './ui/viewmode';

const engine = new Engine(store);

const TEST_NAMES = { pink: 'Pink', sine: 'Sine 1k', sweep: 'Sweep' } as const;

/** Stems the engine has decoded in this session (id -> info), for import matching and exports. */
const loadedStems = new Map<string, StemInfo>();

/** Channels waiting for a stem by file name (set by a mix import before the audio was loaded). */
function pendingChannelFor(draft: AppState, fileName: string, newIds: ReadonlySet<string>): number {
  const lower = fileName.toLowerCase();
  return draft.mix.channels.findIndex(
    (c) => c.source === 'stem' && !!c.stemId && !newIds.has(c.stemId) && !loadedStems.has(c.stemId) && c.stemId.toLowerCase() === lower,
  );
}

const ctx: UiContext = {
  store,
  engine,
  async loadFiles(files: File[]) {
    const audio = sortFiles(files.filter(isAudioFile));
    if (audio.length === 0) {
      toast(NO_AUDIO_FILES_MSG, { variant: 'error' });
      return;
    }
    const progress = toast(`Loading ${audio.length} file${audio.length === 1 ? '' : 's'}…`, { duration: null, id: 'load' });
    try {
      await engine.start();
    } catch (err) {
      progress.update(`Audio failed to start: ${err instanceof Error ? err.message : String(err)}`, { variant: 'error' });
      return;
    }
    // One engine call per file: a file that fails to decode (the engine either
    // rejects or returns no stem for it) must not take the others down with it,
    // and must never shorten the transport.
    const stems: StemInfo[] = [];
    const failed: string[] = [];
    for (const f of audio) {
      try {
        const got = await engine.loadFiles([f]);
        if (got.length > 0) stems.push(...got);
        else failed.push(f.name);
      } catch {
        failed.push(f.name);
      }
    }
    const newIds = new Set(stems.map((s) => s.id));

    if (stems.length > 0) {
      const prevDuration = store.get().transport.duration;
      store.update(
        (d) => {
          // Stems a mix import is waiting for go to their channel; the rest are assigned fresh.
          const rest: StemInfo[] = [];
          let matched = 0;
          for (const s of stems) {
            const i = pendingChannelFor(d, s.fileName, newIds);
            const ch = i >= 0 ? d.mix.channels[i] : undefined;
            if (ch) {
              ch.stemId = s.id;
              ch.stereo = s.channels === 2;
              if (ch.fader === 0) ch.fader = 0.75;
              matched++;
            } else rest.push(s);
          }
          if (rest.length > 0) {
            if (matched === 0) {
              assignStems(d, rest);
              d.ui.selected = 0;
            } else {
              // Keep the imported layout; append the extra stems to empty channels.
              for (const s of sortStems(rest)) {
                const i = firstEmptyChannel(d);
                if (i < 0) break;
                const ch = d.mix.channels[i];
                if (!ch) break;
                ch.name = guessName(s.fileName);
                ch.source = 'stem';
                ch.stemId = s.id;
                ch.stereo = s.channels === 2;
                ch.fader = 0.75;
              }
            }
          }
          const longest = Math.max(0, ...stems.map((s) => s.duration));
          d.transport.duration = Math.max(d.transport.duration, longest);
          // A failed file must never make the transport shorter than it was.
          if (failed.length > 0) d.transport.duration = Math.max(d.transport.duration, prevDuration);
        },
        { coalesce: false },
      );
    }
    for (const s of stems) loadedStems.set(s.id, s);

    if (stems.length > 0) {
      progress.update(`Loaded ${stems.length} stem${stems.length === 1 ? '' : 's'}`, { variant: 'success', duration: 4000 });
    } else {
      progress.close();
    }
    for (const name of failed) toast(`${name}: could not read this file`, { variant: 'error' });
  },
  assignTestSignal(channel, kind) {
    void engine.start();
    store.update(
      (d) => {
        const ch = d.mix.channels[channel];
        if (!ch) return;
        ch.source = kind;
        ch.stemId = null;
        ch.stereo = false;
        ch.name = TEST_NAMES[kind];
        if (ch.fader === 0) ch.fader = 0.75;
      },
      { coalesce: false },
    );
  },
};

/** Mix export/import helpers for the topbar: the engine's stem list is what the file names come from. */
const mixIo: MixIo = {
  exportFile: () => exportMix(store.get(), { stemName: (id) => loadedStems.get(id)?.fileName }),
  importText: (text) => {
    const loaded = [...loadedStems.values()].map((s) => ({ id: s.id, fileName: s.fileName, channels: s.channels }));
    return importMixText(text, store.get(), loaded);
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

mountTopbar(regions.topbar, ctx, mixIo);
mountScreen(regions.screen, ctx);
mountRotary(regions.rotary, ctx);
mountChanPanel(regions.chanStrip, ctx);
mountEqPanel(regions.eqStrip, ctx);
mountSurface(regions, ctx);
installKeyboard(ctx);
installHistoryKeys(ctx);
mountHints(ctx);
mountWelcome(root, ctx);

// Handy for debugging and e2e tests.
(window as unknown as { __foh: unknown }).__foh = { store, engine };
